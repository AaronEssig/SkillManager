import fs from 'node:fs/promises'
import path from 'node:path'
import type { FileContent, ReviewError, SecretStatus } from '@shared/api'
import { COVERAGE_BASELINE_YAML, reportGaps } from '@shared/coverage'
import { applySettingsPatch, type SettingsPatch } from '@shared/settings'
import type {
  DiscoveryResult,
  FileReview,
  QueueSnapshot,
  ScanEvent,
  ScanResult,
  Settings,
  Skill,
  SkillspectorStatus
} from '@shared/types'
import { assessGaps, hashFile, resolveInside } from './coverage'
import { discoverSkills } from './discovery'
import { buildLocations } from './discovery/locations'
import { SecretStore, type Cipher } from './secrets'
import { buildScanEnv } from './skillspector/env'
import { locateSkillspector, loginShellPath } from './skillspector/locate'
import { ScanQueue } from './skillspector/queue'
import { baselineUnsupported, scanSkill } from './skillspector/scan'
import { ResultsStore, ReviewsStore, SettingsStore, writeFileAtomic } from './store'

export interface ServiceDeps {
  userDataDir: string
  home: string
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  cipher: Cipher
  emit: (event: ScanEvent) => void
}

export const MAX_PREVIEW_BYTES = 512 * 1024

/** Everything the app does, without Electron UI dependencies. */
export class SkillManagerService {
  readonly settingsStore: SettingsStore
  readonly results: ResultsStore
  readonly secrets: SecretStore
  readonly reviews: ReviewsStore
  private skills = new Map<string, Skill>()
  private lastDiscovery: DiscoveryResult | undefined
  private skillspector: SkillspectorStatus | null = null
  private locating: Promise<SkillspectorStatus> | undefined
  private readonly queue: ScanQueue

  constructor(private readonly deps: ServiceDeps) {
    this.settingsStore = new SettingsStore(path.join(deps.userDataDir, 'settings.json'))
    this.results = new ResultsStore(deps.userDataDir)
    this.secrets = new SecretStore(path.join(deps.userDataDir, 'secrets.json'), deps.cipher)
    this.reviews = new ReviewsStore(path.join(deps.userDataDir, 'reviews.json'))
    this.queue = new ScanQueue(
      (id, signal) => this.runScanJob(id, signal),
      () => this.concurrency,
      (snapshot) => deps.emit({ type: 'queue', snapshot })
    )
  }

  private concurrency = 2

  async getSettings(): Promise<Settings> {
    const s = await this.settingsStore.load()
    this.concurrency = s.skillspector.concurrency
    return s
  }

  async updateSettings(patch: SettingsPatch): Promise<Settings> {
    const current = await this.getSettings()
    const next = await this.settingsStore.save(applySettingsPatch(current, patch))
    this.concurrency = next.skillspector.concurrency
    if (patch.skillspector?.executablePath !== undefined) this.skillspector = null
    return next
  }

  async discover(): Promise<DiscoveryResult> {
    const settings = await this.getSettings()
    const locations = buildLocations(settings, this.deps.home)
    const result = await discoverSkills(locations)
    this.skills = new Map(result.skills.map((s) => [s.id, s]))
    this.lastDiscovery = result
    return result
  }

  getSkill(id: string): Skill {
    const s = this.skills.get(id)
    if (!s) throw new Error('Unknown skill')
    return s
  }

  get discovered(): DiscoveryResult | undefined {
    return this.lastDiscovery
  }

  // --- SkillSpector -------------------------------------------------------

  getSkillspectorStatus(): SkillspectorStatus | null {
    return this.skillspector
  }

  async extraPathDirs(): Promise<string[]> {
    return loginShellPath(this.deps.platform, this.deps.env)
  }

  checkSkillspector(): Promise<SkillspectorStatus> {
    this.locating ??= (async () => {
      const settings = await this.getSettings()
      const status = await locateSkillspector({
        configuredPath: settings.skillspector.executablePath,
        platform: this.deps.platform,
        home: this.deps.home,
        env: this.deps.env,
        extraPathDirs: await this.extraPathDirs()
      })
      this.skillspector = status
      return status
    })().finally(() => {
      this.locating = undefined
    })
    return this.locating
  }

  async startScans(skillIds: string[]): Promise<{ started: number; error?: string }> {
    const ids = skillIds.filter((id) => this.skills.has(id))
    if (!ids.length) return { started: 0, error: 'No skills selected' }
    const status = this.skillspector?.found ? this.skillspector : await this.checkSkillspector()
    if (!status.found) return { started: 0, error: 'SkillSpector was not found' }
    this.queue.enqueue(ids)
    return { started: ids.length }
  }

  cancelScans(skillIds?: string[]): void {
    this.queue.cancel(skillIds)
  }

  getQueue(): QueueSnapshot {
    return this.queue.snapshot()
  }

  private baselineWritten: Promise<string> | undefined

  /** Writes the baseline that keeps AE1 out of the score, once per run. */
  private baselineFile(): Promise<string> {
    this.baselineWritten ??= (async () => {
      const file = path.join(this.deps.userDataDir, 'skillspector', 'coverage-baseline.yaml')
      await writeFileAtomic(file, COVERAGE_BASELINE_YAML)
      return file
    })().catch((err: unknown) => {
      this.baselineWritten = undefined
      throw err
    })
    return this.baselineWritten
  }

  private async runScanJob(skillId: string, signal: AbortSignal): Promise<'done' | 'failed' | 'cancelled'> {
    const skill = this.skills.get(skillId)
    const exe = this.skillspector?.path
    if (!skill || !exe) return 'failed'
    const settings = await this.getSettings()
    const secrets = settings.skillspector.mode === 'llm' ? await this.secrets.all() : {}
    const env = buildScanEnv(this.deps.env, settings.skillspector, secrets, await this.extraPathDirs())
    const request = {
      exe,
      skillId,
      target: skill.realPath,
      fingerprint: skill.fingerprint,
      mode: settings.skillspector.mode,
      env,
      timeoutMs: settings.skillspector.timeoutMinutes * 60_000,
      signal,
      baseline: settings.skillspector.coverageGapsAsRisk ? undefined : await this.baselineFile()
    }
    let out = await scanSkill(request)
    // SkillSpector versions without baselines: scan again the old way.
    if (request.baseline && baselineUnsupported(out)) out = await scanSkill({ ...request, baseline: undefined })
    if (out.cancelled) return 'cancelled'
    if (out.result.status === 'ok') {
      out.result.gaps = await assessGaps(skill.realPath, reportGaps(out.raw), skill.files)
    }
    await this.results.put(out.result, out.raw)
    this.deps.emit({ type: 'result', result: out.result })
    return out.result.status === 'ok' ? 'done' : 'failed'
  }

  // --- Reviews ------------------------------------------------------------

  getReviews(): Promise<Record<string, FileReview>> {
    return this.reviews.load()
  }

  /**
   * Marks a file of a scanned skill as reviewed, or removes the mark. The
   * mark is bound to the file's content at scan time; if the file changed
   * since, the skill has to be scanned again first.
   */
  async setFileReviewed(
    skillId: string,
    file: string,
    reviewed: boolean
  ): Promise<{ reviews: Record<string, FileReview>; error?: ReviewError }> {
    const skill = this.getSkill(skillId)
    const gap = (await this.results.load())[skillId]?.gaps?.find((g) => g.file === file)
    if (!gap?.sha256) return { reviews: await this.reviews.load(), error: 'not-scanned' }
    if (!reviewed) return { reviews: await this.reviews.set(gap.sha256, null) }
    const abs = await resolveInside(skill.realPath, file)
    const current = abs ? await hashFile(abs).catch(() => undefined) : undefined
    if (current !== gap.sha256) {
      return { reviews: await this.reviews.load(), error: 'file-changed' }
    }
    return {
      reviews: await this.reviews.set(gap.sha256, { file, skillName: skill.name, reviewedAt: new Date().toISOString() })
    }
  }

  async getResults(): Promise<Record<string, ScanResult>> {
    return this.results.load()
  }

  // --- Files ----------------------------------------------------------------

  /** Reads a file of a discovered skill. Only paths listed for that skill are allowed. */
  async readSkillFile(skillId: string, relPath: string): Promise<FileContent> {
    const skill = this.getSkill(skillId)
    const entry = skill.files.find((f) => f.relPath === relPath)
    if (!entry) throw new Error('File is not part of this skill')
    const abs = path.join(skill.realPath, ...relPath.split('/'))
    const real = await fs.realpath(abs)
    const fh = await fs.open(real, 'r')
    try {
      const size = (await fh.stat()).size
      const len = Math.min(size, MAX_PREVIEW_BYTES)
      const buf = Buffer.alloc(len)
      await fh.read(buf, 0, len, 0)
      const binary = buf.subarray(0, 8192).includes(0)
      return {
        content: binary ? '' : buf.toString('utf8'),
        truncated: size > MAX_PREVIEW_BYTES,
        binary,
        size
      }
    } finally {
      await fh.close()
    }
  }

  /** The origin path that may be moved to the trash, or an error. */
  trashableOrigin(skillId: string, originPath: string): { path?: string; error?: string } {
    const skill = this.getSkill(skillId)
    const origin = skill.origins.find((o) => o.path === originPath)
    if (!origin) return { error: 'Unknown skill folder' }
    if (origin.scope === 'plugin') return { error: 'Plugin skills are managed by their plugin' }
    return { path: origin.path }
  }

  async secretStatus(): Promise<SecretStatus> {
    return this.secrets.status()
  }

  async setSecret(envName: string, value: string | null): Promise<SecretStatus> {
    return this.secrets.set(envName, value)
  }

  async shutdown(): Promise<void> {
    this.queue.cancel()
    await this.results.flush()
  }
}
