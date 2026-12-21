import fs from 'node:fs/promises'
import type { DiscoveryResult, Skill, SkillLocation } from '@shared/types'
import { mapLimit } from '../util/limit'
import { mergeOrigin, readSkill } from './skill'
import { findSkillDirs } from './walk'

export interface DiscoverOptions {
  concurrency?: number
}

/** Searches all enabled locations and returns the merged list of skills. */
export async function discoverSkills(
  locations: SkillLocation[],
  opts: DiscoverOptions = {}
): Promise<DiscoveryResult> {
  const started = Date.now()
  const outLocations: SkillLocation[] = []
  const found: { dir: string; manifest: string; viaSymlink: boolean; location: SkillLocation }[] = []

  for (const loc of locations) {
    const result: SkillLocation = { ...loc, exists: false, skillCount: 0 }
    outLocations.push(result)
    try {
      const st = await fs.stat(loc.path)
      result.exists = st.isDirectory()
    } catch {
      result.exists = false
    }
    if (!loc.enabled || !result.exists) continue
    try {
      const walk = await findSkillDirs(loc.path, { excludeChildren: loc.excludeChildren })
      result.skillCount = walk.skills.length
      if (walk.truncated) result.error = 'truncated'
      for (const s of walk.skills) found.push({ ...s, location: loc })
    } catch (err) {
      result.error = err instanceof Error ? err.message : String(err)
    }
  }

  const read = await mapLimit(found, opts.concurrency ?? 16, async (f) => {
    try {
      return await readSkill(f.dir, f.manifest, f.location, f.viaSymlink)
    } catch {
      return undefined
    }
  })

  // A skill reached through several links is one skill.
  const byReal = new Map<string, Skill>()
  for (const skill of read) {
    if (!skill) continue
    const existing = byReal.get(skill.realPath)
    if (existing) mergeOrigin(existing, skill)
    else byReal.set(skill.realPath, skill)
  }

  // Copies with the same name and the same content (for example one per
  // agent) are one skill too. The copy with the smallest real path is the
  // primary one, so the id does not depend on the order of the locations.
  const byContent = new Map<string, Skill>()
  const merged: Skill[] = []
  for (const skill of [...byReal.values()].sort((a, b) => a.realPath.localeCompare(b.realPath))) {
    const key = skill.filesTruncated ? undefined : `${skill.name}\0${skill.fingerprint}`
    const existing = key ? byContent.get(key) : undefined
    if (existing) {
      mergeOrigin(existing, skill)
      continue
    }
    if (key) byContent.set(key, skill)
    merged.push(skill)
  }

  const skills = merged.sort(
    (a, b) => a.name.localeCompare(b.name) || a.realPath.localeCompare(b.realPath)
  )
  return {
    skills,
    locations: outLocations,
    durationMs: Date.now() - started,
    discoveredAt: new Date().toISOString()
  }
}
