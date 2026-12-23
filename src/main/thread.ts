// Runs work in a separate thread. Skills are untrusted input: a file made to
// keep a pattern busy forever must not freeze the app, so every request has a
// time limit after which the thread is ended.

import type { Worker } from 'node:worker_threads'

export interface ThreadOptions {
  /** A request that takes longer fails with "timeout". */
  timeoutMs: number
  /** After this time without a request the thread ends, which frees its memory. */
  idleMs?: number
}

const cancelled = (): Error => new Error('cancelled')

export class ThreadRunner<Request, Answer> {
  private worker: Worker | undefined
  private last: Promise<unknown> = Promise.resolve()
  private waiting = 0
  private idle: NodeJS.Timeout | undefined
  /** Ends the request that is running. */
  private stop: ((err: Error) => void) | undefined

  constructor(
    private readonly start: () => Worker,
    private readonly options: ThreadOptions
  ) {}

  /** Sends a request once the ones before it are done. It fails with "cancelled" as soon as `signal` says so. */
  run(request: Request, signal?: AbortSignal): Promise<Answer> {
    if (signal?.aborted) return Promise.reject(cancelled())
    clearTimeout(this.idle)
    this.waiting++
    const next = this.last.then(() => this.ask(request, signal))
    this.last = next.catch(() => undefined).then(() => this.rest())
    return Promise.race([next, new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(cancelled())))])
  }

  /** Ends the thread. A request that is still running fails with "closed". */
  async close(): Promise<void> {
    clearTimeout(this.idle)
    const worker = this.worker
    this.stop?.(new Error('closed'))
    this.worker = undefined
    await worker?.terminate()
  }

  private rest(): void {
    if (--this.waiting || this.options.idleMs === undefined) return
    this.idle = setTimeout(() => void this.close(), this.options.idleMs)
    this.idle.unref()
  }

  private thread(): Worker {
    if (this.worker) return this.worker
    const worker = this.start()
    // Without a listener, a crash between two requests would end the app.
    worker.on('error', () => undefined)
    worker.on('exit', () => {
      if (this.worker === worker) this.worker = undefined
    })
    return (this.worker = worker)
  }

  private ask(request: Request, signal?: AbortSignal): Promise<Answer> {
    if (signal?.aborted) throw cancelled()
    const worker = this.thread()
    return new Promise((resolve, reject) => {
      const finish = (): void => {
        this.stop = undefined
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        worker.off('message', onMessage)
        worker.off('error', onError)
        worker.off('exit', onExit)
      }
      /** Ends a thread that hangs or crashed. The next request gets a new one. */
      const giveUp = (err: Error): void => {
        if (this.worker === worker) this.worker = undefined
        finish()
        reject(err)
        void worker.terminate()
      }
      const onMessage = (answer: Answer): void => {
        finish()
        resolve(answer)
      }
      const onError = (err: Error): void => giveUp(err)
      const onExit = (code: number): void => giveUp(new Error(`exit ${code}`))
      const onAbort = (): void => giveUp(cancelled())
      const timer = setTimeout(() => giveUp(new Error('timeout')), this.options.timeoutMs)
      worker.on('message', onMessage)
      worker.on('error', onError)
      worker.on('exit', onExit)
      signal?.addEventListener('abort', onAbort)
      this.stop = giveUp
      worker.postMessage(request)
    })
  }
}
