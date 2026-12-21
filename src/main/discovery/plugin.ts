import fs from 'node:fs/promises'
import path from 'node:path'
import type { PluginInfo } from '@shared/types'

const MANIFEST = path.join('.claude-plugin', 'plugin.json')

/**
 * Looks for a Claude Code plugin manifest (`.claude-plugin/plugin.json`) in the
 * skill folder's parents, up to and including `root`.
 */
export async function findPlugin(skillDir: string, root: string): Promise<PluginInfo | undefined> {
  const absRoot = path.resolve(root)
  let dir = path.dirname(path.resolve(skillDir))
  for (let i = 0; i < 12; i++) {
    const rel = path.relative(absRoot, dir)
    if (rel.startsWith('..') || path.isAbsolute(rel)) return undefined
    const manifestPath = path.join(dir, MANIFEST)
    const info = await readManifest(manifestPath)
    if (info) {
      return { ...info, marketplace: marketplaceFromPath(absRoot, dir) }
    }
    if (dir === absRoot) return undefined
    const parent = path.dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
  return undefined
}

async function readManifest(manifestPath: string): Promise<PluginInfo | undefined> {
  let text: string
  try {
    const st = await fs.stat(manifestPath)
    if (!st.isFile() || st.size > 1024 * 1024) return undefined
    text = await fs.readFile(manifestPath, 'utf8')
  } catch {
    return undefined
  }
  try {
    const json = JSON.parse(text) as Record<string, unknown>
    const name = typeof json.name === 'string' && json.name.trim() ? json.name.trim() : undefined
    if (!name) return undefined
    const version = typeof json.version === 'string' ? json.version : undefined
    let author: string | undefined
    if (typeof json.author === 'string') author = json.author
    else if (json.author && typeof json.author === 'object') {
      const n = (json.author as Record<string, unknown>).name
      if (typeof n === 'string') author = n
    }
    return { name, version, author, manifestPath }
  } catch {
    return undefined
  }
}

/**
 * Claude Code keeps installed plugins in `plugins/cache/<marketplace>/<plugin>/<version>`
 * and marketplace clones in `plugins/marketplaces/<marketplace>/…`.
 */
export function marketplaceFromPath(root: string, pluginDir: string): string | undefined {
  const parts = path.relative(root, pluginDir).split(path.sep).filter(Boolean)
  const cacheIdx = parts.indexOf('cache')
  if (cacheIdx !== -1 && parts.length > cacheIdx + 1) return parts[cacheIdx + 1]
  const mpIdx = parts.indexOf('marketplaces')
  if (mpIdx !== -1 && parts.length > mpIdx + 1) return parts[mpIdx + 1]
  if (path.basename(root) === 'marketplaces' && parts.length > 0) return parts[0]
  return undefined
}
