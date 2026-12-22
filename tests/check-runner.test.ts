import { Worker } from 'node:worker_threads'
import { afterEach, describe, expect, it } from 'vitest'
import { CheckRunner } from '../src/main/check-runner'
import { CHECKS_VERSION } from '../src/shared/checks'

/** A thread that answers each request with `answer`, a piece of JavaScript that gets the request as `m`. */
const thread = (answer: string): Worker =>
  new Worker(
    `const { parentPort } = require('node:worker_threads')
const done = (m) => parentPort.postMessage({ checks: { version: 1, files: m.files.length, hits: [] }, read: m.files, unread: [] })
parentPort.on('message', (m) => { ${answer} })`,
    { eval: true }
  )

/** Long enough to start a thread on a slow computer. */
const SHORT_MS = 1000

const runners: CheckRunner[] = []
function runner(answer: string, timeoutMs?: number): { runner: CheckRunner; threads: Worker[] } {
  const threads: Worker[] = []
  const r = new CheckRunner(() => {
    const w = thread(answer)
    threads.push(w)
    return w
  }, timeoutMs)
  runners.push(r)
  return { runner: r, threads }
}
afterEach(async () => {
  await Promise.all(runners.splice(0).map((r) => r.close()))
})

const failed = (error: string): unknown => ({ checks: { version: CHECKS_VERSION, files: 0, hits: [], error }, read: [], unread: [] })

describe('CheckRunner', { timeout: 5000 }, () => {
  it('checks one skill after the other in the same thread', async () => {
    // the second answer would overtake the first one if both ran at once
    const { runner: r, threads } = runner(`setTimeout(() => done(m), m.files.length === 1 ? 60 : 0)`)
    const [a, b] = await Promise.all([r.run('/a', ['one']), r.run('/b', ['two', 'three'])])
    expect(a.read).toEqual(['one'])
    expect(b.read).toEqual(['two', 'three'])
    expect(threads).toHaveLength(1)
  })

  it('stops a check that takes too long and goes on with the next skill', async () => {
    const { runner: r, threads } = runner(`if (m.skillDir === '/slow') while (true) {}; done(m)`, SHORT_MS)
    const [slow, next] = await Promise.all([r.run('/slow', ['a']), r.run('/next', ['b'])])
    expect(slow).toEqual(failed('timeout'))
    expect(next.read).toEqual(['b'])
    expect(threads).toHaveLength(2)
  })

  it('stops a pattern that never ends', async () => {
    const { runner: r } = runner(`/^(a+)+$/.test('a'.repeat(60) + '!'); done(m)`, SHORT_MS)
    expect(await r.run('/a', [])).toEqual(failed('timeout'))
  })

  it('reports a crash of the thread and starts a new one', async () => {
    const { runner: r, threads } = runner(`if (m.skillDir === '/bad') throw new Error('broken'); if (m.skillDir === '/gone') process.exit(3); done(m)`)
    expect(await r.run('/bad', [])).toEqual(failed('broken'))
    expect(await r.run('/gone', [])).toMatchObject({ checks: { error: expect.stringContaining('3') } })
    expect((await r.run('/ok', ['x'])).read).toEqual(['x'])
    expect(threads).toHaveLength(3)
  })

  it('reports a thread that cannot be started and tries again for the next skill', async () => {
    let starts = 0
    const r = new CheckRunner(() => {
      if (++starts === 1) throw new Error('no memory')
      return thread('done(m)')
    })
    runners.push(r)
    const [a, b] = await Promise.all([r.run('/a', ['x']), r.run('/b', ['y'])])
    expect(a).toEqual(failed('no memory'))
    expect(b.read).toEqual(['y'])
  })

  it('survives a thread that crashes after its answer', async () => {
    const { runner: r, threads } = runner(`done(m); if (m.skillDir === '/late') setTimeout(() => { throw new Error('late') }, 1)`)
    expect((await r.run('/late', ['a'])).read).toEqual(['a'])
    await new Promise((resolve) => threads[0].once('exit', resolve))
    expect((await r.run('/ok', ['b'])).read).toEqual(['b'])
    expect(threads).toHaveLength(2)
  })

  it('ends its thread when it is closed', async () => {
    const { runner: r, threads } = runner('done(m)')
    await r.run('/a', [])
    const ended = new Promise((resolve) => threads[0].once('exit', resolve))
    await r.close()
    await ended
  })
})
