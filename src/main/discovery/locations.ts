import path from 'node:path'
import { AGENTS, CUSTOM_AGENT_ID, CUSTOM_AGENT_NAME } from '@shared/agents'
import type { Settings, SkillLocation } from '@shared/types'

/** Turns "~/a/b" into an absolute path below `home`. */
export function expandHome(p: string, home: string): string {
  if (p === '~') return home
  if (p.startsWith('~/') || p.startsWith('~\\')) {
    return path.join(home, ...p.slice(2).split(/[\\/]/).filter(Boolean))
  }
  return p
}

/** Turns an absolute path below `home` into "~/…" for display. */
export function shortenHome(p: string, home: string): string {
  const normHome = path.resolve(home)
  const normP = path.resolve(p)
  if (normP === normHome) return '~'
  const rel = path.relative(normHome, normP)
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return '~/' + rel.split(path.sep).join('/')
  }
  return p
}

export function builtinLocationId(agentId: string, globalPath: string): string {
  return `${agentId}:${globalPath}`
}

export function projectLocationId(projectPath: string, agentId: string, rel: string): string {
  return `project:${projectPath}:${agentId}:${rel}`
}

export function customLocationId(folder: string): string {
  return `custom:${folder}`
}

type LocationSettings = Pick<
  Settings,
  'disabledLocations' | 'enabledLocations' | 'customFolders' | 'projectFolders'
>

/** All folders to search, built from the agent registry and the user's settings. */
export function buildLocations(settings: LocationSettings, home: string): SkillLocation[] {
  const out: SkillLocation[] = []
  const seenPaths = new Set<string>()
  const disabled = new Set(settings.disabledLocations)
  const enabled = new Set(settings.enabledLocations)

  const push = (loc: SkillLocation): void => {
    const key = path.resolve(loc.path)
    if (seenPaths.has(key)) return
    seenPaths.add(key)
    out.push(loc)
  }

  for (const agent of AGENTS) {
    for (const g of agent.global) {
      const id = builtinLocationId(agent.id, g)
      const abs = expandHome(g, home)
      push({
        id,
        agentId: agent.id,
        agentName: agent.name,
        scope: agent.scope ?? 'user',
        path: abs,
        displayPath: shortenHome(abs, home),
        enabled: agent.disabledByDefault ? enabled.has(id) : !disabled.has(id),
        excludeChildren: agent.excludeChildren
      })
    }
  }

  for (const project of settings.projectFolders) {
    const projectAbs = path.resolve(expandHome(project, home))
    for (const agent of AGENTS) {
      for (const rel of agent.project) {
        const abs = path.join(projectAbs, ...rel.split('/'))
        const id = projectLocationId(projectAbs, agent.id, rel)
        push({
          id,
          agentId: agent.id,
          agentName: agent.name,
          scope: 'project',
          path: abs,
          displayPath: shortenHome(abs, home),
          enabled: !disabled.has(id),
          projectPath: projectAbs
        })
      }
    }
  }

  for (const folder of settings.customFolders) {
    const abs = path.resolve(expandHome(folder, home))
    const id = customLocationId(abs)
    push({
      id,
      agentId: CUSTOM_AGENT_ID,
      agentName: CUSTOM_AGENT_NAME,
      scope: 'custom',
      path: abs,
      displayPath: shortenHome(abs, home),
      enabled: !disabled.has(id)
    })
  }

  return out
}
