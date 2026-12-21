import type { JobState, QueueSnapshot, ScanJob } from '@shared/types'

export type JobRunner = (skillId: string, signal: AbortSignal) => Promise<'done' | 'failed' | 'cancelled'>

interface InternalJob extends ScanJob {
  controller?: AbortController
}

/** Runs scan jobs with limited concurrency and reports every change. */
export class ScanQueue {
  private jobs: InternalJob[] = []
  private running = 0

  constructor(
    private readonly runJob: JobRunner,
    private readonly getConcurrency: () => number,
    private readonly onChange: (snapshot: QueueSnapshot) => void
  ) {}

  enqueue(skillIds: string[]): void {
    if (!this.isBusy()) this.jobs = []
    for (const id of skillIds) {
      const existing = this.jobs.find((j) => j.skillId === id)
      if (existing && (existing.state === 'queued' || existing.state === 'running')) continue
      if (existing) {
        existing.state = 'queued'
        existing.startedAt = undefined
        existing.finishedAt = undefined
      } else {
        this.jobs.push({ skillId: id, state: 'queued' })
      }
    }
    this.emit()
    this.pump()
  }

  /** Cancels the given jobs, or all unfinished jobs. */
  cancel(skillIds?: string[]): void {
    const ids = skillIds ? new Set(skillIds) : undefined
    for (const job of this.jobs) {
      if (ids && !ids.has(job.skillId)) continue
      if (job.state === 'queued') {
        job.state = 'cancelled'
        job.finishedAt = Date.now()
      } else if (job.state === 'running') {
        job.controller?.abort()
      }
    }
    this.emit()
  }

  isBusy(): boolean {
    return this.jobs.some((j) => j.state === 'queued' || j.state === 'running')
  }

  snapshot(): QueueSnapshot {
    const count = (s: JobState): number => this.jobs.filter((j) => j.state === s).length
    return {
      jobs: this.jobs.map(({ skillId, state, startedAt, finishedAt }) => ({ skillId, state, startedAt, finishedAt })),
      running: count('running'),
      queued: count('queued'),
      done: count('done'),
      failed: count('failed'),
      cancelled: count('cancelled'),
      total: this.jobs.length
    }
  }

  private emit(): void {
    this.onChange(this.snapshot())
  }

  private pump(): void {
    const limit = Math.max(1, Math.min(16, Math.floor(this.getConcurrency()) || 1))
    while (this.running < limit) {
      const job = this.jobs.find((j) => j.state === 'queued')
      if (!job) return
      this.start(job)
    }
  }

  private start(job: InternalJob): void {
    job.state = 'running'
    job.startedAt = Date.now()
    job.controller = new AbortController()
    this.running++
    this.emit()
    const signal = job.controller.signal
    this.runJob(job.skillId, signal)
      .catch(() => 'failed' as const)
      .then((outcome) => {
        this.running--
        job.state = signal.aborted ? 'cancelled' : outcome
        job.finishedAt = Date.now()
        job.controller = undefined
        this.emit()
        this.pump()
      })
  }
}
