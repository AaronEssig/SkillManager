// Python keeps compiled copies of a skill's modules in __pycache__, next to
// the scripts. They appear as soon as the skill is used once.

import fs from 'node:fs/promises'
import path from 'node:path'

/** What comes with a skill is written at the same time as its scripts. */
const LATER_MS = 60_000
const COPY_NAME = /^(.+?)\.[\w-]+(?:\.opt-[12])?\.pyc$/

/**
 * Whether Python made everything in this folder on this computer, from scripts
 * that are still the same. Nobody can read these copies, and one that came
 * with the skill could do something else than the script next to it.
 *
 * Python writes the date and the size of the script into the copy. A copy with
 * other values, or one that tells Python not to compare them, is not trusted,
 * and neither is one that is as old as the script. The date of the last change
 * to a file comes from the computer, an archive cannot set it.
 */
export async function isOwnPythonCache(folder: string, laterMs = LATER_MS): Promise<boolean> {
  try {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const script = entry.isFile() ? COPY_NAME.exec(entry.name)?.[1] : undefined
      if (!script || !(await isCopyOf(path.join(folder, entry.name), path.join(folder, '..', `${script}.py`), laterMs))) return false
    }
    return true
  } catch {
    return false
  }
}

async function isCopyOf(copy: string, script: string, laterMs: number): Promise<boolean> {
  const [made, source] = await Promise.all([fs.stat(copy), fs.stat(script)])
  const start = Buffer.alloc(16)
  const fh = await fs.open(copy, 'r')
  try {
    if ((await fh.read(start, 0, 16, 0)).bytesRead < 16) return false
  } finally {
    await fh.close()
  }
  return (
    start.toString('latin1', 2, 4) === '\r\n' &&
    start.readUInt32LE(4) === 0 &&
    start.readUInt32LE(8) === Math.floor(source.mtimeMs / 1000) % 2 ** 32 &&
    start.readUInt32LE(12) === source.size % 2 ** 32 &&
    made.ctimeMs - source.ctimeMs >= laterMs
  )
}
