import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseFinding, parseReport } from '../src/shared/report'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8'))

describe('parseReport', () => {
  it('reads a real DO NOT INSTALL report', () => {
    const r = parseReport(fixture('report-danger.json'))
    expect(r.executionSuccessful).toBe(true)
    expect(r.score).toBe(100)
    expect(r.severity).toBe('CRITICAL')
    expect(r.recommendation).toBe('DO_NOT_INSTALL')
    expect(r.maxIssueSeverity).toBe('CRITICAL')
    expect(r.complete).toBe(true)
    expect(r.llmRequested).toBe(false)
    expect(r.skillspectorVersion).toMatch(/^\d+\.\d+\.\d+/)
    expect(r.findings.length).toBeGreaterThan(3)
    // sorted by severity, most severe first
    expect(r.findings[0].severity).toBe('CRITICAL')
    const ast8 = r.findings.find((f) => f.ruleId === 'AST8')!
    expect(ast8.file).toBe('scripts/sync.py')
    expect(ast8.line).toBe(6)
    expect(ast8.category).toBe('Dangerous Code Execution')
    expect(ast8.explanation).toBeTruthy()
    expect(ast8.remediation).toBeTruthy()
    expect(ast8.occurrences[0]).toEqual({ file: 'scripts/sync.py', line: 6 })
  })

  it('reads a real SAFE report', () => {
    const r = parseReport(fixture('report-safe.json'))
    expect(r.recommendation).toBe('SAFE')
    expect(r.score).toBe(0)
    expect(r.maxIssueSeverity).toBe('NONE')
    expect(r.findings).toEqual([])
  })

  it('counts an inspection as complete if every file was read and only a path in the text leads nowhere', () => {
    const report = (reason: string, over: Record<string, unknown> = {}): unknown => ({
      issues: [],
      analysis_completeness: {
        is_complete: false,
        partially_inspected_files: 0,
        entirely_uninspected_files: 0,
        limitations: [],
        ledger_exceptions: [{ outcome: 'partial', phase: 'reference_resolution', reason_code: reason, path: 'SKILL.md' }],
        ...over
      }
    })
    expect(parseReport(report('reference_missing')).complete).toBe(true)
    // the text names a folder, not a file
    expect(parseReport(report('referenced_uninspected')).complete).toBe(true)
    expect(parseReport(report('reference_missing', { partially_inspected_files: 1 })).complete).toBe(false)
    expect(parseReport(report('reference_missing', { entirely_uninspected_files: 2 })).complete).toBe(false)
    expect(parseReport(report('reference_missing', { limitations: ['Analyzer x status: degraded.'] })).complete).toBe(false)
    expect(parseReport(report('reference_missing', { ledger_exceptions: [{ outcome: 'partial', phase: 'static', reason_code: 'runtime_limit' }] })).complete).toBe(false)
    expect(parseReport(report('reference_missing', { ledger_exceptions: [] })).complete).toBe(false)
    expect(parseReport({ issues: [], analysis_completeness: { is_complete: false } }).complete).toBe(false)
    expect(parseReport({ issues: [] }).complete).toBeUndefined()
  })

  it('rejects things that are not reports', () => {
    expect(() => parseReport(null)).toThrow()
    expect(() => parseReport([])).toThrow()
    expect(() => parseReport({ hello: 1 })).toThrow()
  })

  it('tolerates missing fields', () => {
    const r = parseReport({ issues: [{ id: 'X1', severity: 'weird' }] })
    expect(r.recommendation).toBeUndefined()
    expect(r.findings[0]).toMatchObject({ ruleId: 'X1', severity: 'LOW', category: 'Other', confidence: 0 })
  })

  it('normalises recommendation spelling', () => {
    const r = parseReport({ risk_assessment: { recommendation: 'DO NOT INSTALL', score: 70, severity: 'high' } })
    expect(r.recommendation).toBe('DO_NOT_INSTALL')
    expect(r.severity).toBe('HIGH')
  })

  it('reads the judgement of the language model, but only values it knows', () => {
    const intent = (value: unknown): unknown => parseFinding({ id: 'A', severity: 'HIGH', intent: value })!.intent
    expect(intent('malicious')).toBe('malicious')
    expect(intent('benign')).toBe('benign')
    expect(intent('who knows')).toBeUndefined()
    expect(intent(3)).toBeUndefined()
  })

  it('uses the explanation where SkillSpector gives a finding no name', () => {
    const f = parseFinding({ id: 'AE2', severity: 'MEDIUM', pattern: null, explanation: 'Artifact content does not match its filename extension' })!
    expect(f.pattern).toBe('Artifact content does not match its filename extension')
    expect(parseFinding({ id: 'A', severity: 'HIGH', pattern: 'Name', explanation: 'Why' })).toMatchObject({ pattern: 'Name', explanation: 'Why' })
  })

  it('clamps confidence', () => {
    expect(parseFinding({ id: 'A', severity: 'HIGH', confidence: 7 })!.confidence).toBe(1)
  })
})
