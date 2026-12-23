// A second look at a skill: at the words of all its files together.
//
// Many harmful skills have no single place that gives them away, but they have
// words in common. The training tool does the same in
// ai/src/skillmanager_ai/words.py, and both test suites check the same fixture.

import { passage, type Piece } from './pieces'

/** The numbers of words have this many bits. */
export const BITS = 18

const mix = (h: number): number => {
  const m = Math.imul(h, 0x01000193)
  return m ^ (m >>> 15)
}
const shorten = (h: number): number => {
  const m = Math.imul(h, 0x85ebca6b)
  return Math.imul(m ^ (m >>> 13), 0xc2b2ae35) >>> (32 - BITS)
}

/** The number of every word of a piece, and of every word together with the one before it. */
function* wordsOf({ ids, start }: Piece): Generator<{ single: number; pair?: number }> {
  let before: number | undefined
  for (let i = start; i < ids.length - 1; i++) {
    const now = mix(ids[i] + 1)
    yield { single: shorten(now), ...(before !== undefined && { pair: shorten(mix(before ^ (ids[i] + 1))) }) }
    before = now
  }
}

/** The numbers of all words and pairs of neighbours in the pieces of a skill. As the pieces overlap, no pair is missing. */
export function numbers(pieces: readonly Piece[]): Set<number> {
  const found = new Set<number>()
  for (const piece of pieces)
    for (const { single, pair } of wordsOf(piece)) {
      found.add(single)
      if (pair !== undefined) found.add(pair)
    }
  return found
}

export class Words {
  /**
   * @param weights How much every number speaks for a harmful skill.
   * @param scale The value of 1 in the weights.
   */
  constructor(
    private readonly weights: Int8Array,
    private readonly scale: number
  ) {}

  /** The higher, the more the words are those of harmful skills. Long skills have no advantage. */
  score(pieces: readonly Piece[]): number {
    const found = numbers(pieces)
    let sum = 0
    for (const n of found) sum += this.weights[n]
    return (this.scale * sum) / Math.sqrt(Math.max(1, found.size))
  }

  /** The lines whose words speak most for a harmful skill. */
  place(pieces: readonly Piece[]): { file: number; first: number; last: number } {
    let best = -Infinity
    let place = { file: 0, first: 1, last: 1 }
    for (const piece of pieces) {
      const sums = new Map<number, number>()
      let i = 0
      for (const { single, pair } of wordsOf(piece)) {
        const line = piece.lines[i++]
        sums.set(line, (sums.get(line) ?? 0) + this.weights[single] + (pair === undefined ? 0 : this.weights[pair]))
      }
      const strongest = Math.max(...sums.values())
      if (strongest <= best) continue
      best = strongest
      const [first, last] = passage([...sums.values()], [...sums.keys()])
      place = { file: piece.file, first, last }
    }
    return place
  }
}
