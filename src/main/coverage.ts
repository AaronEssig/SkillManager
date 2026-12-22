// Looks at the files SkillSpector could not inspect completely: weight, own
// checks and a content hash that a review is bound to.

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { contentSignals, gapWeight, type ReportGap } from '@shared/coverage'
import type { CoverageGap, SkillFile } from '@shared/types'
import { inspectSkillFiles } from './discovery/files'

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

interface Identity {
  /** Absolute path, of the archive for a file in an archive. */
  abs: string
  size: number
  /** Number of files, for a folder. */
  files?: number
  sha256?: string
}

/**
 * Size and hash of a file, or of everything in a folder. Of installed packages
 * only the first 50 MB are read, for the rest size and date have to do.
 */
export async function identify(skillDir: string, file: string): Promise<Identity | undefined> {
  const [outer] = file.split('!/', 1)
  const abs = await resolveInside(skillDir, outer)
  const stat = abs ? await fs.stat(abs) : undefined
  if (abs && stat?.isDirectory()) {
    const all = await inspectSkillFiles(abs, { maxFiles: 100_000, maxDepth: 64, skip: new Set() })
    return { abs, size: all.totalBytes, files: all.fileCount, sha256: all.truncated ? undefined : all.fingerprint }
  }
  if (!abs || !stat?.isFile()) return undefined
  const sha256 = await hashFile(abs)
  // Files in an archive share its hash, so their name is part of it as well.
  return { abs, size: stat.size, sha256: outer === file ? sha256 : createHash('sha256').update(sha256 + file.slice(outer.length)).digest('hex') }
}

/** Adds weight, own checks and hash to the gaps of one report. */
export async function assessGaps(skillDir: string, gaps: ReportGap[], files: SkillFile[]): Promise<CoverageGap[]> {
  const info = new Map(files.map((f) => [f.relPath, f]))
  const out: CoverageGap[] = []
  for (const g of gaps) {
    const gap: CoverageGap = { ...g, weight: gapWeight(g.file, info.get(g.file)), signals: [] }
    try {
      const found = await identify(skillDir, g.file)
      if (!found) {
        gap.unreadable = true
      } else {
        const { abs, ...content } = found
        Object.assign(gap, content)
        if (content.files === undefined && !g.file.includes('!/') && content.size <= MAX_CHECK_BYTES) {
          const buf = await fs.readFile(abs)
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
