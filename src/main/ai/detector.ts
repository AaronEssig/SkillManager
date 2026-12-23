// Computes with the AI model. The training tool does the same in
// ai/src/skillmanager_ai/model.py. Runs in a thread of its own, see ai.worker.ts.

import { Tokenizer } from '@huggingface/tokenizers'
import * as ort from 'onnxruntime-web'
import { Cutter, passage, type Piece } from '@shared/ai/pieces'
import type { AiCheck } from '@shared/types'
import { parseModel, tokenizerOf, type ModelFile } from './model-file'
import type { Texts } from './texts'

/** Pieces that are computed at the same time. */
const AT_ONCE = 4
const MAX_SNIPPET = 240
/** The score of a skill without any text. */
const NOTHING = -30

export class Detector {
  private readonly cutter: Cutter

  private constructor(
    private readonly model: ModelFile,
    private readonly session: ort.InferenceSession
  ) {
    this.cutter = new Cutter(new Tokenizer(tokenizerOf(model), {}), model.layout)
  }

  static async load(data: Buffer): Promise<Detector> {
    const model = parseModel(data)
    return new Detector(model, await ort.InferenceSession.create(model.network, { executionProviders: ['wasm'] }))
  }

  /** Looks at the text files of a skill. */
  async check({ files, partial: unread }: Texts): Promise<AiCheck> {
    const { pieces, partial: tooLong } = this.cutter.cut(files, this.model.limit)
    let best = -Infinity
    let where: { piece: Piece; tokens: number[] } | undefined
    for (let a = 0; a < pieces.length; a += AT_ONCE) {
      const part = pieces.slice(a, a + AT_ONCE)
      ;(await this.tokens(part)).forEach((tokens, i) => {
        const strongest = [...tokens].sort((x, y) => y - x).slice(0, this.model.strongest)
        const score = strongest.reduce((sum, x) => sum + x, 0) / strongest.length
        if (score > best) {
          best = score
          where = { piece: part[i], tokens: tokens.slice(part[i].start, -1) }
        }
      })
    }
    const partial = unread || tooLong
    const result: AiCheck = { model: this.model.info.id, score: Math.max(best, NOTHING), reported: false, ...(partial && { partial }) }
    if (!where) return result
    let place: { file: number; first: number; last: number }
    const whole = best < this.model.threshold
    if (whole) {
      if (this.model.words.score(pieces) < this.model.wordsThreshold) return result
      place = this.model.words.place(pieces)
    } else {
      const [first, last] = passage(where.tokens, where.piece.lines)
      place = { file: where.piece.file, first, last }
    }
    const { first, last } = place
    const [file, text] = files[place.file]
    const snippet = text.split('\n').slice(first - 1, last).join('\n').trim().slice(0, MAX_SNIPPET)
    return { ...result, reported: true, ...(whole && { whole }), file, first, last, snippet }
  }

  /** The strength of every token. */
  private async tokens(pieces: readonly Piece[]): Promise<number[][]> {
    const longest = Math.max(...pieces.map((p) => p.ids.length))
    const ids = new BigInt64Array(pieces.length * longest)
    const mask = new BigInt64Array(ids.length)
    pieces.forEach((piece, row) =>
      piece.ids.forEach((id, i) => {
        ids[row * longest + i] = BigInt(id)
        mask[row * longest + i] = 1n
      })
    )
    const shape = [pieces.length, longest]
    const feeds = { input_ids: new ort.Tensor('int64', ids, shape), attention_mask: new ort.Tensor('int64', mask, shape) }
    const { logits } = await this.session.run(feeds)
    const found = logits.data as Float32Array
    return pieces.map((piece, row) => Array.from(found.subarray(row * longest, row * longest + piece.ids.length)))
  }
}
