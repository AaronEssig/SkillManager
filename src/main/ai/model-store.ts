// The AI model that the user chose. The app keeps a copy, so the original can
// be moved or trained again.

import fs from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'
import type { AiModel } from '@shared/types'
import { writeFileAtomic } from '../store'
import { ModelError, parseModel, tokenizerOf } from './model-file'

/** Far more than a small network needs. */
const MAX_BYTES = 1_000_000_000

export class AiModelStore {
  private current: Promise<AiModel | null | undefined> | undefined

  constructor(
    readonly file: string,
    /** Milliseconds before every further try to read a file that is locked, for example by a virus scanner. */
    private readonly pauses: readonly number[] = [200, 500, 1000]
  ) {}

  /** The model in use, null if there is none, or undefined if nobody knows because the file cannot be read now. */
  load(): Promise<AiModel | null | undefined> {
    return (this.current ??= this.read())
  }

  private async read(): Promise<AiModel | null | undefined> {
    for (const ms of [0, ...this.pauses]) {
      await pause(ms)
      try {
        return parseModel(await fs.readFile(this.file)).info
      } catch (err) {
        if (err instanceof ModelError || (err as NodeJS.ErrnoException).code === 'ENOENT') return null
      }
    }
    this.current = undefined
    return undefined
  }

  /** Copies a model. Throws a ModelError if the file is none. */
  async choose(source: string): Promise<AiModel> {
    if ((await fs.stat(source)).size > MAX_BYTES) throw new ModelError('not-a-model')
    const data = await fs.readFile(source)
    const model = parseModel(data)
    tokenizerOf(model)
    await writeFileAtomic(this.file, data)
    this.current = Promise.resolve(model.info)
    return model.info
  }

  async remove(): Promise<void> {
    await fs.rm(this.file, { force: true })
    this.current = Promise.resolve(null)
  }
}
