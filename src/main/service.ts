import fs from 'node:fs/promises'
import path from 'node:path'
import type { AiModelChange, FileContent, ReviewError, SecretStatus } from '@shared/api'
import { CHECKS_VERSION } from '@shared/checks'
import { COVERAGE_BASELINE_YAML, isComplete, reportGaps } from '@shared/coverage'
import { applySettingsPatch, type SettingsPatch } from '@shared/settings'
import type {
  AiModel,
  DiscoveryResult,
  FileReview,
  QueueSnapshot,
  ScanEvent,
  ScanResult,
  Settings,
  Skill,
  SkillspectorStatus
} from '@shared/types'
import { AiModelStore, type ModelInUse } from './ai/model-store'
import type { Ai } from './ai/request'
import { gapsAfterChecks, type CheckOutcome } from './checks'
import { assessGaps, identify } from './coverage'
import { discoverSkills } from './discovery'
import { buildLocations } from './discovery/locations'
import { SecretStore, type Cipher } from './secrets'
import { buildScanEnv } from './skillspector/env'
import { locateSkillspector, loginShellPath } from './skillspector/locate'
import { ScanQueue } from './skillspector/queue'
import { baselineUnsupported, scanSkill } from './skillspector/scan'
import { ResultsStore, ReviewsStore, SettingsStore, writeFileAtomic } from './store'
import { textsOf } from './text'

export interface ServiceDeps {
  userDataDir: string
  home: string
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  cipher: Cipher
  /** Runs the own checks on the given files of a skill. */
  check: (skillDir: string, files: string[]) => Promise<CheckOutcome>
  ai: Ai
  /** The file with the AI model that comes with the app. */
  includedModel: string
  emit: (event: ScanEvent) => void
}

export const MAX_PREVIEW_BYTES = 512 * 1024

/** Everything the app does, without Electron UI dependencies. */
export class SkillManagerService {
  readonly settingsStore: SettingsStore
  readonly results: ResultsStore
  readonly secrets: SecretStore
  readonly reviews: ReviewsStore
  private readonly aiModel: AiModelStore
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
    this.aiModel = new AiModelStore(path.join(deps.userDataDir, 'ai', 'skills.skillmodel'), deps.includedModel)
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
    const aiSwitched = next.useAiModel !== current.useAiModel
    // Ends a request that is running, and frees the memory. Nobody has to wait until that is done.
    if (aiSwitched && !next.useAiModel) void this.deps.ai.close()
    if (aiSwitched || patch.skillspector?.coverageGapsAsRisk === false) void this.recheckResults()
    return next
  }

  async discover(): Promise<DiscoveryResult> {
    const settings = await this.getSettings()
    const locations = buildLocations(settings, this.deps.home)
    const result = await discoverSkills(locations)
    this.skills = new Map(result.skills.map((s) => [s.id, s]))
    this.lastDiscovery = result
    void this.recheckResults()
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
    let result = out.result
    if (result.status === 'ok') {
      result = settings.skillspector.coverageGapsAsRisk
        ? { ...result, gaps: await assessGaps(skill.realPath, reportGaps(out.raw), skill.files) }
        : await this.withAi(skill, await this.withChecks(skill, result, out.raw), signal)
    }
    if (signal.aborted) return 'cancelled'
    await this.results.put(result, out.raw)
    this.deps.emit({ type: 'result', result })
    // Another model was chosen, or it was switched off, while the old one was asked.
    if (result.checks && (await this.isAiOutdated(result))) void this.recheckResults()
    return result.status === 'ok' ? 'done' : 'failed'
  }

  // --- Own checks ---------------------------------------------------------

  /** Adds the own checks and the files nobody could read completely. */
  private async withChecks(skill: Skill, result: ScanResult, raw: unknown): Promise<ScanResult> {
    const outcome = await this.deps.check(skill.realPath, skill.files.map((f) => f.relPath))
    const checks = skill.filesTruncated ? { error: 'limit', ...outcome.checks } : outcome.checks
    return { ...result, complete: isComplete(raw) ?? result.complete, checks, gaps: await gapsAfterChecks(skill.realPath, raw, outcome, skill.files) }
  }

  private rechecking: Promise<void> = Promise.resolve()

  /**
   * Runs the own checks on stored results that have none, or that were made
   * with older rules, for example after an update of the app. Then asks the AI
   * model about all results that it did not see yet. This needs no new
   * SkillSpector scan.
   */
  recheckResults(): Promise<void> {
    this.rechecking = this.rechecking.then(() => this.recheckAll()).catch(() => undefined)
    return this.rechecking
  }

  private async recheckAll(): Promise<void> {
    if ((await this.getSettings()).skillspector.coverageGapsAsRisk) return
    await this.renewResults(async (skill, old) => {
      if (old.checks?.version === CHECKS_VERSION) return undefined
      const raw = await this.results.getRaw(skill.id)
      // Only the report says which files SkillSpector did not read.
      return raw === null ? undefined : this.withChecks(skill, old, raw)
    })
    // What another model said about a skill that changed since. Nobody asks about it again before the next scan.
    for (const old of Object.values(await this.results.load())) {
      if (!old.ai || this.skills.get(old.skillId)?.fingerprint === old.fingerprint || !(await this.isAiOutdated(old))) continue
      const { ai: _, ...result } = old
      await this.replaceResult(old, result)
    }
    await this.renewResults(async (skill, old) => (old.checks && (await this.isAiOutdated(old)) ? this.withAi(skill, old) : undefined))
  }

  /** Replaces the results of the skills as they are now with what `renew` makes of them. */
  private async renewResults(renew: (skill: Skill, old: ScanResult) => Promise<ScanResult | undefined>): Promise<void> {
    for (const skill of this.skills.values()) {
      if (this.closing) return
      const old = (await this.results.load())[skill.id]
      if (old?.status !== 'ok' || old.fingerprint !== skill.fingerprint) continue
      const result = await renew(skill, old)
      if (result) await this.replaceResult(old, result)
    }
  }

  /** Stores a changed result, unless a scan that finished in the meantime is newer. */
  private async replaceResult(old: ScanResult, result: ScanResult): Promise<void> {
    if ((await this.results.load())[old.skillId] !== old) return
    await this.results.put(result)
    this.deps.emit({ type: 'result', result })
  }

  // --- AI model -----------------------------------------------------------

  /** The model that is used unless the user switched it off. */
  async getAiModel(): Promise<AiModel | null> {
    return (await this.aiModel.load())?.info ?? null
  }

  /** The model to ask, null if there is none or the user switched it off, or undefined if nobody knows now. */
  private async modelInUse(): Promise<ModelInUse | null | undefined> {
    return (await this.getSettings()).useAiModel ? this.aiModel.load() : null
  }

  /** True if the answer is missing or comes from another model than the one in use. */
  private async isAiOutdated({ ai }: ScanResult): Promise<boolean> {
    const model = await this.modelInUse()
    return model !== undefined && ai?.model !== model?.info.id
  }

  /** Uses the model in this file from now on, or the one that comes with the app. */
  async setAiModel(file: string | null): Promise<AiModelChange> {
    try {
      await (file === null ? this.aiModel.remove() : this.aiModel.choose(file))
    } catch (err) {
      // The message of a ModelError is its code.
      return { model: await this.getAiModel(), error: err instanceof Error ? err.message : String(err) }
    }
    await this.deps.ai.close()
    void this.recheckResults()
    return { model: await this.getAiModel() }
  }

  /** Adds what the AI model says, or removes the answer of a model that is no longer used. */
  private async withAi(skill: Skill, { ai: _, ...result }: ScanResult, signal?: AbortSignal): Promise<ScanResult> {
    const model = await this.modelInUse()
    if (!model) return result
    const request = { model: model.file, skillDir: skill.realPath, files: skill.files.map((f) => f.relPath) }
    try {
      const ai = await this.deps.ai.run(request, signal)
      return { ...result, ai: skill.filesTruncated ? { ...ai, partial: true } : ai }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      // Nothing went wrong, so the next recheck asks again.
      if (error === 'closed' || error === 'cancelled') return result
      return { ...result, ai: { model: model.info.id, reported: false, error } }
    }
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
    const current = await identify(skill.realPath, file).catch(() => undefined)
    if (current?.sha256 !== gap.sha256) {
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
      const text = textsOf(buf, relPath).at(0)
      return {
        content: text?.replaceAll('\0', '\u2400') ?? '',
        truncated: size > MAX_PREVIEW_BYTES,
        binary: text === undefined,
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

  private closing = false

  async shutdown(): Promise<void> {
    this.closing = true
    this.queue.cancel()
    await this.results.flush()
  }
}
