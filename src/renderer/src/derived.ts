import { useMemo } from 'react'
import { duplicateNames, filterSkills, isOutdated, sortSkills } from '@shared/filters'
import { createSkillSearch } from '@shared/search'
import type { JobState, Skill } from '@shared/types'
import type { Lang } from './i18n'
import { useStore } from './store'

const LOCALES: Record<Lang, string> = { en: 'en-US', de: 'de-DE', fr: 'fr-FR' }

const EMPTY: Skill[] = []

export function useSkills(): Skill[] {
  return useStore((s) => s.discovery?.skills ?? EMPTY)
}

export function useDuplicates(): Set<string> {
  const skills = useSkills()
  return useMemo(() => duplicateNames(skills), [skills])
}

/** Skills after search, filters and sorting. */
export function useVisibleSkills(): Skill[] {
  const skills = useSkills()
  const results = useStore((s) => s.results)
  const reviewed = useStore((s) => s.reviewed)
  const query = useStore((s) => s.query)
  const filter = useStore((s) => s.filter)
  const sortKey = useStore((s) => s.sortKey)
  const sortDir = useStore((s) => s.sortDir)
  const duplicates = useDuplicates()
  const search = useMemo(() => createSkillSearch(skills), [skills])

  return useMemo(() => {
    const hits = search.search(query)
    const filtered = filterSkills(skills, filter, {
      results,
      duplicates,
      searchHits: hits ? new Set(hits) : null,
      reviewed
    })
    if (hits && sortKey === 'name' && sortDir === 'asc') {
      // With a search and the default sort, show the best matches first.
      const rank = new Map(hits.map((id, i) => [id, i]))
      return [...filtered].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
    }
    return sortSkills(filtered, sortKey, sortDir, results, reviewed)
  }, [skills, results, reviewed, query, filter, sortKey, sortDir, duplicates, search])
}

/** How far the AI model is with the scanned skills, or null if none is used. */
export function useAiProgress(): { scanned: number; answered: number; failed: number } | null {
  const skills = useSkills()
  const results = useStore((s) => s.results)
  const model = useStore((s) => s.aiModel)
  const used = useStore((s) => !!s.settings?.useAiModel && !s.settings.skillspector.coverageGapsAsRisk)
  return useMemo(() => {
    if (!model || !used) return null
    const scanned = skills.filter((s) => results[s.id]?.checks && !isOutdated(s, results[s.id]))
    const answers = scanned.map((s) => results[s.id].ai).filter((ai) => ai?.model === model.id)
    return { scanned: scanned.length, answered: answers.length, failed: answers.filter((ai) => ai?.error).length }
  }, [skills, results, model, used])
}

export function useJobState(skillId: string): JobState | undefined {
  return useStore((s) => s.queue.jobs.find((j) => j.skillId === skillId)?.state)
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function formatDate(ms: number | string, lang: Lang): string {
  const d = typeof ms === 'string' ? new Date(ms) : new Date(ms)
  if (Number.isNaN(d.getTime()) || d.getTime() === 0) return '–'
  return d.toLocaleString(LOCALES[lang], { dateStyle: 'medium', timeStyle: 'short' })
}

export function shortPath(p: string, home: string | undefined): string {
  if (home && (p === home || p.startsWith(home + '/') || p.startsWith(home + '\\'))) {
    return '~' + p.slice(home.length).replace(/\\/g, '/')
  }
  return p
}
