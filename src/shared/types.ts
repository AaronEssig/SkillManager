// Types shared by the main process, the preload script and the renderer.

export type SkillScope = 'user' | 'project' | 'plugin' | 'custom'

export type Severity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
export type Recommendation = 'SAFE' | 'CAUTION' | 'DO_NOT_INSTALL'
export type ScanMode = 'static' | 'llm'

/** A folder that SkillManager searches for skills. */
export interface SkillLocation {
  /** Stable id, e.g. "claude-code:user" or "custom:/Users/me/skills". */
  id: string
  agentId: string
  agentName: string
  scope: SkillScope
  /** Absolute path. */
  path: string
  /** Path for display, with the home directory shortened to "~". */
  displayPath: string
  enabled: boolean
  /** Child folder names (directly below `path`) that are not searched. */
  excludeChildren?: string[]
  /** For project locations: the project folder the location belongs to. */
  projectPath?: string
  /** Filled in after discovery. */
  exists?: boolean
  skillCount?: number
  error?: string
}

/** One place where a skill was found. A skill can be reachable from several. */
export interface SkillOrigin {
  locationId: string
  agentId: string
  agentName: string
  scope: SkillScope
  /** The skill folder as found (may be a symlink). */
  path: string
  /**
   * The folder with all symlinks resolved. Differs from the skill's realPath
   * when this origin is a separate copy with the same content.
   */
  realPath?: string
  isSymlink: boolean
  projectPath?: string
}

export interface SkillFile {
  /** Path relative to the skill folder, always with "/" separators. */
  relPath: string
  size: number
  isScript: boolean
  isExecutable: boolean
}

export type SpecIssueCode =
  | 'no-frontmatter'
  | 'frontmatter-invalid'
  | 'name-missing'
  | 'name-invalid'
  | 'name-mismatch'
  | 'description-missing'
  | 'description-too-long'
  | 'compatibility-too-long'

export interface SpecIssue {
  code: SpecIssueCode
  detail?: string
}

export interface PluginInfo {
  name: string
  version?: string
  author?: string
  marketplace?: string
  manifestPath: string
}

export interface Skill {
  /** Stable id derived from the real path. */
  id: string
  name: string
  description: string
  /** Folder of the first origin. */
  dirPath: string
  /** Folder with all symlinks resolved. */
  realPath: string
  /** Absolute path of the SKILL.md file. */
  skillFile: string
  origins: SkillOrigin[]
  agentIds: string[]
  agentNames: string[]
  scopes: SkillScope[]
  plugin?: PluginInfo
  frontmatter: Record<string, unknown>
  license?: string
  version?: string
  allowedTools: string[]
  /** Markdown body of SKILL.md without the frontmatter (truncated if huge). */
  body: string
  bodyTruncated: boolean
  files: SkillFile[]
  fileCount: number
  totalBytes: number
  filesTruncated: boolean
  hasScripts: boolean
  /** Latest modification time of any file, in ms since epoch. */
  modifiedAt: number
  /** SHA-256 over the skill's files; changes when the skill changes. */
  fingerprint: string
  specIssues: SpecIssue[]
}

export interface DiscoveryResult {
  skills: Skill[]
  locations: SkillLocation[]
  durationMs: number
  discoveredAt: string
}

export interface FindingLocation {
  file?: string
  line?: number
}

export interface Finding {
  ruleId: string
  category: string
  pattern: string
  severity: Severity
  confidence: number
  file?: string
  line?: number
  finding?: string
  snippet?: string
  explanation?: string
  remediation?: string
  surface?: string
  tags: string[]
  occurrences: FindingLocation[]
}

export interface ScanResult {
  skillId: string
  /** Path that was scanned. */
  target: string
  /** Fingerprint of the skill at scan time. */
  fingerprint: string
  scannedAt: string
  durationMs: number
  mode: ScanMode
  status: 'ok' | 'error'
  error?: string
  exitCode: number | null
  score?: number
  severity?: Severity
  recommendation?: Recommendation
  maxIssueSeverity?: Severity | 'NONE'
  complete?: boolean
  coveragePercent?: number
  completenessStatus?: string
  llmRequested?: boolean
  llmAvailable?: boolean
  llmError?: string
  findings: Finding[]
  suppressedCount: number
  skillspectorVersion?: string
  /**
   * How incomplete inspection (SkillSpector rule AE1) was handled.
   * "separate": AE1 was left out of the score and the files are listed in
   * `gaps`. "risk" or missing (older results): AE1 counts as a finding.
   */
  coverageMode?: CoverageMode
  /** Files SkillSpector could not inspect completely. */
  gaps?: CoverageGap[]
}

export type CoverageMode = 'separate' | 'risk'

/**
 * How much a gap matters by where it is. "high": the skill's instructions or
 * code that runs (SKILL.md, scripts, hooks, executables). "low": references,
 * docs, examples. "neutral": images, fonts and other assets.
 */
export type GapWeight = 'high' | 'low' | 'neutral'

/**
 * What SkillManager's own checks found in a gap file. The first four hide
 * content; the last two are worth a look but common in normal skills.
 */
export type GapSignal =
  | 'invisible-chars'
  | 'encoded-blob'
  | 'long-lines'
  | 'hidden-comment'
  | 'pipe-to-shell'
  | 'dynamic-code'

export interface GapReason {
  code: string
  message: string
  phase?: string
  /** The parser's cause, e.g. "resource_limit". */
  cause?: string
}

/** A file SkillSpector could not inspect completely. */
export interface CoverageGap {
  /** Path relative to the skill folder, with "/" separators. */
  file: string
  /** partial, skipped or failed. */
  outcome: string
  reasons: GapReason[]
  /** Line ranges the scanner could not check, where it says so. */
  lines: { start: number; end?: number }[]
  /** Where the skill refers to this file. */
  mentions: FindingLocation[]
  weight: GapWeight
  signals: GapSignal[]
  /** SHA-256 of the file at scan time. A review is bound to it. */
  sha256?: string
  size?: number
  /** The file could not be read, so it was not checked and cannot be marked as reviewed. */
  unreadable?: boolean
}

export type SecurityStatus = 'not-scanned' | 'safe' | 'unverified' | 'caution' | 'danger' | 'error'

/** A file the user marked as reviewed, keyed by its SHA-256 elsewhere. */
export interface FileReview {
  file: string
  skillName: string
  reviewedAt: string
}

export interface SkillspectorStatus {
  found: boolean
  path?: string
  version?: string
  error?: string
  /** Where SkillManager looked. */
  searched: string[]
  checkedAt: string
}

export type JobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

export interface ScanJob {
  skillId: string
  state: JobState
  startedAt?: number
  finishedAt?: number
}

export interface QueueSnapshot {
  jobs: ScanJob[]
  running: number
  queued: number
  done: number
  failed: number
  cancelled: number
  total: number
}

export type ScanEvent =
  | { type: 'queue'; snapshot: QueueSnapshot }
  | { type: 'result'; result: ScanResult }

export interface SkillspectorSettings {
  /** Empty: detect automatically. */
  executablePath: string
  mode: ScanMode
  /** Value for SKILLSPECTOR_PROVIDER. */
  provider: string
  /** Value for SKILLSPECTOR_MODEL (optional). */
  model: string
  /** Non-secret provider settings (env var name → value). */
  providerEnv: Record<string, string>
  /** SKILLSPECTOR_OSV_DB_PATH for offline dependency lookups (optional). */
  osvDbPath: string
  concurrency: number
  timeoutMinutes: number
  /**
   * Count incomplete inspection (AE1) towards the risk score, as SkillSpector
   * does on its own. Off by default: the files are listed separately.
   */
  coverageGapsAsRisk: boolean
}

export type ThemeSetting = 'system' | 'light' | 'dark'
export type LanguageSetting = 'system' | 'en' | 'de'

export interface Settings {
  version: 1
  language: LanguageSetting
  theme: ThemeSetting
  /** Ids of built-in locations the user switched off. */
  disabledLocations: string[]
  /** Ids of built-in locations that are off by default and the user switched on. */
  enabledLocations: string[]
  customFolders: string[]
  projectFolders: string[]
  skillspector: SkillspectorSettings
}

export interface AppInfo {
  version: string
  platform: string
  locale: string
  homeDir: string
  userDataDir: string
}

export type ExportFormat = 'json' | 'csv' | 'markdown'
