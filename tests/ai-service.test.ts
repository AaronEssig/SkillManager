import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseModel } from '../src/main/ai/model-file'
import { readTexts } from '../src/main/ai/texts'
import { AiModelStore } from '../src/main/ai/model-store'
import type { AiRequest } from '../src/main/ai/request'
import { checkSkill } from '../src/main/checks'
import { SkillManagerService, type ServiceDeps } from '../src/main/service'
import { CHECKS_VERSION } from '../src/shared/checks'
import type { AiCheck, ScanEvent, ScanResult, Skill } from '../src/shared/types'
import { makeTree, skillMd } from './helpers'

const MODEL = path.join(import.meta.dirname, '../ai/tests/fixtures/toy.skillmodel')
const MODEL_ID = parseModel(await fs.readFile(MODEL)).info.id
/** For tests in which the app comes without a model. */
const NONE = path.join(import.meta.dirname, 'no.skillmodel')

/** Another valid model: the same one with another id. */
async function otherModel(): Promise<{ file: string; id: string }> {
  const data = await fs.readFile(MODEL)
  const id = '0123456789abcdef'
  data.write(id, data.indexOf(MODEL_ID), 'latin1')
  const file = path.join(await makeTree({}), 'other.skillmodel')
  await fs.writeFile(file, data)
  return { file, id }
}

/** Stands for the thread with the network: reports skills that have "sign" in a file name. */
class FakeAi {
  requests: AiRequest[] = []
  signals: (AbortSignal | undefined)[] = []
  closed = 0
  answer = (r: AiRequest): Promise<AiCheck> => {
    const file = r.files.find((f) => f.includes('sign'))
    return Promise.resolve({ model: MODEL_ID, score: file ? 5 : -5, reported: !!file, ...(file && { file, first: 1, last: 2, snippet: 'x' }) })
  }
  run(r: AiRequest, signal?: AbortSignal): Promise<AiCheck> {
    this.requests.push(r)
    this.signals.push(signal)
    return this.answer(r)
  }
  close(): Promise<void> {
    this.closed++
    return Promise.resolve()
  }
}

async function setup(deps: Partial<ServiceDeps> = {}): Promise<{ service: SkillManagerService; ai: FakeAi; events: ScanEvent[]; skills: Skill[]; userData: string }> {
  const home = await makeTree({
    '.claude/skills/calm/SKILL.md': skillMd('calm', 'Harmless'),
    '.claude/skills/odd/SKILL.md': skillMd('odd', 'Has the sign'),
    '.claude/skills/odd/sign.md': 'sign'
  })
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-data-'))
  const ai = new FakeAi()
  const events: ScanEvent[] = []
  const service = new SkillManagerService({
    userDataDir: userData,
    home,
    platform: process.platform,
    env: { PATH: '' },
    cipher: { isAvailable: () => false, encrypt: () => Buffer.alloc(0), decrypt: () => '' },
    check: checkSkill,
    ai,
    includedModel: NONE,
    emit: (e) => events.push(e),
    ...deps
  })
  const { skills } = await service.discover()
  await service.recheckResults()
  return { service, ai, events, skills: skills.sort((a, b) => a.name.localeCompare(b.name)), userData }
}

/** Stores a scan result with own checks. */
async function scanned(service: SkillManagerService, skill: Skill, over: Partial<ScanResult> = {}): Promise<void> {
  await service.results.put(
    {
      skillId: skill.id,
      target: skill.realPath,
      fingerprint: skill.fingerprint,
      scannedAt: '2026-01-01T00:00:00.000Z',
      durationMs: 1,
      mode: 'static',
      status: 'ok',
      exitCode: 0,
      findings: [],
      suppressedCount: 0,
      checks: { version: CHECKS_VERSION, files: 1, hits: [] },
      ...over
    },
    { issues: [] }
  )
}
const aiOf = async (service: SkillManagerService, skill: Skill): Promise<AiCheck | undefined> => (await service.getResults())[skill.id].ai

describe('AiModelStore', () => {
  it('keeps a copy of the chosen model', async () => {
    const file = path.join(await makeTree({}), 'deep', 'model.skillmodel')
    const store = new AiModelStore(file, NONE)
    const chosen = { file, info: { id: MODEL_ID, own: true } }
    expect(await store.load()).toBeNull()
    await store.choose(MODEL)
    expect(await store.load()).toMatchObject(chosen)
    expect(await new AiModelStore(file, NONE).load()).toMatchObject(chosen)
    await store.remove()
    expect(await store.load()).toBeNull()
    expect(await new AiModelStore(file, NONE).load()).toBeNull()
  })

  it('uses the model that comes with the app until the user chooses one, and goes back to it', async () => {
    const file = path.join(await makeTree({}), 'model.skillmodel')
    const other = await otherModel()
    const store = new AiModelStore(file, MODEL)
    const included = { file: MODEL, info: { id: MODEL_ID, own: false } }
    expect(await store.load()).toMatchObject(included)
    await store.choose(other.file)
    expect(await store.load()).toMatchObject({ file, info: { id: other.id, own: true } })
    expect(await new AiModelStore(file, MODEL).load()).toMatchObject({ file, info: { id: other.id, own: true } })
    await store.remove()
    expect(await store.load()).toMatchObject(included)
    expect(await new AiModelStore(file, MODEL).load()).toMatchObject(included)
  })

  it('uses the model that comes with the app if this version cannot read the chosen one', async () => {
    const file = path.join(await makeTree({ 'model.skillmodel': 'SKILLAI1 from an older version' }), 'model.skillmodel')
    expect(await new AiModelStore(file, MODEL).load()).toMatchObject({ file: MODEL, info: { own: false } })
  })

  it('keeps the old model if the new file is none', async () => {
    const store = new AiModelStore(path.join(await makeTree({}), 'model.skillmodel'), NONE)
    await store.choose(MODEL)
    const wrong = path.join(await makeTree({ 'notes.txt': 'hello' }), 'notes.txt')
    await expect(store.choose(wrong)).rejects.toMatchObject({ code: 'not-a-model' })
    await expect(store.choose(path.join(wrong, 'missing'))).rejects.toThrow()
    expect(await store.load()).toMatchObject({ info: { id: MODEL_ID } })
  })

  it('refuses a model whose vocabulary is broken, although all checksums are right', async () => {
    const store = new AiModelStore(path.join(await makeTree({}), 'model.skillmodel'), NONE)
    const data = await fs.readFile(MODEL)
    const begin = 12 + data.readUInt32LE(8)
    const { size, sha256 } = (JSON.parse(data.toString('utf8', 12, begin)) as { parts: { tokenizer: { size: number; sha256: string } } }).parts.tokenizer
    const broken = Buffer.from(data)
    broken.fill(0, begin, begin + size)
    broken.write(createHash('sha256').update(broken.subarray(begin, begin + size)).digest('hex'), data.indexOf(sha256), 'latin1')
    const file = path.join(await makeTree({}), 'broken.skillmodel')
    await fs.writeFile(file, broken)
    await expect(store.choose(file)).rejects.toMatchObject({ code: 'damaged' })
    expect(await store.load()).toBeNull()
  })

  it('does not take a file that is locked for a moment for a missing one', async () => {
    const file = path.join(await makeTree({}), 'model.skillmodel')
    // Reading a folder fails, like a file that a virus scanner holds.
    await fs.mkdir(file)
    const store = new AiModelStore(file, MODEL, [1, 1])
    expect(await store.load()).toBeUndefined()
    await fs.rmdir(file)
    await fs.copyFile(MODEL, file)
    expect(await store.load()).toMatchObject({ file, info: { own: true } })
  })
})

describe('readTexts', () => {
  it('reads what someone wrote, in the order of the model', async () => {
    const dir = await makeTree({ 'SKILL.md': '# Zürich', 'a.txt': 'one', 'run.py': 'print(1)', 'logo.png': 'x', 'package-lock.json': '{}', 'empty.md': '' })
    await fs.writeFile(path.join(dir, 'wide.ps1'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Get-Date', 'utf16le')]))
    await fs.writeFile(path.join(dir, 'zeros.sh'), 'ec\0ho a')
    expect(await readTexts(dir, (await fs.readdir(dir)).sort())).toEqual({
      files: [['SKILL.md', '# Zürich'], ['run.py', 'print(1)'], ['wide.ps1', 'Get-Date'], ['zeros.sh', 'echo a'], ['a.txt', 'one']],
      partial: false
    })
  })

  it('says that it could not read a file', async () => {
    const dir = await makeTree({ 'skill/SKILL.md': '# One', 'skill/huge.txt': 'a'.repeat(1_000_001), 'outside.md': 'secret' })
    const skill = path.join(dir, 'skill')
    await fs.writeFile(path.join(skill, 'data.txt'), Buffer.from([1, 2, 0, 0, 5, 6]))
    for (const file of ['huge.txt', 'data.txt', 'gone.md', '../outside.md'])
      expect([file, await readTexts(skill, ['SKILL.md', file])]).toEqual([file, { files: [['SKILL.md', '# One']], partial: true }])
  })

  it('reads the start of SKILL.md even if it is huge', async () => {
    const dir = await makeTree({ 'SKILL.md': 'a'.repeat(3_000_000) })
    expect(await readTexts(dir, ['SKILL.md'])).toEqual({ files: [['SKILL.md', 'a'.repeat(1_000_000)]], partial: true })
  })

  it('stops when it has more than enough', async () => {
    const dir = await makeTree({ 'a.txt': 'a'.repeat(60), 'run.py': 'b'.repeat(60), 'SKILL.md': 'c'.repeat(60) })
    const { files, partial } = await readTexts(dir, ['a.txt', 'run.py', 'SKILL.md'], 100)
    expect(files.map(([file]) => file)).toEqual(['SKILL.md', 'run.py'])
    expect(partial).toBe(true)
  })
})

describe('AI model in the service', () => {
  it('asks nothing without a model', async () => {
    const { service, ai, skills } = await setup()
    await scanned(service, skills[0])
    await service.recheckResults()
    expect(await service.getAiModel()).toBeNull()
    expect(ai.requests).toEqual([])
    expect(await aiOf(service, skills[0])).toBeUndefined()
  })

  it('asks the model that comes with the app about all scanned skills', async () => {
    const { service, ai, skills } = await setup({ includedModel: MODEL })
    const [calm, odd] = skills
    await scanned(service, calm)
    await scanned(service, odd)
    await service.recheckResults()
    expect(await service.getAiModel()).toMatchObject({ id: MODEL_ID, own: false })
    expect(ai.requests.map((r) => r.model)).toEqual([MODEL, MODEL])
    expect(await aiOf(service, calm)).toMatchObject({ model: MODEL_ID, reported: false })
    expect(await aiOf(service, odd)).toMatchObject({ model: MODEL_ID, reported: true })
  })

  it('goes back to the model that comes with the app when the own one is removed', async () => {
    const { service, ai, skills } = await setup({ includedModel: MODEL })
    const other = await otherModel()
    await scanned(service, skills[0])
    const { answer } = ai
    ai.answer = () => Promise.resolve({ model: other.id, score: 1, reported: true })
    expect(await service.setAiModel(other.file)).toEqual({ model: expect.objectContaining({ id: other.id, own: true }) })
    await service.recheckResults()
    expect(await aiOf(service, skills[0])).toMatchObject({ model: other.id })
    ai.answer = answer
    expect(await service.setAiModel(null)).toEqual({ model: expect.objectContaining({ id: MODEL_ID, own: false }) })
    await service.recheckResults()
    expect(ai.requests.at(-1)?.model).toBe(MODEL)
    expect(await aiOf(service, skills[0])).toMatchObject({ model: MODEL_ID })
  })

  it('asks nothing while the model is switched off, and forgets its answers', async () => {
    const { service, ai, skills } = await setup({ includedModel: MODEL })
    const [calm, odd] = skills
    await scanned(service, calm)
    await service.recheckResults()
    const { closed } = ai

    await service.updateSettings({ useAiModel: false })
    await scanned(service, odd)
    await service.recheckResults()
    for (const result of Object.values(await service.getResults())) expect('ai' in result).toBe(false)
    expect(ai.requests).toHaveLength(1)
    // A request that is running ends, and the memory is free again.
    expect(ai.closed).toBe(closed + 1)
    // The settings still say which model it would be.
    expect(await service.getAiModel()).toMatchObject({ id: MODEL_ID })

    await service.updateSettings({ useAiModel: true })
    await service.recheckResults()
    for (const skill of skills) expect(await aiOf(service, skill)).toMatchObject({ model: MODEL_ID })
  })

  it('does not keep an answer that arrives after the model was switched off', async () => {
    const { service, ai, skills } = await setup({ includedModel: MODEL })
    for (const s of skills) await scanned(service, s)
    const { answer } = ai
    ai.answer = async (r) => {
      await service.updateSettings({ useAiModel: false })
      return answer(r)
    }
    await service.recheckResults()
    await service.recheckResults()
    expect(ai.requests).toHaveLength(1)
    for (const result of Object.values(await service.getResults())) expect('ai' in result).toBe(false)
  })

  it('does not disturb the model when something else is set', async () => {
    const { service, ai, skills } = await setup({ includedModel: MODEL })
    await scanned(service, skills[0])
    await service.recheckResults()
    const { closed } = ai
    await service.updateSettings({ theme: 'dark', useAiModel: true })
    expect(ai.closed).toBe(closed)
    expect(ai.requests).toHaveLength(1)
  })

  it('asks a new model about all scanned skills, without a new scan', async () => {
    const { service, ai, events, skills } = await setup()
    const [calm, odd] = skills
    await scanned(service, calm)
    await scanned(service, odd)
    expect(await service.setAiModel(MODEL)).toEqual({ model: expect.objectContaining({ id: MODEL_ID }) })
    await service.recheckResults()
    expect(await aiOf(service, calm)).toEqual({ model: MODEL_ID, score: -5, reported: false })
    expect(await aiOf(service, odd)).toMatchObject({ reported: true, file: 'sign.md' })
    expect((await service.getResults())[odd.id].scannedAt).toBe('2026-01-01T00:00:00.000Z')
    expect(events.filter((e) => e.type === 'result')).toHaveLength(2)
    expect(ai.requests.map((r) => [r.skillDir, r.files])).toEqual([
      [calm.realPath, ['SKILL.md']],
      [odd.realPath, ['sign.md', 'SKILL.md'].sort()]
    ])
    expect(await fs.readFile(ai.requests[0].model)).toEqual(await fs.readFile(MODEL))

    await service.recheckResults()
    expect(ai.requests).toHaveLength(2)
  })

  it('checks again with another model and forgets the answers when the model is removed', async () => {
    const { service, ai, skills } = await setup()
    const [calm] = skills
    await scanned(service, calm)
    await service.setAiModel(MODEL)
    await service.recheckResults()
    const other = await otherModel()
    ai.answer = () => Promise.resolve({ model: other.id, score: 1, reported: true })
    const closed = ai.closed
    await service.setAiModel(other.file)
    await service.recheckResults()
    expect(ai.closed).toBeGreaterThan(closed)
    expect(await aiOf(service, calm)).toEqual({ model: other.id, score: 1, reported: true })
    expect(await service.setAiModel(null)).toEqual({ model: null })
    await service.recheckResults()
    expect('ai' in (await service.getResults())[calm.id]).toBe(false)
  })

  it('says why a file is not used and keeps the model', async () => {
    const { service } = await setup()
    await service.setAiModel(MODEL)
    const dir = await makeTree({ 'notes.txt': 'hello' })
    expect(await service.setAiModel(path.join(dir, 'notes.txt'))).toEqual({ model: expect.objectContaining({ id: MODEL_ID }), error: 'not-a-model' })
    expect((await service.setAiModel(path.join(dir, 'missing'))).error).toContain('ENOENT')
    expect(await service.getAiModel()).toMatchObject({ id: MODEL_ID })
  })

  it('keeps the reason if the model could not answer, and does not ask again and again', async () => {
    const { service, ai, skills } = await setup()
    await scanned(service, skills[0])
    ai.answer = () => Promise.reject(new Error('timeout'))
    await service.setAiModel(MODEL)
    await service.recheckResults()
    expect(await aiOf(service, skills[0])).toEqual({ model: MODEL_ID, reported: false, error: 'timeout' })
    await service.recheckResults()
    expect(ai.requests).toHaveLength(1)
  })

  it('stops with the old model as soon as there is another one', async () => {
    const { service, ai, skills } = await setup()
    for (const s of skills) await scanned(service, s)
    const other = await otherModel()
    let first = true
    ai.answer = async () => {
      if (!first) return { model: other.id, score: 1, reported: false }
      first = false
      await service.setAiModel(other.file)
      throw new Error('exit 1')
    }
    await service.setAiModel(MODEL)
    await service.recheckResults()
    await service.recheckResults()
    expect(ai.requests).toHaveLength(1 + skills.length)
    for (const s of skills) expect(await aiOf(service, s)).toEqual({ model: other.id, score: 1, reported: false })
  })

  it('asks again if its thread was ended while it worked', async () => {
    const { service, ai, skills } = await setup()
    await scanned(service, skills[0])
    const answer = ai.answer
    ai.answer = async () => {
      ai.answer = answer
      // The user chooses the same model once more.
      await service.setAiModel(MODEL)
      throw new Error('closed')
    }
    await service.setAiModel(MODEL)
    await service.recheckResults()
    await service.recheckResults()
    expect(await aiOf(service, skills[0])).toEqual({ model: MODEL_ID, score: -5, reported: false })
    expect(ai.requests).toHaveLength(2)
  })

  it('forgets the answers of another model about skills that changed since', async () => {
    const { service, ai, skills } = await setup()
    const [calm, odd] = skills
    const answer = { model: 'fedcba9876543210', score: 5, reported: true, file: 'SKILL.md', first: 1, last: 1 }
    await scanned(service, calm, { fingerprint: 'older', ai: answer })
    await scanned(service, { ...odd, id: odd.id.replace(/./g, 'a') }, { ai: answer })
    await service.setAiModel(MODEL)
    await service.recheckResults()
    for (const result of Object.values(await service.getResults())) expect('ai' in result).toBe(false)
    expect(ai.requests).toEqual([])
  })

  it('keeps the answers while the model cannot be read', async () => {
    const { service, ai, skills, userData } = await setup()
    await scanned(service, skills[0])
    await service.setAiModel(MODEL)
    await service.recheckResults()
    const before = await aiOf(service, skills[0])
    const file = path.join(userData, 'ai', 'skills.skillmodel')
    await fs.rm(file)
    await fs.mkdir(file)
    // As after a new start of the app: nothing is known about the model yet.
    Object.assign(service, { aiModel: new AiModelStore(file, NONE, []) })
    expect(await service.getAiModel()).toBeNull()
    await service.recheckResults()
    expect(await aiOf(service, skills[0])).toEqual(before)
    expect(ai.requests).toHaveLength(1)
  })

  it('says that it did not read everything if not even the list of files is complete', async () => {
    const { service, skills } = await setup()
    skills[0].filesTruncated = true
    await scanned(service, skills[0])
    await service.setAiModel(MODEL)
    await service.recheckResults()
    expect(await aiOf(service, skills[0])).toEqual({ model: MODEL_ID, score: -5, reported: false, partial: true })
  })

  it('is not used if the verdict is left to SkillSpector', async () => {
    const { service, ai, skills } = await setup()
    await service.updateSettings({ skillspector: { coverageGapsAsRisk: true } })
    await scanned(service, skills[0])
    await service.setAiModel(MODEL)
    await service.recheckResults()
    expect(ai.requests).toEqual([])
  })
})
