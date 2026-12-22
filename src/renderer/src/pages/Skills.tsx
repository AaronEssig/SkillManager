import { useEffect, useRef, type KeyboardEvent, type ReactElement } from 'react'
import { isOutdated, type SortKey } from '@shared/filters'
import type { ExportFormat, Skill } from '@shared/types'
import { verdictOf } from '@shared/verdict'
import { MenuButton } from '../components/Common'
import { FilterPanel } from '../components/FilterPanel'
import { IconDownload, IconScan, IconSearch } from '../components/Icons'
import { SkillDetail } from '../components/SkillDetail'
import { StatusPill } from '../components/Verdict'
import { useDuplicates, useJobState, useSkills, useVisibleSkills } from '../derived'
import { useT, type MessageKey } from '../i18n'
import { useStore } from '../store'

const SORT_KEYS: SortKey[] = ['name', 'risk', 'modified', 'size', 'files', 'agent']

export function Skills(): ReactElement {
  return (
    <div className="main" style={{ height: '100%' }}>
      <Toolbar />
      <div className="skills-layout">
        <FilterPanel />
        <SkillList />
        <SkillDetail />
      </div>
    </div>
  )
}

function Toolbar(): ReactElement {
  const t = useT()
  const query = useStore((s) => s.query)
  const setQuery = useStore((s) => s.setQuery)
  const sortKey = useStore((s) => s.sortKey)
  const sortDir = useStore((s) => s.sortDir)
  const setSort = useStore((s) => s.setSort)
  const checked = useStore((s) => s.checked)
  const startScans = useStore((s) => s.startScans)
  const toast = useStore((s) => s.toast)
  const ssFound = useStore((s) => s.skillspector?.found ?? false)
  const visible = useVisibleSkills()
  const total = useSkills().length
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const targetIds = checked.length ? checked : visible.map((s) => s.id)
  const scanLabel = checked.length
    ? t('scan.selected', { count: checked.length })
    : visible.length < total
      ? t('scan.visible', { count: visible.length })
      : t('scan.all')

  const doExport = async (format: ExportFormat): Promise<void> => {
    const res = await window.skillManager.exportReport(format, targetIds)
    if (res.error) toast('error', res.error)
    else if (res.path) toast('info', t('skills.exported', { path: res.path }))
  }

  return (
    <div className="toolbar">
      <div className="search">
        <IconSearch />
        <input
          ref={searchRef}
          className="input"
          type="search"
          aria-label={t('skills.searchPlaceholder')}
          placeholder={t('skills.searchPlaceholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <label className="sr-only" htmlFor="sort">
        {t('skills.sort')}
      </label>
      <select id="sort" className="select" value={sortKey} onChange={(e) => setSort(e.target.value as SortKey, sortKey === e.target.value ? sortDir : undefined)}>
        {SORT_KEYS.map((k) => (
          <option key={k} value={k}>
            {t(`skills.sort.${k}` as MessageKey)}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="btn icon-only"
        title={t(sortDir === 'asc' ? 'skills.asc' : 'skills.desc')}
        aria-label={t(sortDir === 'asc' ? 'skills.asc' : 'skills.desc')}
        onClick={() => setSort(sortKey, sortDir === 'asc' ? 'desc' : 'asc')}
      >
        {sortDir === 'asc' ? '↑' : '↓'}
      </button>
      <MenuButton
        label={t('skills.export')}
        icon={<IconDownload size={14} />}
        disabled={targetIds.length === 0}
        items={[
          { label: t('skills.exportJson'), onSelect: () => void doExport('json') },
          { label: t('skills.exportCsv'), onSelect: () => void doExport('csv') },
          { label: t('skills.exportMd'), onSelect: () => void doExport('markdown') }
        ]}
      />
      <button
        type="button"
        className="btn primary"
        disabled={!ssFound || targetIds.length === 0}
        title={ssFound ? undefined : t('ss.missing')}
        onClick={() => void startScans(targetIds)}
      >
        <IconScan size={14} />
        {scanLabel}
      </button>
    </div>
  )
}

function SkillList(): ReactElement {
  const t = useT()
  const visible = useVisibleSkills()
  const total = useSkills().length
  const checked = useStore((s) => s.checked)
  const setChecked = useStore((s) => s.setChecked)
  const selectedId = useStore((s) => s.selectedId)
  const select = useStore((s) => s.select)
  const resetFilter = useStore((s) => s.resetFilter)
  const listRef = useRef<HTMLDivElement>(null)
  const duplicates = useDuplicates()

  const allChecked = visible.length > 0 && visible.every((s) => checked.includes(s.id))

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const i = visible.findIndex((s) => s.id === selectedId)
    const next = e.key === 'ArrowDown' ? Math.min(visible.length - 1, i + 1) : Math.max(0, i - 1)
    const id = visible[next]?.id
    if (id) {
      select(id)
      listRef.current?.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' })
    }
  }

  return (
    <section className="list-col" aria-label={t('nav.skills')}>
      <div className="list-head">
        <input
          type="checkbox"
          className="check"
          aria-label={allChecked ? t('skills.selectNone') : t('skills.selectAll')}
          title={allChecked ? t('skills.selectNone') : t('skills.selectAll')}
          checked={allChecked}
          onChange={() => setChecked(allChecked ? [] : visible.map((s) => s.id))}
        />
        <span className="grow">{t('skills.count', { shown: visible.length, total })}</span>
        {checked.length > 0 && (
          <button type="button" className="btn small ghost" onClick={() => setChecked([])}>
            {t('skills.selectNone')} ({checked.length})
          </button>
        )}
      </div>
      <div className="list" role="listbox" aria-label={t('nav.skills')} tabIndex={0} ref={listRef} onKeyDown={onKeyDown}>
        {visible.length === 0 ? (
          <div className="empty">
            <p>{total === 0 ? t('overview.empty') : t('skills.noMatch')}</p>
            {total > 0 && (
              <button type="button" className="btn" onClick={resetFilter}>
                {t('skills.clearFilters')}
              </button>
            )}
          </div>
        ) : (
          visible.map((s) => (
            <Row
              key={s.id}
              skill={s}
              selected={s.id === selectedId}
              checked={checked.includes(s.id)}
              duplicate={duplicates.has(s.name.toLowerCase())}
            />
          ))
        )}
      </div>
    </section>
  )
}

function Row({
  skill,
  selected,
  checked,
  duplicate
}: {
  skill: Skill
  selected: boolean
  checked: boolean
  duplicate: boolean
}): ReactElement {
  const t = useT()
  const result = useStore((s) => s.results[skill.id])
  const select = useStore((s) => s.select)
  const toggleChecked = useStore((s) => s.toggleChecked)
  const job = useJobState(skill.id)
  const outdated = isOutdated(skill, result)
  const verdict = verdictOf(result)
  const reason = verdict && verdict.status !== 'safe' ? verdict.reasons[0] : undefined

  return (
    <div className="row" role="option" aria-selected={selected} data-id={skill.id} onClick={() => select(skill.id)}>
      <input
        type="checkbox"
        className="check"
        aria-label={skill.name}
        checked={checked}
        onClick={(e) => e.stopPropagation()}
        onChange={() => toggleChecked(skill.id)}
      />
      <div className="row-main">
        <div className="row-name">{skill.name}</div>
        <div className="row-desc">{skill.description || t('detail.noDescription')}</div>
        <div className="row-meta">
          {skill.agentNames.slice(0, 3).map((a) => (
            <span key={a} className="chip">
              {a}
            </span>
          ))}
          {skill.agentNames.length > 3 && <span className="chip">+{skill.agentNames.length - 3}</span>}
          {skill.plugin && <span className="chip">{skill.plugin.name}</span>}
          {skill.hasScripts && <span className="chip">{t('filters.q.scripts')}</span>}
          {skill.specIssues.length > 0 && <span className="chip warn">{t('filters.q.spec')}</span>}
          {duplicate && <span className="chip warn">{t('filters.dupes')}</span>}
          {outdated && <span className="chip warn">{t('status.outdated')}</span>}
        </div>
      </div>
      <div className="row-side">
        <StatusPill result={result} job={job} />
        {reason && <span className="row-score">{t(`reason.${reason.kind}`)}</span>}
        {!verdict && result?.status === 'ok' && typeof result.score === 'number' && (
          <span className="row-score">
            {t('sec.score')} {result.score}
          </span>
        )}
      </div>
    </div>
  )
}
