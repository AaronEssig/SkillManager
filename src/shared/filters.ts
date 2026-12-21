// Filtering, sorting and grouping of skills. Pure functions, shared by the
// renderer (UI) and the main process (export).

import { NO_REVIEWS, isRiskyGap, openGaps, type ReviewedHashes } from './coverage'
import { SEVERITY_RANK } from './report'
import type { ScanResult, SecurityStatus, Severity, Skill, SkillScope } from './types'

export type TriState = 'any' | 'yes' | 'no'

export interface SkillFilter {
  agents: string[]
  scopes: SkillScope[]
  plugins: string[]
  statuses: SecurityStatus[]
  /** Highest finding severity must be at least this. */
  minSeverity: Severity | null
  /** Risk score must be at least this (0 = off). */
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
 * With coverage gaps kept separate (the default), a skill is
 * - "danger" if SkillSpector says DO_NOT_INSTALL, or if a file that runs
 *   (SKILL.md, scripts, hooks) was not fully inspected and hides content;
 * - "caution" if the risk score is MEDIUM or higher without AE1;
 * - "unverified" if files still need a look, or SkillSpector could not
 *   finish for a reason not tied to a file;
 * - "safe" otherwise.
 * Older results and the "risk" mode keep SkillSpector's own verdict.
 */
export function securityStatus(result: ScanResult | undefined, reviewed: ReviewedHashes = NO_REVIEWS): SecurityStatus {
  if (!result) return 'not-scanned'
  if (result.status === 'error') return 'error'
  const rec = result.recommendation
  if (!rec) return 'error'
  if (result.coverageMode !== 'separate') {
    return rec === 'SAFE' ? 'safe' : rec === 'CAUTION' ? 'caution' : 'danger'
  }
  if (rec === 'DO_NOT_INSTALL') return 'danger'
  const open = openGaps(result.gaps, reviewed)
  if (open.some(isRiskyGap)) return 'danger'
  const elevated = result.severity ? result.severity !== 'LOW' : (result.score ?? 0) >= 21
  if (rec === 'CAUTION' && elevated) return 'caution'
  if (open.length) return 'unverified'
  // CAUTION with a LOW score is SkillSpector failing closed on an incomplete
  // analysis. Without a file to review, the skill stays unverified.
  if (rec === 'CAUTION' && !result.gaps?.length) return 'unverified'
  return 'safe'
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

/** Risk used for sorting: not scanned < error < score. */
function riskValue(result: ScanResult | undefined): number {
  if (!result) return -2
  if (result.status !== 'ok') return -1
  return result.score ?? 0
}

export function sortSkills(
  skills: Skill[],
  key: SortKey,
  dir: SortDir,
  results: Record<string, ScanResult | undefined>
): Skill[] {
  const sign = dir === 'asc' ? 1 : -1
  const byName = (a: Skill, b: Skill): number =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.realPath.localeCompare(b.realPath)
  const cmp = (a: Skill, b: Skill): number => {
    switch (key) {
      case 'risk':
        return riskValue(results[a.id]) - riskValue(results[b.id])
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
    if (r?.status === 'ok') new Set(r.findings.map((f) => f.category)).forEach((c) => inc(categories, c))
  }
  return { agents, scopes, plugins, statuses, categories }
}

export function activeFilterCount(f: SkillFilter): number {
  let n = 0
  n += f.agents.length ? 1 : 0
  n += f.scopes.length ? 1 : 0
  n += f.plugins.length ? 1 : 0
  n += f.statuses.length ? 1 : 0
  n += f.minSeverity ? 1 : 0
  n += f.minScore > 0 ? 1 : 0
  n += f.categories.length ? 1 : 0
  n += f.hasScripts !== 'any' ? 1 : 0
  n += f.specIssues !== 'any' ? 1 : 0
  n += f.duplicates !== 'any' ? 1 : 0
  n += f.outdated !== 'any' ? 1 : 0
  return n
}
