// Report export as JSON, CSV or Markdown.

import { NO_REVIEWS, openGaps, type ReviewedHashes } from './coverage'
import { isOutdated, securityStatus } from './filters'
import type { CheckLevel, ExportFormat, ScanResult, Skill } from './types'
import { placeName, verdictOf, type ReasonKind, type ReasonPlace } from './verdict'

export interface ExportRow {
  name: string
  description: string
  agents: string
  scopes: string
  plugin: string
  path: string
  /** All folders the skill was found in. */
  folders: string
  files: number
  hasScripts: boolean
  specIssues: string
  status: string
  /** What the reasons for the verdict add up to. Empty without own checks. */
  points: number | ''
  /** Why the skill got its verdict, the strongest reason first. */
  reasons: string
  /** SkillSpector's own recommendation, score and severity. */
  recommendation: string
  score: number | ''
  severity: string
  findings: number
  /** Share of the skill SkillSpector inspected, in percent. */
  coverage: number | ''
  /** Files not fully inspected that still need a look. */
  openGaps: number
  topFindings: string
  scannedAt: string
  outdated: boolean
}

const placeText = (p: ReasonPlace | undefined): string => (p?.file ? placeName(p.file, p.line, p.last) : '')

export function toRow(skill: Skill, result: ScanResult | undefined, reviewed: ReviewedHashes = NO_REVIEWS): ExportRow {
  const ok = result?.status === 'ok'
  const verdict = verdictOf(result)
  return {
    name: skill.name,
    description: skill.description,
    agents: skill.agentNames.join('; '),
    scopes: skill.scopes.join('; '),
    plugin: skill.plugin ? `${skill.plugin.name}${skill.plugin.version ? '@' + skill.plugin.version : ''}` : '',
    path: skill.dirPath,
    folders: skill.origins.map((o) => o.path).join('; '),
    files: skill.fileCount,
    hasScripts: skill.hasScripts,
    specIssues: skill.specIssues.map((i) => i.code).join('; '),
    status: securityStatus(result, reviewed),
    points: verdict?.points ?? '',
    reasons: (verdict?.reasons ?? [])
      .map((r) => `${r.kind} ${r.level}${placeText(r.places[0]) && ` (${placeText(r.places[0])})`}`)
      .join(' | '),
    recommendation: ok ? result.recommendation ?? '' : '',
    score: ok && result.score !== undefined ? result.score : '',
    severity: ok ? result.severity ?? '' : '',
    findings: ok ? result.findings.length : 0,
    coverage: ok && result.coveragePercent !== undefined ? result.coveragePercent : '',
    openGaps: ok ? openGaps(result.gaps, reviewed).length : 0,
    topFindings: ok
      ? result.findings
          .slice(0, 5)
          .map((f) => `${f.severity} ${f.ruleId} ${f.pattern}${f.file ? ` (${f.file}${f.line ? ':' + f.line : ''})` : ''}`)
          .join(' | ')
      : result?.error ?? '',
    scannedAt: result?.scannedAt ?? '',
    outdated: isOutdated(skill, result)
  }
}

export function csvEscape(v: unknown): string {
  let s = v === undefined || v === null ? '' : String(v)
  // Prevent formula injection when the CSV is opened in a spreadsheet.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(rows: ExportRow[]): string {
  const headers = Object.keys(rows[0] ?? toRow(placeholderSkill, undefined)) as (keyof ExportRow)[]
  const lines = [headers.join(',')]
  for (const r of rows) lines.push(headers.map((h) => csvEscape(r[h])).join(','))
  return lines.join('\r\n') + '\r\n'
}

function mdCell(v: unknown): string {
  return String(v ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
}

const STATUS_LABEL: Record<string, string> = {
  safe: 'Nothing suspicious',
  unverified: 'Not fully inspected',
  caution: 'Caution',
  danger: 'Do not install',
  error: 'Error',
  'not-scanned': 'Not scanned'
}

const KIND_LABEL: Partial<Record<ReasonKind, string>> = {
  ai: 'looks like an attack to the AI model',
  'ai-whole': 'resembles harmful skills as a whole to the AI model'
}

/** The words of the app. */
const LEVEL_LABEL: Record<CheckLevel, string> = { proof: 'Clear sign', strong: 'Strong sign', weak: 'Weak sign' }

export function toMarkdown(
  skills: Skill[],
  results: Record<string, ScanResult | undefined>,
  generatedAt: string,
  reviewed: ReviewedHashes = NO_REVIEWS
): string {
  const rows = skills.map((s) => toRow(s, results[s.id], reviewed))
  const count = (st: string): number => rows.filter((r) => r.status === st).length
  const out: string[] = []
  out.push('# SkillManager report', '')
  out.push(`Generated: ${generatedAt}  `)
  out.push(
    `Skills: ${rows.length} · Nothing suspicious: ${count('safe')} · Not fully inspected: ${count('unverified')} · Caution: ${count('caution')} · Do not install: ${count('danger')} · Errors: ${count('error')} · Not scanned: ${count('not-scanned')}`,
    ''
  )
  out.push('| Skill | Agents | Verdict | Points | SkillSpector score | Findings | Coverage | Path |', '|---|---|---|---|---|---|---|---|')
  for (const r of rows) {
    const coverage = r.coverage === '' ? '' : `${r.coverage}%${r.openGaps ? ` (${r.openGaps} open)` : ''}`
    out.push(
      `| ${mdCell(r.name)} | ${mdCell(r.agents)} | ${STATUS_LABEL[r.status] ?? r.status}${r.outdated ? ' (outdated)' : ''} | ${r.points} | ${r.score} | ${r.findings} | ${coverage} | \`${mdCell(r.path)}\` |`
    )
  }
  const withReasons = skills.filter((s) => (verdictOf(results[s.id])?.reasons.length ?? 0) > 0)
  if (withReasons.length) {
    out.push('', '## Reasons', '')
    out.push('From 3 points on, a skill is marked "Caution". "Do not install" needs one clear sign or two strong signs.', '')
    for (const s of withReasons) {
      const v = verdictOf(results[s.id])!
      out.push(`### ${s.name}: ${STATUS_LABEL[securityStatus(results[s.id], reviewed)]} (${v.points} points)`, '')
      for (const r of v.reasons) {
        for (const p of r.places) {
          const by = p.source === 'skillspector' ? ` (SkillSpector ${p.ruleId} ${p.text})` : ''
          out.push(`- **${LEVEL_LABEL[r.level]}** ${KIND_LABEL[r.kind] ?? r.kind.replace(/-/g, ' ')}${p.file ? `, \`${placeText(p)}\`` : ''}${by}`)
        }
      }
      out.push('')
    }
  }
  const withFindings = skills.filter((s) => (results[s.id]?.findings.length ?? 0) > 0)
  if (withFindings.length) {
    out.push('', '## Findings of SkillSpector', '')
    for (const s of withFindings) {
      const r = results[s.id]!
      out.push(`### ${s.name} (score ${r.score ?? '–'})`, '')
      for (const f of r.findings) {
        const where = f.file ? ` — \`${f.file}${f.line ? ':' + f.line : ''}\`` : ''
        out.push(`- **${f.severity}** ${f.ruleId} ${f.pattern} (${f.category})${where}`)
      }
      out.push('')
    }
  }
  const withGaps = skills.filter((s) => openGaps(results[s.id]?.gaps, reviewed).length > 0)
  if (withGaps.length) {
    out.push('', '## Files not fully inspected', '')
    out.push('Nobody could read these files completely, so they need a look by a person.', '')
    for (const s of withGaps) {
      out.push(`### ${s.name}`, '')
      for (const g of openGaps(results[s.id]?.gaps, reviewed)) {
        const signals = g.signals.length ? ` — checks: ${g.signals.join(', ')}` : ''
        out.push(`- \`${g.file}\` (${g.weight}, ${g.reasons.map((r) => r.code).join(', ') || g.outcome})${signals}`)
      }
      out.push('')
    }
  }
  out.push('', '_Findings and scores by NVIDIA SkillSpector, verdicts by SkillManager. SkillManager is not affiliated with NVIDIA._', '')
  return out.join('\n')
}

export function toJson(
  skills: Skill[],
  results: Record<string, ScanResult | undefined>,
  generatedAt: string,
  reviewed: ReviewedHashes = NO_REVIEWS
): string {
  return JSON.stringify(
    {
      generator: 'SkillManager',
      generatedAt,
      skills: skills.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        path: s.dirPath,
        realPath: s.realPath,
        folders: s.origins.map((o) => o.path),
        agents: s.agentNames,
        scopes: s.scopes,
        plugin: s.plugin ?? null,
        files: s.fileCount,
        totalBytes: s.totalBytes,
        hasScripts: s.hasScripts,
        specIssues: s.specIssues,
        fingerprint: s.fingerprint,
        status: securityStatus(results[s.id], reviewed),
        verdict: verdictOf(results[s.id]) ?? null,
        reviewedFiles: (results[s.id]?.gaps ?? []).filter((g) => g.sha256 && reviewed.has(g.sha256)).map((g) => g.file),
        scan: results[s.id] ?? null,
        scanOutdated: isOutdated(s, results[s.id])
      }))
    },
    null,
    2
  )
}

export function exportContent(
  format: ExportFormat,
  skills: Skill[],
  results: Record<string, ScanResult | undefined>,
  generatedAt = new Date().toISOString(),
  reviewed: ReviewedHashes = NO_REVIEWS
): string {
  switch (format) {
    case 'csv':
      return toCsv(skills.map((s) => toRow(s, results[s.id], reviewed)))
    case 'markdown':
      return toMarkdown(skills, results, generatedAt, reviewed)
    case 'json':
    default:
      return toJson(skills, results, generatedAt, reviewed)
  }
}

export const EXPORT_EXTENSIONS: Record<ExportFormat, string> = { json: 'json', csv: 'csv', markdown: 'md' }

const placeholderSkill: Skill = {
  id: '',
  name: '',
  description: '',
  dirPath: '',
  realPath: '',
  skillFile: '',
  origins: [],
  agentIds: [],
  agentNames: [],
  scopes: [],
  frontmatter: {},
  allowedTools: [],
  body: '',
  bodyTruncated: false,
  files: [],
  fileCount: 0,
  totalBytes: 0,
  filesTruncated: false,
  hasScripts: false,
  modifiedAt: 0,
  fingerprint: '',
  specIssues: []
}
