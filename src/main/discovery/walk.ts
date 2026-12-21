import fs from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import path from 'node:path'

/** Folders that never contain skills of their own and can be huge. */
export const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '__pycache__',
  '.venv',
  'venv',
  '.tox',
  '.mypy_cache',
  '.pytest_cache',
  '.ruff_cache',
  '.idea',
  '.vscode',
  '.DS_Store'
])

export function isSkillMdName(name: string): boolean {
  return name.toLowerCase() === 'skill.md'
}

export interface FoundSkillDir {
  /** Skill folder as reached from the root (may contain symlinks). */
  dir: string
  /** File name of the manifest, e.g. "SKILL.md" or "skill.md". */
  manifest: string
  /** True if the folder itself or one of the folders on the way is a symlink. */
  viaSymlink: boolean
}

export interface WalkOptions {
  excludeChildren?: string[]
  maxDepth?: number
  maxDirs?: number
  maxSkills?: number
}

export interface WalkResult {
  skills: FoundSkillDir[]
  truncated: boolean
}

interface StackItem {
  dir: string
  depth: number
  viaSymlink: boolean
}

/**
 * Finds skill folders below `root`. A folder that contains a SKILL.md is a
 * skill and is not searched further. Symlinked folders are followed; loops are
 * detected via real paths.
 */
export async function findSkillDirs(root: string, opts: WalkOptions = {}): Promise<WalkResult> {
  const maxDepth = opts.maxDepth ?? 8
  const maxDirs = opts.maxDirs ?? 25000
  const maxSkills = opts.maxSkills ?? 5000
  const exclude = new Set(opts.excludeChildren ?? [])

  const skills: FoundSkillDir[] = []
  const visited = new Set<string>()
  const stack: StackItem[] = [{ dir: root, depth: 0, viaSymlink: false }]
  let dirsSeen = 0
  let truncated = false

  while (stack.length > 0) {
    const item = stack.pop()!
    let real: string
    try {
      real = await fs.realpath(item.dir)
    } catch {
      continue
    }
    if (visited.has(real)) continue
    visited.add(real)
    if (++dirsSeen > maxDirs) {
      truncated = true
      break
    }

    let entries: Dirent[]
    try {
      entries = await fs.readdir(item.dir, { withFileTypes: true })
    } catch {
      continue
    }

    const manifest = await findManifest(item.dir, entries)
    if (manifest) {
      skills.push({ dir: item.dir, manifest, viaSymlink: item.viaSymlink })
      if (skills.length >= maxSkills) {
        truncated = true
        break
      }
      continue
    }
    if (item.depth >= maxDepth) continue

    const children: StackItem[] = []
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue
      if (item.depth === 0 && exclude.has(entry.name)) continue
      const child = path.join(item.dir, entry.name)
      if (entry.isDirectory()) {
        children.push({ dir: child, depth: item.depth + 1, viaSymlink: item.viaSymlink })
      } else if (entry.isSymbolicLink()) {
        try {
          const st = await fs.stat(child)
          if (st.isDirectory()) {
            children.push({ dir: child, depth: item.depth + 1, viaSymlink: true })
          }
        } catch {
          // dangling symlink
        }
      }
    }
    // Reverse so that the stack pops children in alphabetical order.
    children.sort((a, b) => b.dir.localeCompare(a.dir))
    stack.push(...children)
  }

  return { skills, truncated }
}

async function findManifest(dir: string, entries: Dirent[]): Promise<string | undefined> {
  // Prefer the canonical upper-case name if both exist.
  const candidates = entries
    .filter((e) => isSkillMdName(e.name))
    .sort((a, b) => (a.name === 'SKILL.md' ? -1 : b.name === 'SKILL.md' ? 1 : a.name.localeCompare(b.name)))
  for (const e of candidates) {
    if (e.isFile()) return e.name
    if (e.isSymbolicLink()) {
      try {
        const st = await fs.stat(path.join(dir, e.name))
        if (st.isFile()) return e.name
      } catch {
        // dangling
      }
    }
  }
  return undefined
}
