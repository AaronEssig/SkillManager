// Looks at the files SkillSpector could not inspect completely: weight, own
// checks and a content hash that a review is bound to.

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { contentSignals, gapWeight, type ReportGap } from '@shared/coverage'
import type { CoverageGap, SkillFile } from '@shared/types'

/** Larger files are hashed but not read for the own checks. */
const MAX_CHECK_BYTES = 4 * 1024 * 1024

/** The file inside the skill folder, or undefined if the path leaves it. */
export async function resolveInside(skillDir: string, relPath: string): Promise<string | undefined> {
  const root = await fs.realpath(skillDir)
  const abs = path.resolve(root, ...relPath.split('/'))
  let real: string
  try {
    real = await fs.realpath(abs)
  } catch {
    return undefined
  }
  const rel = path.relative(root, real)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return undefined
  return real
}

export async function hashFile(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** Adds weight, own checks and hash to the gaps of one report. */
export async function assessGaps(skillDir: string, gaps: ReportGap[], files: SkillFile[]): Promise<CoverageGap[]> {
  const info = new Map(files.map((f) => [f.relPath, f]))
  const out: CoverageGap[] = []
  for (const g of gaps) {
    const gap: CoverageGap = { ...g, weight: gapWeight(g.file, info.get(g.file)), signals: [] }
    try {
      const file = await resolveInside(skillDir, g.file)
      const stat = file ? await fs.stat(file) : undefined
      if (!file || !stat?.isFile()) {
        gap.unreadable = true
      } else {
        gap.size = stat.size
        gap.sha256 = await hashFile(file)
        if (stat.size <= MAX_CHECK_BYTES) {
          const buf = await fs.readFile(file)
          // Binary files have nothing for the text checks to find.
          if (!buf.subarray(0, 8192).includes(0)) gap.signals = contentSignals(buf.toString('utf8'), g.file)
        }
      }
    } catch {
      gap.unreadable = true
    }
    out.push(gap)
  }
  return out
}
