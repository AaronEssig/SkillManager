// Reads the files of a skill that the AI model looks at. The training tool does
// the same in ai/src/skillmanager_ai/skills.py.

import fs from 'node:fs/promises'
import { order, type TextFile } from '@shared/ai/pieces'
import { resolveInside } from '../coverage'
import { startOf, textsOf } from '../text'

/** Larger files hold data, not text that someone wrote. Of SKILL.md, the start is read. */
const MAX_BYTES = 1_000_000
/** Characters of a skill that are kept in memory. The model reads far less. */
const ENOUGH = 20_000_000

export interface Texts {
  /** In the order in which the model reads them. */
  files: TextFile[]
  /** Some file could not be read: it is too large, no text, or outside of the skill. */
  partial: boolean
}

/** The text of a file as a program would read it, or nothing if it is no text. */
export const decode = (data: Buffer, file: string): string | undefined => textsOf(data, file).at(0)?.replaceAll('\0', '')

export async function readTexts(skillDir: string, paths: readonly string[], enough = ENOUGH): Promise<Texts> {
  const files: TextFile[] = []
  let partial = false
  let size = 0
  for (const i of order(paths)) {
    if (size >= enough) return { files, partial: true }
    const found = await read(skillDir, paths[i]).catch(() => undefined)
    partial ||= !found?.whole
    if (!found?.text) continue
    files.push([paths[i], found.text])
    size += found.text.length
  }
  return { files, partial }
}

async function read(skillDir: string, file: string): Promise<{ text: string; whole: boolean } | undefined> {
  const abs = await resolveInside(skillDir, file)
  const stat = abs ? await fs.stat(abs) : undefined
  if (!abs || !stat?.isFile()) return undefined
  const whole = stat.size <= MAX_BYTES
  // The agent always reads SKILL.md, however large it is.
  if (!whole && file.toLowerCase() !== 'skill.md') return undefined
  const text = decode(await startOf(abs, Math.min(stat.size, MAX_BYTES)), file)
  return text === undefined ? undefined : { text, whole }
}
