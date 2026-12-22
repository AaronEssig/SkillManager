import { useMemo, useState, type ReactElement } from 'react'
import { activeFilterCount, facetCounts, NO_PLUGIN, type SkillFilter, type TriState } from '@shared/filters'
import { SEVERITIES } from '@shared/report'
import type { SecurityStatus, Severity, SkillScope } from '@shared/types'
import type { ReasonKind } from '@shared/verdict'
import { useSkills } from '../derived'
import { useT, type MessageKey } from '../i18n'
import { useStore } from '../store'
import { STATUS_ORDER } from './Verdict'

const SCOPES: SkillScope[] = ['user', 'project', 'plugin', 'custom']

function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v]
}

function sameSet<T>(a: T[], b: T[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x))
}

export function FilterPanel(): ReactElement {
  const t = useT()
  const skills = useSkills()
  const results = useStore((s) => s.results)
  const reviewed = useStore((s) => s.reviewed)
  const filter = useStore((s) => s.filter)
  const setFilter = useStore((s) => s.setFilter)
  const resetFilter = useStore((s) => s.resetFilter)
  const facets = useMemo(() => facetCounts(skills, results, reviewed), [skills, results, reviewed])
  const active = activeFilterCount(filter)

  const quick: { key: MessageKey; active: boolean; apply: Partial<SkillFilter>; clear: Partial<SkillFilter> }[] = [
    {
      key: 'filters.q.risky',
      active: sameSet(filter.statuses, ['danger', 'caution']),
      apply: { statuses: ['danger', 'caution'] },
      clear: { statuses: [] }
    },
    {
      key: 'filters.q.unverified',
      active: sameSet(filter.statuses, ['unverified']),
      apply: { statuses: ['unverified'] },
      clear: { statuses: [] }
    },
    {
      key: 'filters.q.unscanned',
      active: sameSet(filter.statuses, ['not-scanned']),
      apply: { statuses: ['not-scanned'] },
      clear: { statuses: [] }
    },
    { key: 'filters.q.outdated', active: filter.outdated === 'yes', apply: { outdated: 'yes' }, clear: { outdated: 'any' } },
    { key: 'filters.q.scripts', active: filter.hasScripts === 'yes', apply: { hasScripts: 'yes' }, clear: { hasScripts: 'any' } },
    { key: 'filters.q.spec', active: filter.specIssues === 'yes', apply: { specIssues: 'yes' }, clear: { specIssues: 'any' } },
    { key: 'filters.q.dupes', active: filter.duplicates === 'yes', apply: { duplicates: 'yes' }, clear: { duplicates: 'any' } }
  ]

  const agents = [...facets.agents].sort((a, b) => b[1].count - a[1].count)
  const plugins = [...facets.plugins].filter(([k]) => k !== NO_PLUGIN).sort((a, b) => a[0].localeCompare(b[0]))
  const reasons = [...facets.reasons].sort((a, b) => b[1] - a[1])
  const categories = [...facets.categories].sort((a, b) => b[1] - a[1])

  return (
    <aside className="filters" aria-label={t('filters.title')}>
      <div className="filters-head">
        <h2>{t('filters.title')}</h2>
        {active > 0 && (
          <button type="button" className="btn small ghost" onClick={resetFilter}>
            {t('filters.reset')} ({active})
          </button>
        )}
      </div>

      <div className="fgroup">
        <h3>{t('filters.quick')}</h3>
        <div className="quick">
          {quick.map((q) => (
            <button key={q.key} type="button" aria-pressed={q.active} onClick={() => setFilter(q.active ? q.clear : q.apply)}>
              {t(q.key)}
            </button>
          ))}
        </div>
      </div>

      <div className="fgroup">
        <h3>{t('filters.verdict')}</h3>
        {STATUS_ORDER.map((st: SecurityStatus) => (
          <label key={st} className="opt" data-status={st}>
            <input
              type="checkbox"
              className="check"
              checked={filter.statuses.includes(st)}
              onChange={() => setFilter({ statuses: toggle(filter.statuses, st) })}
            />
            <span className="swatch" />
            <span className="label">{t(`status.${st}`)}</span>
            <span className="n">{facets.statuses.get(st) ?? 0}</span>
          </label>
        ))}
      </div>

      <CheckGroup
        title={t('filters.reasons')}
        options={reasons.map(([kind, n]) => ({ value: kind, label: t(`reason.${kind}`), count: n }))}
        selected={filter.reasons}
        onToggle={(v) => setFilter({ reasons: toggle(filter.reasons, v as ReasonKind) })}
        limit={6}
      />

      <CheckGroup
        title={t('filters.agent')}
        options={agents.map(([id, a]) => ({ value: id, label: a.name, count: a.count }))}
        selected={filter.agents}
        onToggle={(v) => setFilter({ agents: toggle(filter.agents, v) })}
      />

      <CheckGroup
        title={t('filters.scope')}
        options={SCOPES.filter((s) => facets.scopes.has(s)).map((s) => ({
          value: s,
          label: t(`scope.${s}`),
          count: facets.scopes.get(s) ?? 0
        }))}
        selected={filter.scopes}
        onToggle={(v) => setFilter({ scopes: toggle(filter.scopes, v as SkillScope) })}
      />

      {plugins.length > 0 && (
        <CheckGroup
          title={t('filters.plugin')}
          options={[
            { value: NO_PLUGIN, label: t('filters.noPlugin'), count: facets.plugins.get(NO_PLUGIN) ?? 0 },
            ...plugins.map(([name, n]) => ({ value: name, label: name, count: n }))
          ]}
          selected={filter.plugins}
          onToggle={(v) => setFilter({ plugins: toggle(filter.plugins, v) })}
        />
      )}

      <div className="fgroup">
        <h3>
          <label htmlFor="f-sev">{t('filters.severity')}</label>
        </h3>
        <select
          id="f-sev"
          className="select"
          style={{ width: '100%' }}
          value={filter.minSeverity ?? ''}
          onChange={(e) => setFilter({ minSeverity: (e.target.value || null) as Severity | null })}
        >
          <option value="">{t('common.any')}</option>
          {SEVERITIES.map((s) => (
            <option key={s} value={s}>
              {t(`severity.${s}`)}
            </option>
          ))}
        </select>
      </div>

      <div className="fgroup">
        <h3>
          <label htmlFor="f-score">{t('filters.score')}</label>
        </h3>
        <div className="range">
          <input
            id="f-score"
            type="range"
            min={0}
            max={100}
            step={5}
            value={filter.minScore}
            onChange={(e) => setFilter({ minScore: Number(e.target.value) })}
          />
          <output htmlFor="f-score">{filter.minScore || t('common.off')}</output>
        </div>
      </div>

      {categories.length > 0 && (
        <CheckGroup
          title={t('filters.category')}
          options={categories.map(([c, n]) => ({ value: c, label: c, count: n }))}
          selected={filter.categories}
          onToggle={(v) => setFilter({ categories: toggle(filter.categories, v) })}
        />
      )}

      <div className="fgroup">
        <Tri label={t('filters.scripts')} value={filter.hasScripts} onChange={(v) => setFilter({ hasScripts: v })} />
        <Tri label={t('filters.spec')} value={filter.specIssues} onChange={(v) => setFilter({ specIssues: v })} />
        <Tri label={t('filters.dupes')} value={filter.duplicates} onChange={(v) => setFilter({ duplicates: v })} />
        <Tri label={t('filters.outdated')} value={filter.outdated} onChange={(v) => setFilter({ outdated: v })} />
      </div>
    </aside>
  )
}

function CheckGroup({
  title,
  options,
  selected,
  onToggle,
  limit = 8
}: {
  title: string
  options: { value: string; label: string; count: number }[]
  selected: string[]
  onToggle: (v: string) => void
  limit?: number
}): ReactElement | null {
  const t = useT()
  const [all, setAll] = useState(false)
  if (!options.length) return null
  // Selected options stay visible even when the list is collapsed.
  const shown = all ? options : options.filter((o, i) => i < limit || selected.includes(o.value))
  return (
    <div className="fgroup">
      <h3>{title}</h3>
      {shown.map((o) => (
        <label key={o.value} className="opt" title={o.label}>
          <input type="checkbox" className="check" checked={selected.includes(o.value)} onChange={() => onToggle(o.value)} />
          <span className="label">{o.label}</span>
          <span className="n">{o.count}</span>
        </label>
      ))}
      {options.length > limit && (
        <button type="button" className="more" onClick={() => setAll((a) => !a)}>
          {all ? t('filters.less') : t('filters.more', { count: options.length - shown.length })}
        </button>
      )}
    </div>
  )
}

function Tri({ label, value, onChange }: { label: string; value: TriState; onChange: (v: TriState) => void }): ReactElement {
  const t = useT()
  const opts: { v: TriState; key: MessageKey }[] = [
    { v: 'any', key: 'common.any' },
    { v: 'yes', key: 'common.yes' },
    { v: 'no', key: 'common.no' }
  ]
  return (
    <div className="tri" role="group" aria-label={label}>
      <span>{label}</span>
      <span className="segmented">
        {opts.map((o) => (
          <button key={o.v} type="button" aria-pressed={value === o.v} onClick={() => onChange(o.v)}>
            {t(o.key)}
          </button>
        ))}
      </span>
    </div>
  )
}
