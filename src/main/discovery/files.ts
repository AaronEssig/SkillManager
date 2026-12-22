import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { UNLISTED_DIRS } from '@shared/folders'
import type { SkillFile } from '@shared/types'

export const SCRIPT_EXTENSIONS = new Set([
  '.py',
  '.sh',
  '.bash',
  '.zsh',
  '.fish',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.mts',
  '.cts',
  '.rb',
  '.pl',
  '.php',
  '.lua',
  '.go',
  '.rs',
  '.ps1',
  '.psm1',
  '.bat',
  '.cmd',
  '.vbs',
  '.applescript',
  '.jar',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.wasm'
])

/** Executable bits on these are usually an artefact of copying, not a script. */
const DOCUMENT_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.csv',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.pdf',
  '.html',
  '.css',
  '.xml'
])

export interface FileInspection {
  files: SkillFile[]
  fileCount: number
  totalBytes: number
  truncated: boolean
  hasScripts: boolean
  modifiedAt: number
  fingerprint: string
}

export interface InspectOptions {
  maxFiles?: number
  maxDepth?: number
  /** Files larger than this are fingerprinted by size and mtime only. */
  maxHashFileBytes?: number
  /** After this many hashed bytes, remaining files are fingerprinted by size and mtime only. */
  maxHashTotalBytes?: number
  /** Names of folders to leave out. */
  skip?: ReadonlySet<string>
}

interface Entry {
  rel: string
  abs: string
  size: number
  mtimeMs: number
  mode: number
}

/** Lists a skill's files, flags scripts and computes a content fingerprint. */
export async function inspectSkillFiles(dir: string, opts: InspectOptions = {}): Promise<FileInspection> {
  const maxFiles = opts.maxFiles ?? 2000
  const maxDepth = opts.maxDepth ?? 12
  const maxHashFileBytes = opts.maxHashFileBytes ?? 5 * 1024 * 1024
  const maxHashTotalBytes = opts.maxHashTotalBytes ?? 50 * 1024 * 1024
  const skip = opts.skip ?? UNLISTED_DIRS

  const entries: Entry[] = []
  let truncated = false
  let tooDeep = false
  const visited = new Set<string>()

  async function walk(abs: string, rel: string, depth: number): Promise<void> {
    if (truncated) return
    let real: string
    try {
      real = await fs.realpath(abs)
    } catch {
      return
    }
    if (visited.has(real)) return
    visited.add(real)
    let names: string[]
    try {
      names = await fs.readdir(abs)
    } catch {
      return
    }
    names.sort()
    for (const name of names) {
      if (truncated) return
      // The Finder of macOS changes it all the time.
      if (name === '.DS_Store') continue
      const childAbs = path.join(abs, name)
      const childRel = rel ? `${rel}/${name}` : name
      let st
      try {
        st = await fs.stat(childAbs)
      } catch {
        continue
      }
      if (st.isDirectory()) {
        if (skip.has(name)) continue
        if (depth < maxDepth) await walk(childAbs, childRel, depth + 1)
        else tooDeep = true
      } else if (st.isFile()) {
        if (entries.length >= maxFiles) {
          truncated = true
          return
        }
        entries.push({ rel: childRel, abs: childAbs, size: st.size, mtimeMs: st.mtimeMs, mode: st.mode })
      }
    }
  }

  await walk(dir, '', 0)

  const hash = createHash('sha256')
  let hashedBytes = 0
  let totalBytes = 0
  let modifiedAt = 0
  let hasScripts = false
  const files: SkillFile[] = []

  for (const e of entries) {
    totalBytes += e.size
    modifiedAt = Math.max(modifiedAt, e.mtimeMs)
    const isExecutable = process.platform !== 'win32' && (e.mode & 0o111) !== 0
    const ext = path.extname(e.rel).toLowerCase()
    const isScript =
      SCRIPT_EXTENSIONS.has(ext) || (isExecutable && !DOCUMENT_EXTENSIONS.has(ext)) || (await hasShebang(e))
    if (isScript) hasScripts = true
    files.push({ relPath: e.rel, size: e.size, isScript, isExecutable })

    hash.update(e.rel)
    hash.update('\0')
    if (e.size <= maxHashFileBytes && hashedBytes + e.size <= maxHashTotalBytes) {
      try {
        hash.update(await hashFile(e.abs))
        hashedBytes += e.size
      } catch {
        hash.update(`unreadable:${e.size}`)
      }
    } else {
      hash.update(`size:${e.size}:mtime:${Math.floor(e.mtimeMs)}`)
    }
    hash.update('\0')
  }

  return {
    files,
    fileCount: files.length,
    totalBytes,
    truncated: truncated || tooDeep,
    hasScripts,
    modifiedAt,
    fingerprint: hash.digest('hex')
  }
}

async function hasShebang(e: Entry): Promise<boolean> {
  if (path.extname(e.rel) !== '' || e.size < 2) return false
  let fh
  try {
    fh = await fs.open(e.abs, 'r')
    const buf = Buffer.alloc(2)
    await fh.read(buf, 0, 2, 0)
    return buf.toString('latin1') === '#!'
  } catch {
    return false
  } finally {
    await fh?.close()
  }
}

function hashFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256')
    const s = createReadStream(file)
    s.on('data', (chunk) => h.update(chunk))
    s.on('error', reject)
    s.on('end', () => resolve(h.digest('hex')))
  })
}
