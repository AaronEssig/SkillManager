import { parseReport } from '@shared/report'
import type { ScanMode, ScanResult } from '@shared/types'
import { scanArgs } from './env'
import { runProcess, type RunOutcome } from './process'

export interface ScanRequest {
  exe: string
  skillId: string
  target: string
  fingerprint: string
  mode: ScanMode
  env: NodeJS.ProcessEnv
  timeoutMs: number
  signal?: AbortSignal
  /** Baseline file that keeps AE1 out of the score (coverage mode "separate"). */
  baseline?: string
}

export interface ScanOutput {
  result: ScanResult
  /** Parsed raw JSON report, if SkillSpector produced one. */
  raw?: unknown
  cancelled: boolean
}

/** Runs `skillspector scan` for one skill and turns the outcome into a ScanResult. */
export async function scanSkill(req: ScanRequest): Promise<ScanOutput> {
  const outcome = await runProcess(req.exe, scanArgs(req.target, req.mode, req.baseline), {
    env: req.env,
    timeoutMs: req.timeoutMs,
    signal: req.signal
  })
  return interpretOutcome(outcome, req)
}

/** Extracts the JSON object from stdout, tolerating stray lines around it. */
export function extractJson(stdout: string): unknown {
  const text = stdout.trim()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1))
      } catch {
        return undefined
      }
    }
    return undefined
  }
}

function tail(s: string, lines = 6): string {
  return s
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .slice(-lines)
    .join('\n')
}

export function interpretOutcome(
  outcome: RunOutcome,
  req: Pick<ScanRequest, 'skillId' | 'target' | 'fingerprint' | 'mode' | 'timeoutMs' | 'baseline'>
): ScanOutput {
  const base: ScanResult = {
    skillId: req.skillId,
    target: req.target,
    fingerprint: req.fingerprint,
    scannedAt: new Date().toISOString(),
    durationMs: outcome.durationMs,
    mode: req.mode,
    status: 'error',
    exitCode: outcome.exitCode,
    findings: [],
    suppressedCount: 0
  }

  if (outcome.cancelled) return { result: { ...base, error: 'Cancelled' }, cancelled: true }
  if (outcome.spawnError) {
    return { result: { ...base, error: `Could not start SkillSpector: ${outcome.spawnError}` }, cancelled: false }
  }
  if (outcome.timedOut) {
    const min = Math.round(req.timeoutMs / 60000)
    return { result: { ...base, error: `Scan timed out after ${min} min` }, cancelled: false }
  }

  const raw = extractJson(outcome.stdout)
  let parsed: ReturnType<typeof parseReport> | undefined
  let parseError: string | undefined
  if (raw !== undefined) {
    try {
      parsed = parseReport(raw)
    } catch (e) {
      parseError = e instanceof Error ? e.message : String(e)
    }
  }

  // Exit 0 and 1 come with a valid report; 2 means the scan failed.
  if (parsed && parsed.executionSuccessful && (outcome.exitCode === 0 || outcome.exitCode === 1)) {
    const { executionSuccessful: _e, scannedAtReport, ...rest } = parsed
    return {
      result: {
        ...base,
        ...rest,
        status: 'ok',
        scannedAt: scannedAtReport ?? base.scannedAt,
        coverageMode: req.baseline ? 'separate' : 'risk'
      },
      raw,
      cancelled: false
    }
  }

  const reason =
    tail(outcome.stderr) ||
    parseError ||
    (outcome.stdoutTruncated ? 'Report too large' : '') ||
    (raw === undefined ? 'SkillSpector returned no JSON report' : 'SkillSpector could not complete the scan')
  return {
    result: { ...base, error: `${reason}${outcome.exitCode !== null ? ` (exit ${outcome.exitCode})` : ''}` },
    raw,
    cancelled: false
  }
}

/** True if SkillSpector stopped because it does not know the baseline options (older versions). */
export function baselineUnsupported(out: ScanOutput): boolean {
  return out.result.status === 'error' && /no such option|unrecognized arguments?|unexpected extra/i.test(out.result.error ?? '')
}
