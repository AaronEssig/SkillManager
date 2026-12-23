// Filtering, sorting and grouping of skills. Pure functions, shared by the
// renderer (UI) and the main process (export).

import { NO_REVIEWS, isRiskyGap, openGaps, type ReviewedHashes } from './coverage'
import { SEVERITY_RANK } from './report'
import type { ScanResult, SecurityStatus, Severity, Skill, SkillScope } from './types'
import { verdictOf, type ReasonKind } from './verdict'

export type TriState = 'any' | 'yes' | 'no'

export interface SkillFilter {
  agents: string[]
  scopes: SkillScope[]
  plugins: string[]
  statuses: SecurityStatus[]
  /** Kinds of signs behind the verdict. */
  reasons: ReasonKind[]
  /** Highest finding severity must be at least this. */
  minSeverity: Severity | null
  /** SkillSpector's score must be at least this (0 = off). */
  minScore: number
  categories: string[]
  hasScripts: TriState
  specIssues: TriState
  duplicates: TriState
  outdated: TriState
}

export const EMPTY_FILTER: SkillFilter = {
  agents: [],
  scopes: [],
  plugins: [],
  statuses: [],
  reasons: [],
  minSeverity: null,
  minScore: 0,
  categories: [],
  hasScripts: 'any',
  specIssues: 'any',
  duplicates: 'any',
  outdated: 'any'
}

export const NO_PLUGIN = '__none__'

export type SortKey = 'name' | 'risk' | 'modified' | 'size' | 'files' | 'agent'
export type SortDir = 'asc' | 'desc'

/**
 * The verdict shown for a scan result.
 *
 * With SkillManager's own checks (the default), a skill is "danger" or
 * "caution" by the combined verdict (see verdict.ts), "unverified" if a file
 * could be read neither by SkillSpector nor by the own checks or if the AI
 * model in use has not looked at everything, and "safe" otherwise.
 * Results without own checks keep what SkillSpector says: older
 * ones, and all if the setting leaves the verdict to SkillSpector.
 */
export function securityStatus(result: ScanResult | undefined, reviewed: ReviewedHashes = NO_REVIEWS): SecurityStatus {
  if (!result) return 'not-scanned'
  if (result.status === 'error') return 'error'
  const rec = result.recommendation
  if (!rec) return 'error'
  const verdict = verdictOf(result)
  if (!verdict && result.coverageMode !== 'separate') {
    return rec === 'SAFE' ? 'safe' : rec === 'CAUTION' ? 'caution' : 'danger'
  }
  const open = openGaps(result.gaps, reviewed)
  // A LOW score with CAUTION is SkillSpector failing closed on an incomplete
  // analysis. Without a file to look at, the skill stays unverified.
  const stoppedEarly = rec === 'CAUTION' && !isElevated(result) && !result.gaps?.length && !result.complete
  if (verdict) {
    if (verdict.status !== 'safe') return verdict.status
    return open.length || stoppedEarly || result.checks?.error || missedByAi(result) ? 'unverified' : 'safe'
  }
  if (rec === 'DO_NOT_INSTALL') return 'danger'
  if (open.some(isRiskyGap)) return 'danger'
  if (rec === 'CAUTION' && isElevated(result)) return 'caution'
  return open.length || stoppedEarly ? 'unverified' : 'safe'
}

/** An AI model is in use, but it has not looked at everything. */
export function missedByAi({ ai }: ScanResult): boolean {
  return !!(ai?.error || ai?.partial)
}

/** SkillSpector rates the risk MEDIUM or higher. */
function isElevated(result: ScanResult): boolean {
  return result.severity ? result.severity !== 'LOW' : (result.score ?? 0) >= 21
}

export function isOutdated(skill: Skill, result: ScanResult | undefined): boolean {
  return !!result && result.fingerprint !== skill.fingerprint
}

export function maxFindingSeverity(result: ScanResult | undefined): Severity | null {
  if (!result || result.status !== 'ok') return null
  let best: Severity | null = null
  for (const f of result.findings) {
    if (!best || SEVERITY_RANK[f.severity] > SEVERITY_RANK[best]) best = f.severity
  }
  return best
}

/** Lower-cased names that belong to more than one skill folder. */
export function duplicateNames(skills: Skill[]): Set<string> {
  const counts = new Map<string, number>()
  for (const s of skills) counts.set(s.name.toLowerCase(), (counts.get(s.name.toLowerCase()) ?? 0) + 1)
  return new Set([...counts].filter(([, n]) => n > 1).map(([name]) => name))
}

function tri(state: TriState, value: boolean): boolean {
  return state === 'any' || (state === 'yes') === value
}

export interface FilterContext {
  results: Record<string, ScanResult | undefined>
  duplicates: Set<string>
  /** Ids matching the text search, or null if there is no search. */
  searchHits: Set<string> | null
  /** Hashes of files the user reviewed. */
  reviewed?: ReviewedHashes
}

export function matchesFilter(skill: Skill, f: SkillFilter, ctx: FilterContext): boolean {
  if (ctx.searchHits && !ctx.searchHits.has(skill.id)) return false
  if (f.agents.length && !skill.agentIds.some((a) => f.agents.includes(a))) return false
  if (f.scopes.length && !skill.scopes.some((s) => f.scopes.includes(s))) return false
  if (f.plugins.length) {
    const key = skill.plugin?.name ?? NO_PLUGIN
    if (!f.plugins.includes(key)) return false
  }
  const result = ctx.results[skill.id]
  if (f.statuses.length && !f.statuses.includes(securityStatus(result, ctx.reviewed))) return false
  if (f.reasons.length && !verdictOf(result)?.reasons.some((r) => f.reasons.includes(r.kind))) return false
  if (f.minSeverity) {
    const max = maxFindingSeverity(result)
    if (!max || SEVERITY_RANK[max] < SEVERITY_RANK[f.minSeverity]) return false
  }
  if (f.minScore > 0) {
    if (result?.status !== 'ok' || (result.score ?? 0) < f.minScore) return false
  }
  if (f.categories.length) {
    if (result?.status !== 'ok' || !result.findings.some((x) => f.categories.includes(x.category))) return false
  }
  if (!tri(f.hasScripts, skill.hasScripts)) return false
  if (!tri(f.specIssues, skill.specIssues.length > 0)) return false
  if (!tri(f.duplicates, ctx.duplicates.has(skill.name.toLowerCase()))) return false
  if (!tri(f.outdated, isOutdated(skill, result))) return false
  return true
}

export function filterSkills(skills: Skill[], f: SkillFilter, ctx: FilterContext): Skill[] {
  return skills.filter((s) => matchesFilter(s, f, ctx))
}

const RISK_ORDER: SecurityStatus[] = ['not-scanned', 'error', 'safe', 'unverified', 'caution', 'danger']

/** Compares by risk: the verdict first, then its points, then SkillSpector's score. */
function compareRisk(a: ScanResult | undefined, b: ScanResult | undefined, reviewed?: ReviewedHashes): number {
  return (
    RISK_ORDER.indexOf(securityStatus(a, reviewed)) - RISK_ORDER.indexOf(securityStatus(b, reviewed)) ||
    (verdictOf(a)?.points ?? 0) - (verdictOf(b)?.points ?? 0) ||
    (a?.score ?? 0) - (b?.score ?? 0)
  )
}

export function sortSkills(
  skills: Skill[],
  key: SortKey,
  dir: SortDir,
  results: Record<string, ScanResult | undefined>,
  reviewed?: ReviewedHashes
): Skill[] {
  const sign = dir === 'asc' ? 1 : -1
  const byName = (a: Skill, b: Skill): number =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.realPath.localeCompare(b.realPath)
  const cmp = (a: Skill, b: Skill): number => {
    switch (key) {
      case 'risk':
        return compareRisk(results[a.id], results[b.id], reviewed)
      case 'modified':
        return a.modifiedAt - b.modifiedAt
      case 'size':
        return a.totalBytes - b.totalBytes
      case 'files':
        return a.fileCount - b.fileCount
      case 'agent':
        return a.agentNames.join(',').localeCompare(b.agentNames.join(','))
      case 'name':
      default:
        return byName(a, b)
    }
  }
  return [...skills].sort((a, b) => sign * cmp(a, b) || byName(a, b))
}

export interface FacetCounts {
  agents: Map<string, { name: string; count: number }>
  scopes: Map<SkillScope, number>
  plugins: Map<string, number>
  statuses: Map<SecurityStatus, number>
  reasons: Map<ReasonKind, number>
  categories: Map<string, number>
}

/** Counts for the filter sidebar. */
export function facetCounts(
  skills: Skill[],
  results: Record<string, ScanResult | undefined>,
  reviewed: ReviewedHashes = NO_REVIEWS
): FacetCounts {
  const agents = new Map<string, { name: string; count: number }>()
  const scopes = new Map<SkillScope, number>()
  const plugins = new Map<string, number>()
  const statuses = new Map<SecurityStatus, number>()
  const reasons = new Map<ReasonKind, number>()
  const categories = new Map<string, number>()
  const inc = <K>(m: Map<K, number>, k: K): void => {
    m.set(k, (m.get(k) ?? 0) + 1)
  }
  for (const s of skills) {
    s.agentIds.forEach((id, i) => {
      const e = agents.get(id) ?? { name: s.agentNames[i] ?? id, count: 0 }
      e.count++
      agents.set(id, e)
    })
    s.scopes.forEach((sc) => inc(scopes, sc))
    inc(plugins, s.plugin?.name ?? NO_PLUGIN)
    const r = results[s.id]
    inc(statuses, securityStatus(r, reviewed))
    verdictOf(r)?.reasons.forEach((x) => inc(reasons, x.kind))
    if (r?.status === 'ok') new Set(r.findings.map((f) => f.category)).forEach((c) => inc(categories, c))
  }
  return { agents, scopes, plugins, statuses, reasons, categories }
}

export function activeFilterCount(f: SkillFilter): number {
  let n = 0
  n += f.agents.length ? 1 : 0
  n += f.scopes.length ? 1 : 0
  n += f.plugins.length ? 1 : 0
  n += f.statuses.length ? 1 : 0
  n += f.reasons.length ? 1 : 0
  n += f.minSeverity ? 1 : 0
  n += f.minScore > 0 ? 1 : 0
  n += f.categories.length ? 1 : 0
  n += f.hasScripts !== 'any' ? 1 : 0
  n += f.specIssues !== 'any' ? 1 : 0
  n += f.duplicates !== 'any' ? 1 : 0
  n += f.outdated !== 'any' ? 1 : 0
  return n
}
