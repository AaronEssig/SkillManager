import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { validateSkillSpec } from '@shared/spec'
import type { Skill, SkillLocation, SkillOrigin } from '@shared/types'
import { inspectSkillFiles } from './files'
import { fmString, fmStringList, parseSkillMd } from './frontmatter'
import { findPlugin } from './plugin'

export const MAX_SKILL_MD_BYTES = 1024 * 1024
export const MAX_BODY_CHARS = 200_000

export function skillIdFor(realPath: string): string {
  return createHash('sha1').update(realPath).digest('hex').slice(0, 16)
}

/** Reads one skill folder into a `Skill`. Throws only if the folder vanished. */
export async function readSkill(
  dir: string,
  manifest: string,
  location: SkillLocation,
  viaSymlink: boolean
): Promise<Skill> {
  const realPath = await fs.realpath(dir)
  const skillFile = path.join(dir, manifest)

  let text = ''
  try {
    const fh = await fs.open(skillFile, 'r')
    try {
      const buf = Buffer.alloc(MAX_SKILL_MD_BYTES)
      const { bytesRead } = await fh.read(buf, 0, MAX_SKILL_MD_BYTES, 0)
      text = buf.subarray(0, bytesRead).toString('utf8')
    } finally {
      await fh.close()
    }
  } catch {
    text = ''
  }

  const parsed = parseSkillMd(text)
  const dirName = path.basename(realPath)
  const name = fmString(parsed.data, 'name') || dirName
  const description = fmString(parsed.data, 'description') ?? ''

  let isSymlink = viaSymlink
  try {
    isSymlink = isSymlink || (await fs.lstat(dir)).isSymbolicLink()
  } catch {
    // ignore
  }

  const origin: SkillOrigin = {
    locationId: location.id,
    agentId: location.agentId,
    agentName: location.agentName,
    scope: location.scope,
    path: dir,
    realPath,
    isSymlink,
    projectPath: location.projectPath
  }

  const [inspection, plugin] = await Promise.all([
    inspectSkillFiles(realPath),
    location.scope === 'plugin' ? findPlugin(dir, location.path) : Promise.resolve(undefined)
  ])

  const body = parsed.body.length > MAX_BODY_CHARS ? parsed.body.slice(0, MAX_BODY_CHARS) : parsed.body

  return {
    id: skillIdFor(realPath),
    name,
    description,
    dirPath: dir,
    realPath,
    skillFile,
    origins: [origin],
    agentIds: [location.agentId],
    agentNames: [location.agentName],
    scopes: [location.scope],
    plugin,
    frontmatter: parsed.data,
    license: fmString(parsed.data, 'license'),
    version: fmString(parsed.data, 'version') ?? metadataVersion(parsed.data),
    allowedTools: fmStringList(parsed.data, 'allowed-tools'),
    body,
    bodyTruncated: body.length < parsed.body.length || text.length >= MAX_SKILL_MD_BYTES,
    files: inspection.files,
    fileCount: inspection.fileCount,
    totalBytes: inspection.totalBytes,
    filesTruncated: inspection.truncated,
    hasScripts: inspection.hasScripts,
    modifiedAt: inspection.modifiedAt,
    fingerprint: inspection.fingerprint,
    specIssues: validateSkillSpec({
      hasFrontmatter: parsed.hasFrontmatter,
      frontmatterError: parsed.error,
      data: parsed.data,
      dirName
    })
  }
}

function metadataVersion(data: Record<string, unknown>): string | undefined {
  const meta = data['metadata']
  if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
    const v = (meta as Record<string, unknown>)['version']
    if (typeof v === 'string' || typeof v === 'number') return String(v)
  }
  return undefined
}

/** Adds another origin to a skill reached via several paths. */
export function mergeOrigin(skill: Skill, other: Skill): void {
  for (const origin of other.origins) {
    if (!skill.origins.some((o) => o.path === origin.path)) skill.origins.push(origin)
    if (!skill.agentIds.includes(origin.agentId)) {
      skill.agentIds.push(origin.agentId)
      skill.agentNames.push(origin.agentName)
    }
    if (!skill.scopes.includes(origin.scope)) skill.scopes.push(origin.scope)
  }
  if (!skill.plugin && other.plugin) skill.plugin = other.plugin
  // Prefer a path that is not a symlink as the primary one.
  const direct = skill.origins.find((o) => !o.isSymlink)
  if (direct) skill.dirPath = direct.path
}
