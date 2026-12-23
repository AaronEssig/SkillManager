import { Worker } from 'node:worker_threads'
import { afterEach, describe, expect, it } from 'vitest'
import { ThreadRunner } from '../src/main/thread'

const runners: ThreadRunner<string, string>[] = []
/** A runner whose threads answer with `answer`, a piece of JavaScript that gets the request as `m`. */
function runner(answer: string, options: { timeoutMs?: number; idleMs?: number } = {}): { runner: ThreadRunner<string, string>; threads: Worker[] } {
  const threads: Worker[] = []
  const r = new ThreadRunner<string, string>(() => {
    const w = new Worker(
      `const { parentPort } = require('node:worker_threads')
const done = (a) => parentPort.postMessage(a)
parentPort.on('message', (m) => { ${answer} })`,
      { eval: true }
    )
    threads.push(w)
    return w
  }, { timeoutMs: 3000, ...options })
  runners.push(r)
  return { runner: r, threads }
}
afterEach(async () => {
  await Promise.all(runners.splice(0).map((r) => r.close()))
})
const ended = (w: Worker): Promise<unknown> => new Promise((resolve) => w.once('exit', resolve))

describe('ThreadRunner', { timeout: 8000 }, () => {
  it('answers one request after the other', async () => {
    const { runner: r, threads } = runner(`setTimeout(() => done(m + m), m === 'a' ? 60 : 0)`)
    expect(await Promise.all([r.run('a'), r.run('b')])).toEqual(['aa', 'bb'])
    expect(threads).toHaveLength(1)
  })

  it('rejects a request that fails and goes on with the next one', async () => {
    const { runner: r } = runner(`if (m === 'bad') throw new Error('broken'); if (m === 'slow') while (true) {}; done(m)`, { timeoutMs: 1000 })
    const [bad, slow, ok] = await Promise.allSettled([r.run('bad'), r.run('slow'), r.run('ok')])
    expect(bad).toMatchObject({ status: 'rejected', reason: { message: 'broken' } })
    expect(slow).toMatchObject({ status: 'rejected', reason: { message: 'timeout' } })
    expect(ok).toEqual({ status: 'fulfilled', value: 'ok' })
  })

  it('ends the thread when there was nothing to do for a while, and starts another one later', async () => {
    const { runner: r, threads } = runner('done(m)', { idleMs: 80 })
    await r.run('a')
    await r.run('b')
    expect(threads).toHaveLength(1)
    await ended(threads[0])
    expect(await r.run('c')).toBe('c')
    expect(threads).toHaveLength(2)
  })

  it('does not end a thread that still works', async () => {
    const { runner: r, threads } = runner(`setTimeout(() => done(m), 300)`, { idleMs: 50 })
    expect(await Promise.all([r.run('a'), r.run('b')])).toEqual(['a', 'b'])
    expect(threads).toHaveLength(1)
  })

  it('drops a request that is cancelled, whether it waits or runs', async () => {
    const { runner: r, threads } = runner(`if (m === 'dropped') throw new Error('was asked'); if (m !== 'busy') done(m)`)
    const [first, second] = [new AbortController(), new AbortController()]
    const running = r.run('busy', first.signal)
    const waiting = r.run('dropped', second.signal)
    const next = r.run('next', new AbortController().signal)
    second.abort()
    await expect(waiting).rejects.toThrow('cancelled')
    first.abort()
    await expect(running).rejects.toThrow('cancelled')
    expect(await next).toBe('next')
    expect(threads).toHaveLength(2)
    await expect(r.run('dropped', second.signal)).rejects.toThrow('cancelled')
  })

  it('can go on after it was closed', async () => {
    const { runner: r, threads } = runner(`if (m !== 'wait') done(m)`)
    const waiting = r.run('wait')
    await new Promise((resolve) => setTimeout(resolve, 50))
    const [, closed] = await Promise.all([expect(waiting).rejects.toThrow('closed'), r.close()])
    expect(closed).toBeUndefined()
    expect(await r.run('next')).toBe('next')
    expect(threads).toHaveLength(2)
  })
})
