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

  it('clamps confidence', () => {
    expect(parseFinding({ id: 'A', severity: 'HIGH', confidence: 7 })!.confidence).toBe(1)
  })
})
