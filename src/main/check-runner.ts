// Runs the own checks in a separate thread, see thread.ts.

import type { Worker } from 'node:worker_threads'
import { CHECKS_VERSION } from '@shared/checks'
import type { CheckOutcome } from './checks'
import { ThreadRunner } from './thread'

export interface CheckRequest {
  skillDir: string
  files: string[]
}

const TIMEOUT_MS = 30_000

const failed = (error: string): CheckOutcome => ({
  checks: { version: CHECKS_VERSION, files: 0, hits: [], error },
  read: [],
  unread: []
})

export class CheckRunner {
  private readonly thread: ThreadRunner<CheckRequest, CheckOutcome>

  constructor(start: () => Worker, timeoutMs = TIMEOUT_MS) {
    this.thread = new ThreadRunner(start, { timeoutMs })
  }

  /** Checks a skill once the ones before it are done. Never rejects. */
  run(skillDir: string, files: string[]): Promise<CheckOutcome> {
    return this.thread.run({ skillDir, files }).catch((err: Error) => failed(err.message))
  }

  close(): Promise<void> {
    return this.thread.close()
  }
}
