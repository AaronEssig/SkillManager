// Reads the file that the training tool in ai/ makes:
//
//   8 bytes    SKILLAI2
//   4 bytes    size of the header, little endian
//   header     JSON: how to cut the skills, thresholds, measured results, sizes and checksums of the parts
//   tokenizer  JSON, compressed with gzip
//   words      how much every word speaks for a harmful skill, a signed byte each, compressed with gzip
//   network    ONNX
//
// Everything in it is checked before it is used, and none of it is run as code.

import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import type { AiModelError } from '@shared/api'
import type { Layout } from '@shared/ai/pieces'
import { BITS, Words } from '@shared/ai/words'
import type { AiModel } from '@shared/types'

const MAGIC = 'SKILLAI'
const VERSION = '2'
/** A real header has less than two thousand bytes. */
const MAX_HEADER = 1_000_000
/** A real tokenizer has about two million bytes, but a small file can unpack to far more than there is memory. */
const MAX_TOKENIZER = 20_000_000

export class ModelError extends Error {
  constructor(readonly code: AiModelError) {
    super(code)
  }
}

export interface ModelFile {
  info: Omit<AiModel, 'own'>
  layout: Layout
  /** Pieces of a skill that are looked at. */
  limit: number
  /** The strength of a piece is the mean of this many tokens. */
  strongest: number
  /** Skills with this score or more are reported. */
  threshold: number
  words: Words
  /** The same for the score of the words. */
  wordsThreshold: number
  /** Still compressed, see `tokenizerOf`. */
  tokenizer: Uint8Array
  network: Uint8Array
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new ModelError('damaged')
  return v as Obj
}
const text = (v: unknown, pattern: RegExp): string => {
  if (typeof v !== 'string' || !pattern.test(v)) throw new ModelError('damaged')
  return v
}
const whole = (v: unknown, min: number, max: number): number => {
  if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) throw new ModelError('damaged')
  return v as number
}
const number = (v: unknown): number => {
  if (typeof v !== 'number') throw new ModelError('damaged')
  return v
}
const count = (v: unknown): [number, number] => {
  if (!Array.isArray(v) || v.length !== 2) throw new ModelError('damaged')
  const skills = whole(v[0], 0, 1e9)
  return [skills, whole(v[1], 0, skills)]
}

/** Tells every error that comes up while a file is taken apart as a ModelError. */
function orDamaged<T>(read: () => T): T {
  try {
    return read()
  } catch (err) {
    throw err instanceof ModelError ? err : new ModelError('damaged')
  }
}

export function parseModel(data: Buffer): ModelFile {
  if (data.toString('latin1', 0, 7) !== MAGIC) throw new ModelError('not-a-model')
  if (data.toString('latin1', 7, 8) !== VERSION) throw new ModelError('other-version')
  return orDamaged(() => {
    const begin = 12 + whole(data.readUInt32LE(8), 0, MAX_HEADER)
    const header = obj(JSON.parse(data.toString('utf8', 12, begin)))
    const layout = obj(header.layout)
    const results = obj(header.results)
    const parts = obj(header.parts)
    const words = obj(header.words)
    let at = begin
    const part = (name: string): Buffer => {
      const { size, sha256 } = obj(parts[name])
      const bytes = data.subarray(at, (at += whole(size, 0, data.length)))
      if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new ModelError('damaged')
      return bytes
    }
    const tokenizer = part('tokenizer')
    const weights = gunzipSync(part('words'), { maxOutputLength: 1 << BITS })
    const network = part('network')
    if (at !== data.length || weights.length !== 1 << BITS) throw new ModelError('damaged')
    const length = whole(layout.length, 32, 8192)
    const head = whole(layout.head, 1, length / 2)
    return {
      info: {
        id: text(header.id, /^[0-9a-f]{16}$/),
        created: text(header.created, /^\d{4}-\d\d-\d\d$/),
        results: { harmless: count(results.harmless), missed: count(results.missed) }
      },
      layout: { length, head, path: whole(layout.path, 1, head - 1), overlap: whole(layout.overlap, 0, (length - head - 3) / 4) },
      limit: whole(header.limit, 1, 10_000),
      strongest: whole(header.strongest, 1, length),
      threshold: number(header.threshold),
      words: new Words(new Int8Array(weights.buffer, weights.byteOffset, weights.length), number(words.scale)),
      wordsThreshold: number(words.threshold),
      tokenizer,
      network
    }
  })
}

/** Unpacks the tokenizer. Only needed to compute with the model. */
export function tokenizerOf({ tokenizer }: ModelFile): object {
  return orDamaged(() => obj(JSON.parse(gunzipSync(tokenizer, { maxOutputLength: MAX_TOKENIZER }).toString('utf8'))))
}
