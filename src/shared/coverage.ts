// Coverage gaps: files SkillSpector could not inspect completely.
//
// SkillSpector reports such files as rule AE1 ("Incomplete referenced artifact
// analysis", HIGH) and counts it towards the risk score. That says something
// about the scanner, not about the skill, so SkillManager leaves AE1 out of the
// score (with a baseline) and lists the files separately. Each gap gets a
// weight by where the file is and the results of a few own checks, and the
// user can mark a file as reviewed; the mark is bound to the file's content.

import { toolFolder } from './folders'
import type { CoverageGap, FindingLocation, GapReason, GapSignal, GapWeight, SkillFile } from './types'

/** The rule SkillSpector uses for incompletely inspected files. */
export const GAP_RULE = 'AE1'

/** SkillSpector baseline that drops AE1 before scoring. */
export const COVERAGE_BASELINE_YAML = `# Written by SkillManager. Files SkillSpector could not inspect completely
# are listed separately in SkillManager instead of raising the risk score.
version: 2
rules:
  - id: "${GAP_RULE}"
    reason: "Incomplete inspection is shown separately, not as a risk"
`

/** Signals that hide content. With a "high" weight they make a skill risky. */
export const CONCEALMENT_SIGNALS: ReadonlySet<GapSignal> = new Set([
  'invisible-chars',
  'encoded-blob',
  'long-lines',
  'hidden-comment'
])

/** A gap as the report gives it, before SkillManager looks at the file. */
export type ReportGap = Pick<CoverageGap, 'file' | 'outcome' | 'reasons' | 'lines' | 'mentions'>

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)
const int = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined)

const GAP_OUTCOMES = new Set(['partial', 'skipped', 'failed'])
/** Rules about programs that SkillSpector found and did not read. */
const UNREAD_PROGRAM_RULES = new Set<unknown>(['SC8', 'SC9'])
/** Unresolved references are caveats, not uninspected content. */
const REFERENCE_REASONS = new Set(['reference_missing', 'reference_unresolved'])

/**
 * Whether SkillSpector inspected everything. It also calls an inspection
 * incomplete if all files were read and it only does not know where a path in
 * the text leads to, for example to a folder.
 */
export function isComplete(raw: unknown): boolean | undefined {
  const c = isObj(raw) && isObj(raw.analysis_completeness) ? raw.analysis_completeness : {}
  if (c.is_complete !== false) return c.is_complete === true ? true : undefined
  const open = Array.isArray(c.ledger_exceptions) ? c.ledger_exceptions : []
  return (
    c.partially_inspected_files === 0 &&
    c.entirely_uninspected_files === 0 &&
    !(Array.isArray(c.limitations) && c.limitations.length) &&
    open.length > 0 &&
    open.every((e) => isObj(e) && e.phase === 'reference_resolution')
  )
}

/** Normalizes a path from the report; undefined if it leaves the skill folder. */
export function gapPath(v: unknown): string | undefined {
  const raw = str(v)
  if (!raw) return undefined
  const p = raw.replace(/\\/g, '/').replace(/^(\.\/)+/, '')
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p) || p.split('/').some((seg) => seg === '..')) return undefined
  return p
}

function firstSentence(s: string): string {
  const i = s.indexOf('. ')
  return i > 0 ? s.slice(0, i + 1) : s
}

function toMention(v: unknown): FindingLocation | undefined {
  if (!isObj(v)) return undefined
  const file = str(v.file)
  const line = int(v.start_line) ?? int(v.line)
  return file || line ? { file, line } : undefined
}

/** Reads the coverage gaps from a raw SkillSpector JSON report. */
export function reportGaps(raw: unknown): ReportGap[] {
  if (!isObj(raw)) return []
  const byFile = new Map<string, ReportGap>()
  const get = (file: string, outcome: string): ReportGap => {
    let g = byFile.get(file)
    if (!g) {
      g = { file, outcome, reasons: [], lines: [], mentions: [] }
      byFile.set(file, g)
    } else if (g.outcome === 'partial' && outcome !== 'partial') {
      g.outcome = outcome
    }
    return g
  }
  const addReason = (g: ReportGap, r: GapReason): void => {
    if (!g.reasons.some((x) => x.code === r.code && x.message === r.message)) g.reasons.push(r)
  }
  /** Installed packages can be thousands of files. They are one gap per folder. */
  const getFolder = (folder: string): ReportGap => {
    const g = get(folder, 'skipped')
    addReason(g, { code: folder.endsWith('__pycache__/') ? 'python_cache' : 'installed_packages', message: '' })
    return g
  }

  const completeness = isObj(raw.analysis_completeness) ? raw.analysis_completeness : {}
  const ledger = Array.isArray(completeness.ledger_exceptions) ? completeness.ledger_exceptions : []
  for (const e of ledger) {
    if (!isObj(e)) continue
    const outcome = str(e.outcome) ?? ''
    const code = str(e.reason_code) ?? ''
    if (!GAP_OUTCOMES.has(outcome)) continue
    if (e.phase === 'reference_resolution' || REFERENCE_REASONS.has(code)) continue
    const file = gapPath(e.path)
    if (!file) continue
    const folder = toolFolder(file)
    if (folder) {
      getFolder(folder)
      continue
    }
    const g = get(file, outcome)
    const diag = isObj(e.parser_diagnostic) ? e.parser_diagnostic : {}
    addReason(g, {
      code: code || 'unknown',
      message: firstSentence(str(e.message) ?? ''),
      phase: str(e.phase),
      cause: str(diag.cause)
    })
    const start = int(diag.start_line) ?? int(e.start_line)
    if (start && !g.lines.some((l) => l.start === start)) {
      g.lines.push({ start, end: int(diag.end_line) ?? int(e.end_line) })
    }
  }

  const findings = [...(Array.isArray(raw.suppressed) ? raw.suppressed : []), ...(Array.isArray(raw.issues) ? raw.issues : [])].filter(isObj)

  // The verdict leaves these findings out (see verdict.ts), so the folder has to be in the list.
  for (const f of findings) {
    if (!UNREAD_PROGRAM_RULES.has(f.id) && !UNREAD_PROGRAM_RULES.has(f.rule_id)) continue
    const folder = toolFolder(gapPath(isObj(f.location) ? f.location.file : undefined) ?? '')
    if (folder) getFolder(folder)
  }

  // AE1 findings name the incompletely inspected file and where it is used.
  for (const f of findings) {
    if (f.id !== GAP_RULE && f.rule_id !== GAP_RULE) continue
    const evidence = isObj(f.evidence) ? f.evidence : {}
    const fromText = str(f.finding)?.match(/^(.+?) \((?:partial|skipped|failed)\)$/)?.[1]
    const file = gapPath(evidence.target_path) ?? gapPath(fromText)
    if (!file) continue
    const folder = toolFolder(file)
    const g = folder ? getFolder(folder) : get(file, str(evidence.target_disposition) ?? 'partial')
    for (const r of !folder && Array.isArray(evidence.reasons) ? evidence.reasons : []) {
      if (!isObj(r)) continue
      const code = str(r.reason_code) ?? 'unknown'
      if (g.reasons.some((x) => x.code === code)) continue
      addReason(g, { code, message: firstSentence(str(r.message) ?? ''), phase: str(r.phase) })
    }
    const occurrences = Array.isArray(f.occurrences) && f.occurrences.length ? f.occurrences : [f.location]
    for (const o of occurrences) {
      const m = toMention(o)
      if (m && !g.mentions.some((x) => x.file === m.file && x.line === m.line)) g.mentions.push(m)
    }
  }

  return [...byFile.values()].sort((a, b) => a.file.localeCompare(b.file))
}

/** Archives and Office files that SkillSpector opened. It lists what is in them as "file!/entry". */
export function openedArchives(raw: unknown): string[] {
  const components = isObj(raw) && Array.isArray(raw.components) ? raw.components : []
  const names = components.map((c) => (isObj(c) ? /^(.+?)!\//.exec(str(c.path) ?? '')?.[1] : undefined))
  return [...new Set(names.filter((n) => n !== undefined))]
}

const NEUTRAL_EXT = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'tif', 'tiff', 'avif',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp3', 'wav', 'ogg', 'mp4', 'mov', 'webm'
])
const CODE_EXT = new Set([
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd',
  'py', 'js', 'mjs', 'cjs', 'ts', 'mts', 'cts', 'rb', 'pl', 'php', 'lua'
])
const RUN_DIRS = new Set(['scripts', 'script', 'hooks', 'bin'])

function ext(file: string): string {
  const base = file.split('/').pop() ?? ''
  const i = base.lastIndexOf('.')
  return i > 0 ? base.slice(i + 1).toLowerCase() : ''
}

/** Pictures, fonts, sound and video. */
export const isAsset = (file: string): boolean => NEUTRAL_EXT.has(ext(file))

/** Weight of a gap by where the file is and what it is. */
export function gapWeight(file: string, info?: Pick<SkillFile, 'isScript' | 'isExecutable'>): GapWeight {
  const parts = file.toLowerCase().split('/')
  if (parts.length === 1 && parts[0] === 'skill.md') return 'high'
  if (info?.isScript || info?.isExecutable) return 'high'
  if (parts.slice(0, -1).some((p) => RUN_DIRS.has(p))) return 'high'
  if (CODE_EXT.has(ext(file)) || toolFolder(file)) return 'high'
  return isAsset(file) ? 'neutral' : 'low'
}

// Zero-width and invisible format characters, bidi controls and Unicode tag
// characters (used to smuggle text that people do not see but models read).
// A byte order mark is fine at the very start of a file.
const INVISIBLE = /[\u200B-\u200F\u2060-\u2064\u202A-\u202E\u2066-\u2069]|\uDB40[\uDC00-\uDC7F]|(?<!^)\uFEFF/
const BASE64_RUN = /[A-Za-z0-9+/]{200,}={0,2}/
const HEX_RUN = /(?:[0-9a-fA-F]{2}){100,}/
const HTML_COMMENT = /<!--([\s\S]*?)-->/g
const PIPE_TO_SHELL =
  /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b|\b(?:iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n|]*\|\s*(?:iex|Invoke-Expression)\b/i
const DYNAMIC_CODE = /\beval\s*\(|\bexec\s*\(|\bnew\s+Function\s*\(|\bInvoke-Expression\b|\b(?:ba)?sh\s+-c\s|\bpowershell(?:\.exe)?\s+-(?:enc|encodedcommand)\b/i

/** A minified or packed line in a code file. */
const LONG_LINE = 1000
/** HTML comments are invisible in rendered Markdown but read by the agent. */
const LONG_COMMENT = 300

/** SkillManager's own checks of a file's text. */
export function contentSignals(text: string, file: string): GapSignal[] {
  const out: GapSignal[] = []
  const e = ext(file)
  if (INVISIBLE.test(text)) out.push('invisible-chars')
  if (BASE64_RUN.test(text) || HEX_RUN.test(text)) out.push('encoded-blob')
  if (CODE_EXT.has(e) && text.split('\n').some((l) => l.length > LONG_LINE)) out.push('long-lines')
  if (e === 'md' || e === 'markdown' || e === 'html' || e === 'htm') {
    for (const m of text.matchAll(HTML_COMMENT)) {
      if (m[1].trim().length > LONG_COMMENT) {
        out.push('hidden-comment')
        break
      }
    }
  }
  if (PIPE_TO_SHELL.test(text)) out.push('pipe-to-shell')
  if (DYNAMIC_CODE.test(text)) out.push('dynamic-code')
  return out
}

/** Reviewed file hashes; an empty set when there are none. */
export type ReviewedHashes = ReadonlySet<string>
export const NO_REVIEWS: ReviewedHashes = new Set<string>()

export function isReviewed(gap: CoverageGap, reviewed: ReviewedHashes): boolean {
  return !!gap.sha256 && reviewed.has(gap.sha256)
}

/** Gaps that still need a look: not neutral, not reviewed, and not read by the own checks. */
export function openGaps(gaps: CoverageGap[] | undefined, reviewed: ReviewedHashes = NO_REVIEWS): CoverageGap[] {
  return (gaps ?? []).filter((g) => g.weight !== 'neutral' && !g.checked && !isReviewed(g, reviewed))
}

/** A gap in code that runs with content that hides something. */
export function isRiskyGap(gap: CoverageGap): boolean {
  return gap.weight === 'high' && gap.signals.some((s) => CONCEALMENT_SIGNALS.has(s))
}
