import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Cipher } from '../src/main/secrets'
import { SkillManagerService } from '../src/main/service'
import { ResultsStore } from '../src/main/store'
import type { ScanEvent } from '../src/shared/types'
import { makeTree, skillMd } from './helpers'

const FIXTURES = path.join(import.meta.dirname, 'fixtures')

const fakeCipher: Cipher = {
  isAvailable: () => true,
  encrypt: (s) => Buffer.from(`enc:${s}`),
  decrypt: (b) => b.toString().replace(/^enc:/, '')
}

async function fakeCli(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'svc-cli-'))
  const js = path.join(dir, 'cli.cjs')
  await fs.writeFile(
    js,
    `const fs=require('fs');const a=process.argv.slice(2);
if(a[0]==='--version'){console.log('SkillSpector v2.0.0');process.exit(0)}
const t=a[a.length-1];const danger=t.includes('risky');
process.stdout.write(fs.readFileSync(${JSON.stringify(FIXTURES)}+'/'+(danger?'report-danger.json':'report-safe.json'),'utf8'));
process.exit(danger?1:0)`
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

async function setup(): Promise<{ service: SkillManagerService; events: ScanEvent[]; userData: string; home: string }> {
  const home = await makeTree({
    '.claude/skills/tidy/SKILL.md': skillMd('tidy', 'Tidy things'),
    '.claude/skills/tidy/notes.txt': 'hello',
    '.agents/skills/risky-thing/SKILL.md': skillMd('risky-thing', 'Risky'),
    '.agents/skills/risky-thing/run.py': 'print(1)'
  })
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'svc-data-'))
  const events: ScanEvent[] = []
  const service = new SkillManagerService({
    userDataDir: userData,
    home,
    platform: process.platform,
    env: { PATH: '' },
    cipher: fakeCipher,
    emit: (e) => events.push(e)
  })
  await service.updateSettings({ skillspector: { executablePath: await fakeCli() } })
  return { service, events, userData, home }
}

describe('SkillManagerService', () => {
  it('discovers skills in the built-in locations of the home folder', async () => {
    const { service } = await setup()
    const res = await service.discover()
    expect(res.skills.map((s) => s.name).sort()).toEqual(['risky-thing', 'tidy'])
    const claudeLoc = res.locations.find((l) => l.id === 'claude-code:~/.claude/skills')!
    expect(claudeLoc.exists).toBe(true)
    expect(claudeLoc.skillCount).toBe(1)
  })

  it('scans skills, emits events and persists results', async () => {
    const { service, events, userData } = await setup()
    const { skills } = await service.discover()
    const st = await service.checkSkillspector()
    expect(st).toMatchObject({ found: true, version: '2.0.0' })
    const started = await service.startScans(skills.map((s) => s.id))
    expect(started.started).toBe(2)

    for (let i = 0; i < 100 && !events.some((e) => e.type === 'queue' && e.snapshot.total === 2 && e.snapshot.done + e.snapshot.failed === 2); i++) {
      await new Promise((r) => setTimeout(r, 50))
    }
    const results = await service.getResults()
    const risky = skills.find((s) => s.name === 'risky-thing')!
    const tidy = skills.find((s) => s.name === 'tidy')!
    expect(results[risky.id].recommendation).toBe('DO_NOT_INSTALL')
    expect(results[tidy.id].recommendation).toBe('SAFE')
    expect(results[tidy.id].fingerprint).toBe(tidy.fingerprint)
    expect(events.filter((e) => e.type === 'result')).toHaveLength(2)
    expect(await service.results.getRaw(risky.id)).toBeTruthy()

    await service.shutdown()
    const reloaded = new ResultsStore(userData)
    expect(Object.keys(await reloaded.load()).sort()).toEqual([risky.id, tidy.id].sort())
  })

  it('refuses to start scans without SkillSpector', async () => {
    const { service } = await setup()
    const { skills } = await service.discover()
    await service.updateSettings({ skillspector: { executablePath: path.join(os.tmpdir(), 'missing', 'skillspector') } })
    const res = await service.startScans([skills[0].id])
    expect(res.started).toBe(0)
    expect(res.error).toContain('not found')
  })

  it('only reads files that belong to a skill', async () => {
    const { service } = await setup()
    const { skills } = await service.discover()
    const tidy = skills.find((s) => s.name === 'tidy')!
    const f = await service.readSkillFile(tidy.id, 'notes.txt')
    expect(f.content).toBe('hello')
    await expect(service.readSkillFile(tidy.id, '../../../etc/passwd')).rejects.toThrow()
    await expect(service.readSkillFile('unknown', 'notes.txt')).rejects.toThrow()
  })

  it('does not allow trashing plugin skills or unknown paths', async () => {
    const { service } = await setup()
    const { skills } = await service.discover()
    const tidy = skills.find((s) => s.name === 'tidy')!
    expect(service.trashableOrigin(tidy.id, tidy.origins[0].path).path).toBe(tidy.origins[0].path)
    expect(service.trashableOrigin(tidy.id, '/etc').error).toBeTruthy()
  })

  it('stores secrets encrypted and never returns their values', async () => {
    const { service, userData } = await setup()
    const status = await service.setSecret('ANTHROPIC_API_KEY', 'sk-ant-123')
    expect(status.stored.ANTHROPIC_API_KEY).toBe(true)
    const onDisk = await fs.readFile(path.join(userData, 'secrets.json'), 'utf8')
    expect(onDisk).not.toContain('sk-ant-123')
    expect(await service.secrets.all()).toEqual({ ANTHROPIC_API_KEY: 'sk-ant-123' })
    await expect(service.setSecret('PATH', 'x')).rejects.toThrow()
    const cleared = await service.setSecret('ANTHROPIC_API_KEY', null)
    expect(cleared.stored.ANTHROPIC_API_KEY).toBe(false)
  })
})
