// Full-text search over skills (name, description, SKILL.md body, paths, plugin).

import MiniSearch from 'minisearch'
import type { Skill } from './types'

interface Doc {
  id: string
  name: string
  description: string
  body: string
  path: string
  plugin: string
  agents: string
  tools: string
}

export interface SkillSearch {
  /** Ids of matching skills, best match first. Empty query → null (no filtering). */
  search(query: string): string[] | null
}

export function createSkillSearch(skills: Skill[]): SkillSearch {
  const ms = new MiniSearch<Doc>({
    fields: ['name', 'description', 'body', 'path', 'plugin', 'agents', 'tools'],
    storeFields: [],
    tokenize: (text) => text.toLowerCase().split(/[\s\-_/\\.,:;()[\]{}"'`|!?<>=+*#@&%$^~]+/u).filter(Boolean),
    searchOptions: {
      boost: { name: 6, description: 3, plugin: 2, tools: 1.5, agents: 1.5, path: 1, body: 1 },
      prefix: true,
      fuzzy: (term) => (term.length > 4 ? 0.15 : false),
      combineWith: 'AND'
    }
  })
  ms.addAll(
    skills.map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      body: s.body,
      path: s.origins.map((o) => o.path).join(' '),
      plugin: s.plugin?.name ?? '',
      agents: s.agentNames.join(' '),
      tools: s.allowedTools.join(' ')
    }))
  )
  return {
    search(query: string): string[] | null {
      const q = query.trim()
      if (!q) return null
      return ms.search(q).map((r) => String(r.id))
    }
  }
}
