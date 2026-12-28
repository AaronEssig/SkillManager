// The AI model in use: the one that the user chose, or else the one that comes
// with the app. Of a chosen model, the app keeps a copy, so the original can be
// moved or trained again.

import fs from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'
import type { AiModel } from '@shared/types'
import { writeFileAtomic } from '../store'
import { ModelError, parseModel, tokenizerOf } from './model-file'

/** Far more than a small network needs. */
const MAX_BYTES = 1_000_000_000

export interface ModelInUse {
  file: string
  info: AiModel
}

export class AiModelStore {
  private current: Promise<ModelInUse | null | undefined> | undefined

  constructor(
    /** Where the copy of a chosen model is kept. */
    private readonly copy: string,
    /** The model that comes with the app. */
    private readonly included: string,
    /** Milliseconds before every further try to read a file that is locked, for example by a virus scanner. */
    private readonly pauses: readonly number[] = [200, 500, 1000]
  ) {}

  /** The model in use, null if there is none, or undefined if nobody knows because the file cannot be read now. */
  load(): Promise<ModelInUse | null | undefined> {
    return (this.current ??= this.find())
  }

  private async find(): Promise<ModelInUse | null | undefined> {
    const chosen = await this.read(this.copy, true)
    const model = chosen === null ? await this.read(this.included, false) : chosen
    if (model === undefined) this.current = undefined
    return model
  }

  private async read(file: string, own: boolean): Promise<ModelInUse | null | undefined> {
    for (const ms of [0, ...this.pauses]) {
      await pause(ms)
      try {
        return { file, info: { ...parseModel(await fs.readFile(file)).info, own } }
      } catch (err) {
        if (err instanceof ModelError || (err as NodeJS.ErrnoException).code === 'ENOENT') return null
      }
    }
    return undefined
  }

  /** Copies a model and uses it from now on. Throws a ModelError if the file is none. */
  async choose(source: string): Promise<void> {
    if ((await fs.stat(source)).size > MAX_BYTES) throw new ModelError('not-a-model')
    const data = await fs.readFile(source)
    const model = parseModel(data)
    tokenizerOf(model)
    await writeFileAtomic(this.copy, data)
    this.current = Promise.resolve({ file: this.copy, info: { ...model.info, own: true } })
  }

  /** Goes back to the model that comes with the app. */
  async remove(): Promise<void> {
    await fs.rm(this.copy, { force: true })
    this.current = undefined
  }
}
