// Reads the files of a skill for SkillManager's own checks. Nothing is run,
// and nothing outside the skill folder is opened.

import fs from 'node:fs/promises'
import path from 'node:path'
import { CHECKS_VERSION, runChecks, type CheckFile } from '@shared/checks'
import { extension } from '@shared/checks/units'
import { isAsset, openedArchives, reportGaps, type ReportGap } from '@shared/coverage'
import type { CheckHit, CoverageGap, OwnChecks, SkillFile } from '@shared/types'
import { assessGaps, resolveInside } from './coverage'
import { isOwnPythonCache } from './python-cache'
import { textsOf } from './text'

export interface CheckLimits {
  /** Larger files are not read. */
  fileBytes: number
  /** After this many bytes the rest of the skill is not read. */
  totalBytes: number
}

const LIMITS: CheckLimits = { fileBytes: 4 * 1024 * 1024, totalBytes: 24 * 1024 * 1024 }

/** A program cannot be read from the outside, other files are no text, too large, or not in the skill folder. */
export type UnreadReason = 'compiled_program' | 'binary_content' | 'too_large' | 'unreadable'

export interface CheckOutcome {
  checks: OwnChecks
  /** Files read from start to end. */
  read: string[]
  unread: { file: string; reason: UnreadReason }[]
}

/** First bytes of programs for Linux and macOS. Those for Windows start with "MZ". */
const PROGRAMS = ['7f454c46', 'cffaedfe', 'cefaedfe', 'feedface', 'feedfacf', 'cafebabe']
/** Names that promise a document or a picture. */
const DOCUMENTS = new Set([
  'md', 'markdown', 'txt', 'rst', 'json', 'yaml', 'yml', 'toml', 'csv', 'xml', 'html', 'css', 'pdf',
  'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'doc', 'docx', 'xls', 'xlsx'
])

/** Enough to tell programs, pictures and archives from text. */
const START_BYTES = 8192

/** The text of a file, or why there is none. */
async function readText(
  skillDir: string,
  file: string,
  maxBytes: number,
  bytesLeft: number
): Promise<{ texts: string[]; size: number } | UnreadReason | 'limit'> {
  try {
    const abs = await resolveInside(skillDir, file)
    const stat = abs ? await fs.stat(abs) : undefined
    if (!abs || !stat?.isFile()) return 'unreadable'
    const start = await startOf(abs)
    if (PROGRAMS.includes(start.toString('hex', 0, 4)) || start.toString('latin1', 0, 2) === 'MZ') return 'compiled_program'
    if (!textsOf(start, file).length) return 'binary_content'
    if (stat.size > maxBytes) return 'too_large'
    if (stat.size > bytesLeft) return 'limit'
    const texts = textsOf(await fs.readFile(abs), file)
    return texts.length ? { texts, size: stat.size } : 'binary_content'
  } catch {
    return 'unreadable'
  }
}

/** Runs the own checks on the given files of a skill. */
export async function checkSkill(skillDir: string, files: readonly string[], limits: CheckLimits = LIMITS): Promise<CheckOutcome> {
  const texts: CheckFile[] = []
  const read: string[] = []
  const unread: CheckOutcome['unread'] = []
  const disguised: CheckHit[] = []
  let total = 0
  let error: string | undefined
  for (const file of files) {
    const found = await readText(skillDir, file, limits.fileBytes, limits.totalBytes - total)
    if (found === 'limit') {
      error = 'limit'
    } else if (typeof found === 'string') {
      unread.push({ file, reason: found })
      if (found === 'compiled_program' && DOCUMENTS.has(extension(file))) disguised.push({ check: 'disguised-program', level: 'proof', file, line: 1, snippet: '' })
    } else {
      total += found.size
      read.push(file)
      for (const text of found.texts) texts.push({ path: file, text })
    }
  }
  const { hits, aboutSecurity } = runChecks(texts)
  return {
    checks: { version: CHECKS_VERSION, files: read.length, hits: [...disguised, ...hits], aboutSecurity, ...(error && { error }) },
    read,
    unread
  }
}

/**
 * The gaps that remain after the own checks. Files they read completely are
 * marked as checked. Files that nobody read are added, even if SkillSpector
 * did not mention them, except for pictures and for archives that it opened.
 */
export async function gapsAfterChecks(skillDir: string, raw: unknown, outcome: CheckOutcome, files: SkillFile[], laterMs?: number): Promise<CoverageGap[]> {
  const gaps = reportGaps(raw)
  const known = new Set([...gaps.map((g) => g.file), ...openedArchives(raw)])
  const unread = outcome.unread
    .filter(({ file, reason }) => !known.has(file) && (reason === 'compiled_program' || !isAsset(file)))
    .map(({ file, reason }): ReportGap => ({ file, outcome: 'skipped', reasons: [{ code: reason, message: '' }], lines: [], mentions: [] }))
  const read = new Set(outcome.read)
  const out = await assessGaps(skillDir, [...gaps, ...unread], files)
  for (const g of out) {
    if (read.has(g.file)) g.checked = true
    if (g.file.endsWith('__pycache__/') && (await isOwnPythonCache(path.join(skillDir, g.file), laterMs))) {
      g.checked = true
      g.reasons = [{ code: 'own_python_cache', message: '' }]
    }
  }
  return out.sort((a, b) => a.file.localeCompare(b.file))
}

async function startOf(file: string): Promise<Buffer> {
  const fh = await fs.open(file, 'r')
  try {
    const buf = Buffer.alloc(START_BYTES)
    return buf.subarray(0, (await fh.read(buf, 0, START_BYTES, 0)).bytesRead)
  } finally {
    await fh.close()
  }
}
