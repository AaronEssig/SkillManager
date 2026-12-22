// Reads the JSON report of `skillspector scan --format json`.
// The field contract is documented in the SkillSpector README ("Machine-readable
// output"). Unknown or missing fields are tolerated.

import { isComplete } from './coverage'
import type { Finding, FindingLocation, Recommendation, ScanResult, Severity } from './types'

export const SEVERITIES: Severity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']
export const SEVERITY_RANK: Record<Severity | 'NONE', number> = {
  NONE: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4
}

export type ParsedReport = Omit<
  ScanResult,
  'skillId' | 'target' | 'fingerprint' | 'scannedAt' | 'durationMs' | 'mode' | 'exitCode' | 'status' | 'error'
> & { executionSuccessful: boolean; scannedAtReport?: string }

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

export function toSeverity(v: unknown): Severity | undefined {
  const s = typeof v === 'string' ? v.toUpperCase() : ''
  return (SEVERITIES as string[]).includes(s) ? (s as Severity) : undefined
}

export function toRecommendation(v: unknown): Recommendation | undefined {
  const s = typeof v === 'string' ? v.toUpperCase().replace(/\s+/g, '_') : ''
  return s === 'SAFE' || s === 'CAUTION' || s === 'DO_NOT_INSTALL' ? s : undefined
}

function toLocation(v: unknown): FindingLocation | undefined {
  if (!isObj(v)) return undefined
  const file = str(v.file)
  const line = num(v.start_line) ?? num(v.line)
  if (!file && line === undefined) return undefined
  return { file, line }
}

const INTENTS = ['malicious', 'negligent', 'benign'] as const

export function parseFinding(raw: unknown): Finding | undefined {
  if (!isObj(raw)) return undefined
  const severity = toSeverity(raw.severity) ?? 'LOW'
  const location = toLocation(raw.location)
  const intent = INTENTS.find((i) => i === raw.intent)
  const occurrences = Array.isArray(raw.occurrences)
    ? raw.occurrences.map(toLocation).filter((x): x is FindingLocation => !!x)
    : []
  return {
    ruleId: str(raw.id) ?? str(raw.rule_id) ?? '?',
    category: str(raw.category) ?? 'Other',
    pattern: str(raw.pattern) ?? str(raw.message) ?? str(raw.explanation) ?? '',
    severity,
    confidence: Math.max(0, Math.min(1, num(raw.confidence) ?? 0)),
    file: location?.file,
    line: location?.line,
    finding: str(raw.finding),
    snippet: str(raw.code_snippet),
    explanation: str(raw.explanation),
    remediation: str(raw.remediation),
    surface: str(raw.surface),
    tags: Array.isArray(raw.tags) ? raw.tags.filter((t): t is string => typeof t === 'string') : [],
    occurrences: occurrences.length ? occurrences : location ? [location] : [],
    ...(intent && { intent })
  }
}

/** Throws if `raw` does not look like a SkillSpector report at all. */
export function parseReport(raw: unknown): ParsedReport {
  if (!isObj(raw)) throw new Error('Report is not a JSON object')
  const risk = isObj(raw.risk_assessment) ? raw.risk_assessment : undefined
  const issues = Array.isArray(raw.issues) ? raw.issues : undefined
  if (!risk && !issues) throw new Error('Report has neither risk_assessment nor issues')

  const completeness = isObj(raw.analysis_completeness) ? raw.analysis_completeness : {}
  const metadata = isObj(raw.metadata) ? raw.metadata : {}
  const skill = isObj(raw.skill) ? raw.skill : {}
  const maxIssue = typeof risk?.max_issue_severity === 'string' ? risk.max_issue_severity.toUpperCase() : undefined

  const findings = (issues ?? []).map(parseFinding).filter((f): f is Finding => !!f)
  findings.sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      b.confidence - a.confidence ||
      a.ruleId.localeCompare(b.ruleId)
  )

  return {
    executionSuccessful: raw.execution_successful !== false,
    scannedAtReport: str(skill.scanned_at),
    score: num(risk?.score),
    severity: toSeverity(risk?.severity),
    recommendation: toRecommendation(risk?.recommendation),
    maxIssueSeverity: maxIssue === 'NONE' ? 'NONE' : toSeverity(maxIssue),
    complete: isComplete(raw),
    coveragePercent: num(completeness.coverage_percent),
    completenessStatus: str(completeness.status),
    llmRequested: typeof metadata.llm_requested === 'boolean' ? metadata.llm_requested : undefined,
    llmAvailable: typeof metadata.llm_available === 'boolean' ? metadata.llm_available : undefined,
    llmError: str(metadata.llm_error),
    findings,
    suppressedCount: num(raw.suppressed_count) ?? 0,
    skillspectorVersion: str(metadata.skillspector_version)
  }
}
