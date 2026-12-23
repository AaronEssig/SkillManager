import fs from 'node:fs/promises'
import path from 'node:path'
import { normalizeSettings } from '@shared/settings'
import type { FileReview, ScanResult, Settings } from '@shared/types'

/** Writes a file atomically (temp file + rename) with private permissions. */
export async function writeFileAtomic(file: string, data: string | Uint8Array): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, data, { encoding: 'utf8', mode: 0o600 })
  try {
    await fs.rename(tmp, file)
  } catch (err) {
    await fs.rm(tmp, { force: true })
    throw err
  }
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    return undefined
  }
}

export class SettingsStore {
  private settings: Settings | undefined
  constructor(private readonly file: string) {}

  async load(): Promise<Settings> {
    this.settings ??= normalizeSettings(await readJson(this.file))
    return this.settings
  }

  async save(settings: Settings): Promise<Settings> {
    this.settings = normalizeSettings(settings)
    await writeFileAtomic(this.file, JSON.stringify(this.settings, null, 2))
    return this.settings
  }
}

const SAFE_ID = /^[a-f0-9]{16}$/

/** Scan results (results.json) plus the raw SkillSpector reports (reports/<id>.json). */
export class ResultsStore {
  private results: Record<string, ScanResult> = {}
  private loaded = false
  private saveTimer: NodeJS.Timeout | undefined
  private saving: Promise<void> = Promise.resolve()

  constructor(private readonly dir: string) {}

  private get file(): string {
    return path.join(this.dir, 'results.json')
  }

  private reportFile(skillId: string): string {
    if (!SAFE_ID.test(skillId)) throw new Error('Invalid skill id')
    return path.join(this.dir, 'reports', `${skillId}.json`)
  }

  async load(): Promise<Record<string, ScanResult>> {
    if (!this.loaded) {
      const raw = await readJson(this.file)
      const results =
        raw && typeof raw === 'object' && 'results' in raw ? (raw as { results: unknown }).results : undefined
      if (results && typeof results === 'object' && !Array.isArray(results)) {
        for (const [id, r] of Object.entries(results as Record<string, ScanResult>)) {
          if (SAFE_ID.test(id) && r && typeof r === 'object' && Array.isArray(r.findings)) this.results[id] = r
        }
      }
      this.loaded = true
    }
    return this.results
  }

  async put(result: ScanResult, raw?: unknown): Promise<void> {
    await this.load()
    // first the report: whoever sees the result can read it
    if (raw !== undefined) {
      await writeFileAtomic(this.reportFile(result.skillId), JSON.stringify(raw))
    }
    this.results[result.skillId] = result
    this.scheduleSave()
  }

  async getRaw(skillId: string): Promise<unknown> {
    try {
      return (await readJson(this.reportFile(skillId))) ?? null
    } catch {
      return null
    }
  }

  async clear(skillIds?: string[]): Promise<void> {
    await this.load()
    const ids = skillIds ?? Object.keys(this.results)
    for (const id of ids) {
      delete this.results[id]
      try {
        await fs.rm(this.reportFile(id), { force: true })
      } catch {
        // invalid id
      }
    }
    this.scheduleSave(0)
  }

  /** Writes pending changes now. */
  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = undefined
      this.saving = this.saving.then(() => this.writeNow())
    }
    await this.saving
  }

  private scheduleSave(delay = 400): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined
      this.saving = this.saving.then(() => this.writeNow())
    }, delay)
  }

  private async writeNow(): Promise<void> {
    try {
      await writeFileAtomic(this.file, JSON.stringify({ version: 1, results: this.results }))
    } catch {
      // disk full or similar: keep results in memory
    }
  }
}

const SHA256 = /^[a-f0-9]{64}$/

/**
 * Files the user marked as reviewed (reviews.json), keyed by the SHA-256 of
 * their content. A changed file has another hash, so its mark no longer applies.
 */
export class ReviewsStore {
  private reviews: Record<string, FileReview> | undefined

  constructor(private readonly file: string) {}

  async load(): Promise<Record<string, FileReview>> {
    if (!this.reviews) {
      const raw = await readJson(this.file)
      const files = raw && typeof raw === 'object' && 'files' in raw ? (raw as { files: unknown }).files : undefined
      const out: Record<string, FileReview> = {}
      if (files && typeof files === 'object' && !Array.isArray(files)) {
        for (const [hash, r] of Object.entries(files as Record<string, Partial<FileReview>>)) {
          if (!SHA256.test(hash) || !r || typeof r !== 'object') continue
          out[hash] = {
            file: typeof r.file === 'string' ? r.file.slice(0, 1024) : '',
            skillName: typeof r.skillName === 'string' ? r.skillName.slice(0, 256) : '',
            reviewedAt: typeof r.reviewedAt === 'string' ? r.reviewedAt.slice(0, 64) : ''
          }
        }
      }
      this.reviews = out
    }
    return this.reviews
  }

  async set(hash: string, review: FileReview | null): Promise<Record<string, FileReview>> {
    if (!SHA256.test(hash)) throw new Error('Invalid file hash')
    const reviews = await this.load()
    if (review) reviews[hash] = review
    else delete reviews[hash]
    await writeFileAtomic(this.file, JSON.stringify({ version: 1, files: reviews }, null, 1))
    return reviews
  }
}
