// What the service asks the thread with the AI model.

import type { AiCheck } from '@shared/types'

export interface AiRequest {
  /** Path of the model file. */
  model: string
  skillDir: string
  /** Files of the skill, relative to its folder. */
  files: string[]
}

export interface Ai {
  /**
   * Rejects if there is no answer: with "cancelled" if `signal` says so, with
   * "closed" if the model was put away in the meantime.
   */
  run(request: AiRequest, signal?: AbortSignal): Promise<AiCheck>
  /** Forgets the model. The next request reads it again. */
  close(): Promise<void>
}
