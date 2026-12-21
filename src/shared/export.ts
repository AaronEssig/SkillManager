// Report export as JSON, CSV or Markdown.

import { isOutdated, securityStatus } from './filters'
import type { ExportFormat, ScanResult, Skill } from './types'

export interface ExportRow {
  name: string
  description: string
  agents: string
  scopes: string
  plugin: string
  path: string
  files: number
  hasScripts: boolean
  specIssues: string
  status: string
  recommendation: string
  score: number | ''
  severity: string
  findings: number
  topFindings: string
  scannedAt: string
  outdated: boolean
}

export function toRow(skill: Skill, result: ScanResult | undefined): ExportRow {
  const ok = result?.status === 'ok'
  return {
    name: skill.name,
    description: skill.description,
    agents: skill.agentNames.join('; '),
    scopes: skill.scopes.join('; '),
    plugin: skill.plugin ? `${skill.plugin.name}${skill.plugin.version ? '@' + skill.plugin.version : ''}` : '',
    path: skill.dirPath,
    files: skill.fileCount,
    hasScripts: skill.hasScripts,
    specIssues: skill.specIssues.map((i) => i.code).join('; '),
    status: securityStatus(result),
    recommendation: ok ? result.recommendation ?? '' : '',
    score: ok && result.score !== undefined ? result.score : '',
    severity: ok ? result.severity ?? '' : '',
    findings: ok ? result.findings.length : 0,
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

export function toMarkdown(skills: Skill[], results: Record<string, ScanResult | undefined>, generatedAt: string): string {
  const rows = skills.map((s) => toRow(s, results[s.id]))
  const count = (st: string): number => rows.filter((r) => r.status === st).length
  const out: string[] = []
  out.push('# SkillManager report', '')
  out.push(`Generated: ${generatedAt}  `)
  out.push(`Skills: ${rows.length} · Safe: ${count('safe')} · Caution: ${count('caution')} · Do not install: ${count('danger')} · Errors: ${count('error')} · Not scanned: ${count('not-scanned')}`, '')
  out.push('| Skill | Agents | Verdict | Score | Findings | Path |', '|---|---|---|---|---|---|')
  for (const r of rows) {
    out.push(
      `| ${mdCell(r.name)} | ${mdCell(r.agents)} | ${mdCell(r.recommendation || r.status)}${r.outdated ? ' (outdated)' : ''} | ${r.score} | ${r.findings} | \`${mdCell(r.path)}\` |`
    )
  }
  const withFindings = skills.filter((s) => (results[s.id]?.findings.length ?? 0) > 0)
  if (withFindings.length) {
    out.push('', '## Findings', '')
    for (const s of withFindings) {
      const r = results[s.id]!
      out.push(`### ${s.name} — ${r.recommendation ?? r.status} (score ${r.score ?? '–'})`, '')
      for (const f of r.findings) {
        const where = f.file ? ` — \`${f.file}${f.line ? ':' + f.line : ''}\`` : ''
        out.push(`- **${f.severity}** ${f.ruleId} ${f.pattern} (${f.category})${where}`)
      }
      out.push('')
    }
  }
  out.push('', '_Security results produced by NVIDIA SkillSpector. SkillManager is not affiliated with NVIDIA._', '')
  return out.join('\n')
}

export function toJson(skills: Skill[], results: Record<string, ScanResult | undefined>, generatedAt: string): string {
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
        agents: s.agentNames,
        scopes: s.scopes,
        plugin: s.plugin ?? null,
        files: s.fileCount,
        totalBytes: s.totalBytes,
        hasScripts: s.hasScripts,
        specIssues: s.specIssues,
        fingerprint: s.fingerprint,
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
  generatedAt = new Date().toISOString()
): string {
  switch (format) {
    case 'csv':
      return toCsv(skills.map((s) => toRow(s, results[s.id])))
    case 'markdown':
      return toMarkdown(skills, results, generatedAt)
    case 'json':
    default:
      return toJson(skills, results, generatedAt)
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
