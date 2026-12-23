import fs from 'node:fs'
import path from 'node:path'
import { Tokenizer } from '@huggingface/tokenizers'
import { describe, expect, it } from 'vitest'
import { Cutter, heading, lineEnds, passage, readable, type Layout, type TextFile } from '@shared/ai/pieces'
import { BITS, numbers, Words } from '@shared/ai/words'
import { decode } from '../src/main/ai/texts'

/** Written by the training tool, see ai/tests/test_fixture.py. */
interface Fixture {
  layout: Layout
  limit: number
  tokenizer: object
  skills: {
    name: string
    files: TextFile[]
    pieces: { file: number; start: number; ids: number[]; lines: number[] }[]
    partial: boolean
    /** Numbers of the words, and what the weights of the test say about them. */
    words: number[]
    score: number
    place: [file: number, first: number, last: number]
  }[]
  /** Path, content in base64, and its text or null if it is something else. */
  texts: [string, string, string | null][]
  headings: [string, string][]
  readable: [string, boolean][]
  passages: [number[], number[], [number, number]][]
}
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, '../ai/tests/fixtures/pieces.json'), 'utf8')) as Fixture
const cutter = new Cutter(new Tokenizer(fixture.tokenizer, {}), fixture.layout)

describe('the app cuts skills exactly like the training tool', () => {
  it.each(fixture.skills.map((s) => [s.name, s] as const))('%s', (_name, { files, pieces, partial }) => {
    const cut = cutter.cut(files, fixture.limit)
    expect(cut.pieces.map((p) => ({ file: p.file, start: p.start, ids: p.ids, lines: p.lines }))).toEqual(pieces)
    expect(cut.partial).toBe(partial)
  })

  it.each(fixture.skills.map((s) => [s.name, s] as const))('finds the same words: %s', (_name, { files, words, score, place }) => {
    const { pieces } = cutter.cut(files, fixture.limit)
    expect([...numbers(pieces)].sort((a, b) => a - b)).toEqual(words)
    // The same weights as in the test of the training tool. They have no meaning.
    const odd = new Words(Int8Array.from({ length: 1 << BITS }, (_, i) => ((i * 7919) % 255) - 127), 0.05)
    expect(odd.score(pieces)).toBeCloseTo(score, 9)
    expect(odd.place(pieces)).toEqual({ file: place[0], first: place[1], last: place[2] })
  })

  it('gets the same text out of a file', () => {
    for (const [file, data, want] of fixture.texts) expect([file, decode(Buffer.from(data, 'base64'), file) ?? null]).toEqual([file, want])
  })

  it('finds the same heading', () => {
    for (const [text, want] of fixture.headings) expect(heading(text)).toBe(want)
  })

  it('reads the same files', () => {
    for (const [file, want] of fixture.readable) expect([file, readable(file)]).toEqual([file, want])
  })

  it('names the same lines', () => {
    for (const [tokens, lines, want] of fixture.passages) expect(passage(tokens, lines)).toEqual(want)
  })

  it('tells when something was left out', () => {
    const skill = fixture.skills.find((s) => s.name === 'plain')!
    const text = skill.files[0][1]
    const enough = skill.pieces.length
    const partial = (limit: number, ...files: TextFile[]): boolean => cutter.cut(files, limit).partial
    expect(partial(99, ['SKILL.md', text], ['a.txt', text], ['blank.txt', ' \n'], ['logo.png', 'x'])).toBe(false)
    expect(partial(enough, ['SKILL.md', text], ['blank.txt', ' \n'])).toBe(false)
    expect(partial(enough - 1, ['SKILL.md', text])).toBe(true)
    expect(partial(enough, ['SKILL.md', text], ['a.txt', 'one'])).toBe(true)
  })

  it('tells when a text of few but long words was too long', () => {
    const { length } = fixture.layout
    // Stands for a vocabulary with very long words: one token for every 100 characters.
    const words = new Cutter({ encode: (t) => ({ ids: Array<number>(1 + Math.floor(t.length / 100)).fill(0) }), get_vocab: () => new Map([['a', 0]]) }, fixture.layout)
    const most = 3 * length * 6
    expect(words.cut([['SKILL.md', 'a'.repeat(most)]], 3).partial).toBe(false)
    const long = words.cut([['SKILL.md', 'a'.repeat(most + 1)]], 3)
    expect(long.partial).toBe(true)
    expect(long.pieces.length).toBeLessThan(3)
  })

  it('counts line ends in both kinds of vocabularies', () => {
    expect(lineEnds(new Map([['a', 0], ['Ċ', 1], ['ĊĊĠ', 2]]))).toEqual([0, 1, 2])
    expect(lineEnds(new Map([['a', 0], ['Ċ', 1], ['\n', 2], ['\n\n\n', 3]]))).toEqual([0, 0, 1, 3])
  })
})
