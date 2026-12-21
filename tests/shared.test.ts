import { describe, expect, it } from 'vitest'
import { csvEscape, exportContent, toCsv, toRow } from '../src/shared/export'
import {
  EMPTY_FILTER,
  activeFilterCount,
  duplicateNames,
  facetCounts,
  filterSkills,
  isOutdated,
  securityStatus,
  sortSkills,
  type FilterContext
} from '../src/shared/filters'
import { createSkillSearch } from '../src/shared/search'
import { DEFAULT_SETTINGS, applySettingsPatch, normalizeSettings } from '../src/shared/settings'
import { validateSkillSpec } from '../src/shared/spec'
import type { Finding, ScanResult, Skill } from '../src/shared/types'

function skill(name: string, extra: Partial<Skill> = {}): Skill {
  return {
    id: name,
    name,
    description: `${name} description`,
    dirPath: `/s/${name}`,
    realPath: `/s/${name}`,
    skillFile: `/s/${name}/SKILL.md`,
    origins: [],
    agentIds: ['claude-code'],
    agentNames: ['Claude Code'],
    scopes: ['user'],
    frontmatter: {},
    allowedTools: [],
    body: '',
    bodyTruncated: false,
    files: [],
    fileCount: 1,
    totalBytes: 100,
    filesTruncated: false,
    hasScripts: false,
    modifiedAt: 1,
    fingerprint: 'fp',
    specIssues: [],
    ...extra
  }
}

function finding(severity: Finding['severity'], category = 'Data Exfiltration'): Finding {
  return { ruleId: 'E1', category, pattern: 'p', severity, confidence: 0.9, tags: [], occurrences: [] }
}

function result(id: string, extra: Partial<ScanResult> = {}): ScanResult {
  return {
    skillId: id,
    target: '',
    fingerprint: 'fp',
    scannedAt: '2026-01-01T00:00:00Z',
    durationMs: 1,
    mode: 'static',
    status: 'ok',
    exitCode: 0,
    findings: [],
    suppressedCount: 0,
    recommendation: 'SAFE',
    score: 0,
    ...extra
  }
}

const skills = [
  skill('alpha', { hasScripts: true, modifiedAt: 5, totalBytes: 50 }),
  skill('beta', { agentIds: ['codex'], agentNames: ['OpenAI Codex'], scopes: ['user'], totalBytes: 500 }),
  skill('gamma', {
    scopes: ['plugin'],
    plugin: { name: 'tools', manifestPath: '' },
    specIssues: [{ code: 'name-mismatch' }],
    fingerprint: 'new'
  }),
  skill('Alpha', { id: 'alpha-2', realPath: '/other/alpha' }),
  skill('delta')
]
const results: Record<string, ScanResult> = {
  alpha: result('alpha', { recommendation: 'DO_NOT_INSTALL', score: 90, findings: [finding('CRITICAL', 'Dangerous Code Execution')] }),
  beta: result('beta', { recommendation: 'CAUTION', score: 30, findings: [finding('HIGH')] }),
  gamma: result('gamma', { recommendation: 'SAFE', score: 5, findings: [finding('LOW')], fingerprint: 'old' }),
  'alpha-2': result('alpha-2', { status: 'error', error: 'boom', recommendation: undefined })
}
const ctx = (searchHits: Set<string> | null = null): FilterContext => ({
  results,
  duplicates: duplicateNames(skills),
  searchHits
})
const names = (list: Skill[]): string[] => list.map((s) => s.id)

describe('filters', () => {
  it('derives security status and outdated scans', () => {
    expect(securityStatus(undefined)).toBe('not-scanned')
    expect(securityStatus(results.alpha)).toBe('danger')
    expect(securityStatus(results.beta)).toBe('caution')
    expect(securityStatus(results.gamma)).toBe('safe')
    expect(securityStatus(results['alpha-2'])).toBe('error')
    expect(isOutdated(skills[2], results.gamma)).toBe(true)
    expect(isOutdated(skills[0], results.alpha)).toBe(false)
  })

  it('filters by agent, scope, plugin and status', () => {
    expect(names(filterSkills(skills, { ...EMPTY_FILTER, agents: ['codex'] }, ctx()))).toEqual(['beta'])
    expect(names(filterSkills(skills, { ...EMPTY_FILTER, scopes: ['plugin'] }, ctx()))).toEqual(['gamma'])
    expect(names(filterSkills(skills, { ...EMPTY_FILTER, plugins: ['tools'] }, ctx()))).toEqual(['gamma'])
    expect(names(filterSkills(skills, { ...EMPTY_FILTER, statuses: ['not-scanned', 'error'] }, ctx()))).toEqual([
      'alpha-2',
      'delta'
    ])
  })

  it('filters by severity, score and category', () => {
    expect(names(filterSkills(skills, { ...EMPTY_FILTER, minSeverity: 'HIGH' }, ctx()))).toEqual(['alpha', 'beta'])
    expect(names(filterSkills(skills, { ...EMPTY_FILTER, minScore: 50 }, ctx()))).toEqual(['alpha'])
    expect(
      names(filterSkills(skills, { ...EMPTY_FILTER, categories: ['Dangerous Code Execution'] }, ctx()))
    ).toEqual(['alpha'])
  })

  it('filters by scripts, spec issues, duplicates and outdated scans', () => {
    expect(names(filterSkills(skills, { ...EMPTY_FILTER, hasScripts: 'yes' }, ctx()))).toEqual(['alpha'])
    expect(names(filterSkills(skills, { ...EMPTY_FILTER, specIssues: 'yes' }, ctx()))).toEqual(['gamma'])
    expect(names(filterSkills(skills, { ...EMPTY_FILTER, duplicates: 'yes' }, ctx()))).toEqual(['alpha', 'alpha-2'])
    expect(names(filterSkills(skills, { ...EMPTY_FILTER, outdated: 'yes' }, ctx()))).toEqual(['gamma'])
    expect(names(filterSkills(skills, { ...EMPTY_FILTER, outdated: 'no' }, ctx())).length).toBe(4)
  })

  it('combines filters with the text search', () => {
    expect(names(filterSkills(skills, { ...EMPTY_FILTER, hasScripts: 'no' }, ctx(new Set(['alpha', 'beta']))))).toEqual([
      'beta'
    ])
  })

  it('sorts by risk, size and name', () => {
    expect(names(sortSkills(skills, 'risk', 'desc', results))).toEqual(['alpha', 'beta', 'gamma', 'alpha-2', 'delta'])
    expect(names(sortSkills(skills, 'size', 'desc', results))[0]).toBe('beta')
    expect(names(sortSkills(skills, 'name', 'asc', results)).slice(0, 2).sort()).toEqual(['alpha', 'alpha-2'])
  })

  it('counts facets and active filters', () => {
    const f = facetCounts(skills, results)
    expect(f.agents.get('claude-code')!.count).toBe(4)
    expect(f.statuses.get('not-scanned')).toBe(1)
    expect(f.categories.get('Data Exfiltration')).toBe(2)
    expect(activeFilterCount(EMPTY_FILTER)).toBe(0)
    expect(activeFilterCount({ ...EMPTY_FILTER, agents: ['x'], hasScripts: 'yes' })).toBe(2)
  })
})

describe('search', () => {
  it('finds skills by name prefix, description and body', () => {
    const s = createSkillSearch([
      skill('pdf-tools', { description: 'Fill PDF forms', body: 'Uses pypdf to merge documents' }),
      skill('slides', { description: 'Make presentations' })
    ])
    expect(s.search('')).toBeNull()
    expect(s.search('pdf')).toEqual(['pdf-tools'])
    expect(s.search('presentation')).toEqual(['slides'])
    expect(s.search('merge documents')).toEqual(['pdf-tools'])
    expect(s.search('nothing-like-this')).toEqual([])
  })
})

describe('settings', () => {
  it('fills defaults and clamps values', () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS)
    const s = normalizeSettings({
      language: 'fr',
      theme: 'dark',
      customFolders: ['/a', '/a', 3, ' /b '],
      skillspector: { concurrency: 99, timeoutMinutes: 0, mode: 'llm', provider: 'evil', providerEnv: { lower: 'x', OK_NAME: 'y' } }
    })
    expect(s.language).toBe('system')
    expect(s.theme).toBe('dark')
    expect(s.customFolders).toEqual(['/a', '/b'])
    expect(s.skillspector.concurrency).toBe(8)
    expect(s.skillspector.timeoutMinutes).toBe(1)
    expect(s.skillspector.mode).toBe('llm')
    expect(s.skillspector.provider).toBe(DEFAULT_SETTINGS.skillspector.provider)
    expect(s.skillspector.providerEnv).toEqual({ OK_NAME: 'y' })
  })

  it('applies partial updates', () => {
    const s = applySettingsPatch(DEFAULT_SETTINGS, { theme: 'light', skillspector: { concurrency: 4 } })
    expect(s.theme).toBe('light')
    expect(s.skillspector.concurrency).toBe(4)
    expect(s.skillspector.mode).toBe('static')
  })
})

describe('spec validation', () => {
  it('accepts a valid skill and flags long descriptions', () => {
    expect(validateSkillSpec({ hasFrontmatter: true, data: { name: 'ok-name', description: 'd' }, dirName: 'ok-name' })).toEqual([])
    const long = validateSkillSpec({
      hasFrontmatter: true,
      data: { name: 'ok', description: 'x'.repeat(1025) },
      dirName: 'ok'
    })
    expect(long.map((i) => i.code)).toEqual(['description-too-long'])
    expect(
      validateSkillSpec({ hasFrontmatter: true, data: { name: 'a--b', description: 'd' }, dirName: 'a--b' }).map((i) => i.code)
    ).toEqual(['name-invalid'])
  })
})

describe('export', () => {
  it('escapes CSV and blocks spreadsheet formulas', () => {
    expect(csvEscape('a,b')).toBe('"a,b"')
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""')
    expect(csvEscape('=SUM(A1)')).toBe("'=SUM(A1)")
    const csv = toCsv([toRow(skills[0], results.alpha)])
    expect(csv.split('\r\n')[0]).toContain('name,description,agents')
    expect(csv).toContain('DO_NOT_INSTALL')
  })

  it('writes Markdown and JSON reports', () => {
    const md = exportContent('markdown', skills, results, '2026-01-01')
    expect(md).toContain('# SkillManager report')
    expect(md).toContain('| alpha |')
    expect(md).toContain('**CRITICAL** E1')
    const json = JSON.parse(exportContent('json', skills, results, '2026-01-01'))
    expect(json.skills).toHaveLength(5)
    expect(json.skills.find((s: { name: string }) => s.name === 'gamma').scanOutdated).toBe(true)
  })
})
