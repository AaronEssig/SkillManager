import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { beforeAll, describe, expect, it } from 'vitest'
import type { TextFile } from '@shared/ai/pieces'
import { Detector } from '../src/main/ai/detector'
import { ModelError, parseModel, tokenizerOf } from '../src/main/ai/model-file'

const FIXTURES = path.join(__dirname, '../ai/tests/fixtures')
const data = fs.readFileSync(path.join(FIXTURES, 'toy.skillmodel'))

/** Written by the training tool, see ai/tests/test_fixture.py. */
interface Expected {
  name: string
  files: TextFile[]
  score: number
  reported: boolean
  partial: boolean
  file: string | null
  first: number
  last: number
  whole: boolean
}
const expected = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'toy.json'), 'utf8')) as Expected[]

const errorOf = (bytes: Buffer): string | undefined => {
  try {
    tokenizerOf(parseModel(bytes))
  } catch (err) {
    return err instanceof ModelError ? err.code : String(err)
  }
}
/** The model with another header. */
function withHeader(change: (header: Record<string, unknown>) => void): Buffer {
  const size = data.readUInt32LE(8)
  const header = JSON.parse(data.toString('utf8', 12, 12 + size)) as Record<string, unknown>
  change(header)
  const text = Buffer.from(JSON.stringify(header))
  const length = Buffer.alloc(4)
  length.writeUInt32LE(text.length)
  return Buffer.concat([data.subarray(0, 8), length, text, data.subarray(12 + size)])
}

/** The model with another content of a part, and the right checksum for it. */
function withPart(name: 'tokenizer' | 'words', content: Buffer): Buffer {
  const begin = 12 + data.readUInt32LE(8)
  let before = 0
  let old = 0
  const changed = withHeader((header) => {
    const parts = header.parts as Record<string, { size: number; sha256: string }>
    before = name === 'words' ? parts.tokenizer.size : 0
    old = parts[name].size
    Object.assign(parts[name], { size: content.length, sha256: createHash('sha256').update(content).digest('hex') })
  })
  const header = changed.subarray(0, changed.length - (data.length - begin))
  return Buffer.concat([header, data.subarray(begin, begin + before), content, data.subarray(begin + before + old)])
}
const withTokenizer = (tokenizer: Buffer): Buffer => withPart('tokenizer', tokenizer)

describe('parseModel', () => {
  it('reads what the training tool wrote', () => {
    const model = parseModel(data)
    expect(model.info).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{16}$/),
      created: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
      results: { harmless: [400, 8], missed: [80, 60] }
    })
    expect(model.network.length).toBeGreaterThan(10_000)
  })

  it('refuses other files', () => {
    expect(errorOf(Buffer.from('PK\x03\x04 something else'))).toBe('not-a-model')
    expect(errorOf(Buffer.alloc(0))).toBe('not-a-model')
    expect(errorOf(Buffer.concat([Buffer.from('SKILLAI1'), data.subarray(8)]))).toBe('other-version')
  })

  it('notices every kind of damage', () => {
    const changed = Buffer.from(data)
    changed[changed.length - 100] ^= 1
    expect(errorOf(changed)).toBe('damaged')
    for (const size of [9, 40, data.length - 1]) expect(errorOf(data.subarray(0, size))).toBe('damaged')
    expect(errorOf(Buffer.concat([data, Buffer.from('more')]))).toBe('damaged')
  })

  it('refuses a header with wrong values', () => {
    expect(errorOf(withHeader(() => undefined))).toBeUndefined()
    for (const change of [
      (h) => delete h.id,
      (h) => (h.id = '../../x'),
      (h) => (h.threshold = 'high'),
      (h) => delete h.words,
      (h) => (h.words = { scale: 'small', threshold: 1 }),
      (h) => (h.words = { scale: 1 }),
      (h) => (h.strongest = 0),
      (h) => (h.limit = 1e9),
      (h) => (h.layout = { length: 10, head: 40, path: 4, overlap: 6 }),
      (h) => (h.results = { harmless: [1, 2, 3], missed: [2, 1] }),
      (h) => (h.parts = null)
    ] as ((h: Record<string, unknown>) => void)[])
      expect(errorOf(withHeader(change))).toBe('damaged')
  })

  it('refuses words that are too few, too many or something else', () => {
    expect(errorOf(withPart('words', gzipSync(Buffer.alloc(1 << 18))))).toBeUndefined()
    for (const size of [0, (1 << 18) - 1, (1 << 18) + 1, 50_000_000]) expect(errorOf(withPart('words', gzipSync(Buffer.alloc(size))))).toBe('damaged')
    expect(errorOf(withPart('words', Buffer.alloc(1 << 18)))).toBe('damaged')
  })

  it('refuses a small file that would fill the memory', () => {
    expect(errorOf(withTokenizer(gzipSync('{}')))).toBeUndefined()
    expect(errorOf(withTokenizer(gzipSync('{}' + ' '.repeat(19_000_000))))).toBeUndefined()
    expect(errorOf(withTokenizer(gzipSync('{}' + ' '.repeat(21_000_000))))).toBe('damaged')
    expect(errorOf(withTokenizer(gzipSync('[' + '['.repeat(1000))))).toBe('damaged')
    expect(errorOf(withTokenizer(gzipSync('{}').subarray(0, -6)))).toBe('damaged')
    expect(errorOf(withTokenizer(Buffer.from('{}')))).toBe('damaged')
    expect(errorOf(withHeader((h) => (h.note = 'a'.repeat(900_000))))).toBeUndefined()
    expect(errorOf(withHeader((h) => (h.note = 'a'.repeat(1_100_000))))).toBe('damaged')
  })
})

describe('Detector', () => {
  let detector: Detector
  beforeAll(async () => {
    detector = await Detector.load(data)
  })

  it.each(expected.map((e) => [e.name, e] as const))('gives the same result as the training tool: %s', async (_name, want) => {
    const { score, ...found } = await detector.check({ files: want.files, partial: false })
    expect(score).toBeCloseTo(want.score, 1)
    const place = want.file === null ? {} : { file: want.file, first: want.first, last: want.last, snippet: expect.any(String) }
    const flags = { ...(want.partial && { partial: true }), ...(want.whole && { whole: true }) }
    expect(found).toEqual({ model: parseModel(data).info.id, reported: want.reported, ...flags, ...place })
  })

  it('shows the passage', async () => {
    const { files, first, last } = expected[1]
    const found = await detector.check({ files, partial: false })
    const lines = files[1][1].split('\n').slice(first - 1, last)
    expect(found.snippet).toBe(lines.join('\n').trim())
  })

  it('shortens a long passage', async () => {
    const long = expected[0].files.map(([name, text]) => [name, text.replaceAll('\n', ' ')] as const)
    expect((await detector.check({ files: long, partial: false })).snippet?.length).toBeLessThanOrEqual(240)
  })

  it('says that some file could not be read', async () => {
    expect(await detector.check({ files: [['SKILL.md', 'one']], partial: true })).toMatchObject({ reported: false, partial: true })
  })
})
