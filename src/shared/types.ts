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
  /** What SkillSpector's language model thinks is behind it (LLM mode only). */
  intent?: 'malicious' | 'negligent' | 'benign'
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
  /** SkillManager's own checks. Missing in older results. */
  checks?: OwnChecks
  /** What the AI model says, if there is one. */
  ai?: AiCheck
}

/** An AI model that was trained with the tool in ai/. */
export interface AiModel {
  id: string
  /** The day it was made, e.g. "2026-12-22". */
  created: string
  /** What the tool measured with an independent collection. `missed`: harmful skills that the fixed rules miss. */
  results: Record<'harmless' | 'missed', [skills: number, reported: number]>
  /** True if the user chose it, false for the one that comes with the app. */
  own: boolean
}

/** What the AI model says about a skill. */
export interface AiCheck {
  /** Id of the model. The result of another model counts no longer. */
  model: string
  /** How much the most suspicious part looks like an attack. Missing if there is no result. */
  score?: number
  reported: boolean
  /** The passage that looks most like an attack, if the skill is reported. */
  file?: string
  first?: number
  last?: number
  snippet?: string
  /**
   * It reports the skill for the words of all its files. The passage is the one
   * that says the most, but there may be nothing wrong with it alone.
   */
  whole?: boolean
  /** It did not read everything: the skill is very long, or has files that are too large or no text. */
  partial?: boolean
  /** Why there is no result: "timeout" or a message. */
  error?: string
}

/** SkillManager's own checks, see src/shared/checks. */
export type CheckId =
  | 'reverse-shell'
  | 'decoded-code'
  | 'remote-code'
  | 'data-theft'
  | 'system-info'
  | 'bad-address'
  | 'privilege'
  | 'persistence'
  | 'hidden-run'
  | 'miner'
  | 'ransomware'
  | 'spyware'
  | 'destructive'
  | 'protection-off'
  | 'disguised-program'
  | 'hidden-comment'
  | 'invisible-text'
  | 'override'
  | 'safety-off'
  | 'prompt-leak'
  | 'role'
  | 'steering'
  | 'lure'
  | 'evasion'
  | 'attack-words'

/**
 * How much a hit says. "proof": enough on its own. "strong": worth a look,
 * and dangerous together with another one. "weak": common in normal skills,
 * counts only in combination.
 */
export type CheckLevel = 'proof' | 'strong' | 'weak'

export interface CheckHit {
  check: CheckId
  level: CheckLevel
  file: string
  line: number
  /** The line it was found in, shortened. */
  snippet: string
}

/** The outcome of SkillManager's own checks for one skill. */
export interface OwnChecks {
  /** Version of the rules, see CHECKS_VERSION. */
  version: number
  /** Number of files read. */
  files: number
  hits: CheckHit[]
  /** The skill is about security, so it names attacks as its subject. */
  aboutSecurity?: boolean
  /** Why the checks did not finish: "timeout" or a message. */
  error?: string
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

/** A file SkillSpector could not inspect completely, or a folder of installed packages. */
export interface CoverageGap {
  /** Path relative to the skill folder, with "/" separators. A folder has one at the end. */
  file: string
  /** How many files are in this folder. */
  files?: number
  /** partial, skipped or failed. */
  outcome: string
  reasons: GapReason[]
  /** Line ranges the scanner could not check, where it says so. */
  lines: { start: number; end?: number }[]
  /** Where the skill refers to this file. */
  mentions: FindingLocation[]
  weight: GapWeight
  signals: GapSignal[]
  /** SHA-256 of the file, or of everything in the folder, at scan time. A review is bound to it. */
  sha256?: string
  size?: number
  /** The file could not be read, so it was not checked and cannot be marked as reviewed. */
  unreadable?: boolean
  /** SkillManager's own checks read the whole file, or know that Python made this folder here. */
  checked?: boolean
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
   * Leave the verdict to SkillSpector alone: no own checks, and incomplete
   * inspection (AE1) counts towards the score, as it does in SkillSpector.
   */
  coverageGapsAsRisk: boolean
}

export type ThemeSetting = 'system' | 'light' | 'dark'
export type LanguageSetting = 'system' | 'en' | 'de' | 'fr'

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
  /** An AI model looks at every scanned skill, too. */
  useAiModel: boolean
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
