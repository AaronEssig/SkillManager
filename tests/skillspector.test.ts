import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildScanEnv, scanArgs } from '../src/main/skillspector/env'
import { COVERAGE_BASELINE_YAML } from '../src/shared/coverage'
import { candidatePaths, locateSkillspector, parseVersion } from '../src/main/skillspector/locate'
import { ScanQueue } from '../src/main/skillspector/queue'
import { extractJson, scanSkill } from '../src/main/skillspector/scan'
import type { QueueSnapshot, SkillspectorSettings } from '../src/shared/types'

const FIXTURES = path.join(import.meta.dirname, 'fixtures')

/** Writes a fake `skillspector` CLI whose behaviour is chosen with FAKE_MODE. */
async function makeFakeCli(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fake-skillspector-'))
  const js = path.join(dir, 'fake.cjs')
  await fs.writeFile(
    js,
    `
const fs = require('fs')
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('SkillSpector v9.8.7'); process.exit(0) }
fs.writeFileSync(${JSON.stringify(path.join(os.tmpdir(), 'fake-skillspector-last-args.json'))}, JSON.stringify(args))
const mode = process.env.FAKE_MODE || 'safe'
if (mode === 'hang') { setTimeout(() => {}, 600000); return }
if (mode === 'fail') { console.error('Error: Cannot determine input type'); process.exit(2) }
if (mode === 'garbage') { console.log('not json'); process.exit(0) }
const file = mode === 'danger' ? 'report-danger.json' : 'report-safe.json'
process.stdout.write('warning: something\\n' + fs.readFileSync(${JSON.stringify(FIXTURES)} + '/' + file, 'utf8'))
process.exit(mode === 'danger' ? 1 : 0)
`
  )
  if (process.platform === 'win32') {
    const cmd = path.join(dir, 'skillspector.cmd')
    await fs.writeFile(cmd, `@echo off\r\n"${process.execPath}" "${js}" %*\r\n`)
    return cmd
  }
  const exe = path.join(dir, 'skillspector')
  await fs.writeFile(exe, `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`)
  await fs.chmod(exe, 0o755)
  return exe
}

const settings: SkillspectorSettings = {
  executablePath: '',
  mode: 'static',
  provider: 'anthropic',
  model: '',
  providerEnv: { ANTHROPIC_BASE_URL: 'https://gw.example.com', OPENAI_BASE_URL: 'https://not-used' },
  osvDbPath: '',
  concurrency: 2,
  timeoutMinutes: 20,
  coverageGapsAsRisk: false
}

describe('scan arguments and environment', () => {
  it('passes the target after -- and adds --no-llm for static scans', () => {
    expect(scanArgs('/s/x', 'static')).toEqual(['scan', '--format', 'json', '--no-llm', '--', '/s/x'])
    expect(scanArgs('-weird', 'llm')).toEqual(['scan', '--format', 'json', '--', '-weird'])
    expect(scanArgs('/s/x', 'static', '/d/b.yaml')).toEqual([
      'scan', '--format', 'json', '--no-llm', '--baseline', '/d/b.yaml', '--show-suppressed', '--', '/s/x'
    ])
  })

  it('gives static scans no provider settings', () => {
    const env = buildScanEnv({ PATH: '/bin' }, settings, { ANTHROPIC_API_KEY: 'secret' })
    expect(env.SKILLSPECTOR_PROVIDER).toBeUndefined()
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(env.NO_COLOR).toBe('1')
  })

  it('gives LLM scans only the active provider settings', () => {
    const env = buildScanEnv(
      { PATH: '/bin' },
      { ...settings, mode: 'llm', model: 'm1', osvDbPath: '/osv' },
      { ANTHROPIC_API_KEY: 'secret', OPENAI_API_KEY: 'other' },
      ['/extra']
    )
    expect(env.SKILLSPECTOR_PROVIDER).toBe('anthropic')
    expect(env.SKILLSPECTOR_MODEL).toBe('m1')
    expect(env.ANTHROPIC_API_KEY).toBe('secret')
    expect(env.ANTHROPIC_BASE_URL).toBe('https://gw.example.com')
    expect(env.OPENAI_API_KEY).toBeUndefined()
    expect(env.OPENAI_BASE_URL).toBeUndefined()
    expect(env.SKILLSPECTOR_OSV_DB_PATH).toBe('/osv')
    expect(env.PATH!.split(path.delimiter)).toEqual(['/bin', '/extra'])
  })
})

describe('locating the CLI', () => {
  it('parses version strings', () => {
    expect(parseVersion('SkillSpector v2.14.0')).toBe('2.14.0')
    expect(parseVersion('skillspector 1.2.3rc1')).toBe('1.2.3')
    expect(parseVersion('nothing')).toBeUndefined()
  })

  it('prefers the configured path and checks PATH and ~/.local/bin', async () => {
    const home = path.resolve('/home/t')
    const c = await candidatePaths({
      configuredPath: '/custom/skillspector',
      platform: 'linux',
      home,
      env: { PATH: ['/a', '/b'].join(path.delimiter) }
    })
    expect(c[0]).toBe('/custom/skillspector')
    expect(c).toContain(path.join('/a', 'skillspector'))
    expect(c).toContain(path.join(home, '.local', 'bin', 'skillspector'))
  })

  it('finds a working CLI and reports its version', async () => {
    const exe = await makeFakeCli()
    const st = await locateSkillspector({
      platform: process.platform,
      home: os.homedir(),
      env: { PATH: path.dirname(exe) }
    })
    expect(st.found).toBe(true)
    expect(st.path).toBe(exe)
    expect(st.version).toBe('9.8.7')
  })

  it('reports not found', async () => {
    const st = await locateSkillspector({
      configuredPath: path.join(os.tmpdir(), 'nope', 'skillspector'),
      platform: process.platform,
      home: path.join(os.tmpdir(), 'no-home'),
      env: { PATH: path.join(os.tmpdir(), 'no-bin') },
      probe: async () => ({ error: 'should not be called' })
    })
    expect(st.found).toBe(false)
  })
})

describe('scanSkill with a fake CLI', () => {
  const base = { skillId: 'abc', target: path.join(FIXTURES, 'skills', 'tidy-notes'), fingerprint: 'f1', mode: 'static' as const, timeoutMs: 30000 }

  it('reads a SAFE report even with noise before the JSON', async () => {
    const exe = await makeFakeCli()
    const out = await scanSkill({ ...base, exe, env: { ...process.env, FAKE_MODE: 'safe' } })
    expect(out.result.status).toBe('ok')
    expect(out.result.recommendation).toBe('SAFE')
    expect(out.result.exitCode).toBe(0)
    expect(out.result.fingerprint).toBe('f1')
    const args = JSON.parse(await fs.readFile(path.join(os.tmpdir(), 'fake-skillspector-last-args.json'), 'utf8'))
    expect(args).toEqual(['scan', '--format', 'json', '--no-llm', '--', base.target])
  })

  it('treats exit 1 with a report as a valid DO NOT INSTALL result', async () => {
    const exe = await makeFakeCli()
    const out = await scanSkill({ ...base, exe, env: { ...process.env, FAKE_MODE: 'danger' } })
    expect(out.result.status).toBe('ok')
    expect(out.result.exitCode).toBe(1)
    expect(out.result.recommendation).toBe('DO_NOT_INSTALL')
    expect(out.result.findings.length).toBeGreaterThan(0)
    expect(out.raw).toBeTruthy()
  })

  it('turns exit 2 into an error with the stderr message', async () => {
    const exe = await makeFakeCli()
    const out = await scanSkill({ ...base, exe, env: { ...process.env, FAKE_MODE: 'fail' } })
    expect(out.result.status).toBe('error')
    expect(out.result.error).toContain('Cannot determine input type')
    expect(out.result.error).toContain('exit 2')
  })

  it('reports output that is not JSON', async () => {
    const exe = await makeFakeCli()
    const out = await scanSkill({ ...base, exe, env: { ...process.env, FAKE_MODE: 'garbage' } })
    expect(out.result.status).toBe('error')
    expect(out.result.error).toContain('no JSON')
  })

  it('times out and can be cancelled', async () => {
    const exe = await makeFakeCli()
    const timed = await scanSkill({ ...base, exe, timeoutMs: 500, env: { ...process.env, FAKE_MODE: 'hang' } })
    expect(timed.result.error).toContain('timed out')

    const ctrl = new AbortController()
    setTimeout(() => ctrl.abort(), 300)
    const cancelled = await scanSkill({ ...base, exe, signal: ctrl.signal, env: { ...process.env, FAKE_MODE: 'hang' } })
    expect(cancelled.cancelled).toBe(true)
  })

  it('handles a missing executable', async () => {
    const out = await scanSkill({ ...base, exe: path.join(os.tmpdir(), 'missing-skillspector'), env: process.env })
    expect(out.result.status).toBe('error')
    expect(out.result.error).toContain('Could not start')
  })

  it('extracts JSON surrounded by noise', () => {
    expect(extractJson('x\n{"a":1}\ny')).toEqual({ a: 1 })
    expect(extractJson('')).toBeUndefined()
  })
})

describe('ScanQueue', () => {
  it('respects concurrency, finishes all jobs and supports cancel', async () => {
    let active = 0
    let maxActive = 0
    const snapshots: QueueSnapshot[] = []
    const queue = new ScanQueue(
      async (id, signal) => {
        active++
        maxActive = Math.max(maxActive, active)
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, id === 'slow' ? 5000 : 30)
          signal.addEventListener('abort', () => {
            clearTimeout(t)
            resolve()
          })
        })
        active--
        return id === 'bad' ? 'failed' : 'done'
      },
      () => 2,
      (s) => snapshots.push(s)
    )
    queue.enqueue(['a', 'b', 'bad', 'c', 'slow', 'd'])
    queue.enqueue(['a']) // already queued: ignored
    await new Promise((r) => setTimeout(r, 200))
    queue.cancel(['slow'])
    await new Promise((r) => setTimeout(r, 200))
    const last = snapshots[snapshots.length - 1]
    expect(maxActive).toBe(2)
    expect(last.total).toBe(6)
    expect(last.done).toBe(4)
    expect(last.failed).toBe(1)
    expect(last.cancelled).toBe(1)
    expect(queue.isBusy()).toBe(false)
  })
})

const realCli = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'skillspector.exe' : 'skillspector')

describe.runIf(existsSync(realCli) && process.env.SKIP_REAL_SKILLSPECTOR !== '1')('real SkillSpector CLI', () => {
  it('scans a harmless fixture skill as SAFE', async () => {
    const out = await scanSkill({
      exe: realCli,
      skillId: 'real',
      target: path.join(FIXTURES, 'skills', 'tidy-notes'),
      fingerprint: 'x',
      mode: 'static',
      env: buildScanEnv(process.env, settings, {}),
      timeoutMs: 180000
    })
    expect(out.result.status).toBe('ok')
    expect(out.result.recommendation).toBe('SAFE')
  }, 200000)

  it('accepts the coverage baseline', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baseline-'))
    const baseline = path.join(dir, 'coverage-baseline.yaml')
    await fs.writeFile(baseline, COVERAGE_BASELINE_YAML)
    const out = await scanSkill({
      exe: realCli,
      skillId: 'real',
      target: path.join(FIXTURES, 'skills', 'tidy-notes'),
      fingerprint: 'x',
      mode: 'static',
      env: buildScanEnv(process.env, settings, {}),
      timeoutMs: 180000,
      baseline
    })
    expect(out.result.status).toBe('ok')
    expect(out.result.coverageMode).toBe('separate')
  }, 200000)
})
