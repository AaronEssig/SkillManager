// Runs the own checks in a separate thread. Skills are untrusted input: a file
// made to keep a pattern busy forever must not freeze the app, so every skill
// has a time limit after which the thread is ended.

import type { Worker } from 'node:worker_threads'
import { CHECKS_VERSION } from '@shared/checks'
import type { CheckOutcome } from './checks'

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
  private worker: Worker | undefined
  private last: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly start: () => Worker,
    private readonly timeoutMs = TIMEOUT_MS
  ) {}

  /** Checks a skill once the ones before it are done. Never rejects. */
  run(skillDir: string, files: string[]): Promise<CheckOutcome> {
    const next = this.last.then(() => this.check({ skillDir, files })).catch((err: Error) => failed(err.message))
    this.last = next
    return next
  }

  async close(): Promise<void> {
    await this.worker?.terminate()
    this.worker = undefined
  }

  private thread(): Worker {
    if (this.worker) return this.worker
    const worker = this.start()
    // Without a listener, a crash between two skills would end the app.
    worker.on('error', () => undefined)
    worker.on('exit', () => {
      if (this.worker === worker) this.worker = undefined
    })
    return (this.worker = worker)
  }

  private check(request: CheckRequest): Promise<CheckOutcome> {
    const worker = this.thread()
    return new Promise((resolve) => {
      const finish = (outcome: CheckOutcome): void => {
        clearTimeout(timer)
        worker.off('message', finish)
        worker.off('error', onError)
        worker.off('exit', onExit)
        resolve(outcome)
      }
      /** Ends a thread that hangs or crashed. The next skill gets a new one. */
      const giveUp = (error: string): void => {
        this.worker = undefined
        finish(failed(error))
        void worker.terminate()
      }
      const onError = (err: Error): void => giveUp(err.message)
      const onExit = (code: number): void => giveUp(`exit ${code}`)
      const timer = setTimeout(() => giveUp('timeout'), this.timeoutMs)
      worker.on('message', finish)
      worker.on('error', onError)
      worker.on('exit', onExit)
      worker.postMessage(request)
    })
  }
}
