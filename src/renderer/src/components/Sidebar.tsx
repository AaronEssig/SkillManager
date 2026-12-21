import type { ReactElement } from 'react'
import { useT } from '../i18n'
import { useStore, type Page } from '../store'
import { BrandMark, IconOverview, IconRefresh, IconSettings, IconSkills, IconStop } from './Icons'

export function Sidebar(): ReactElement {
  const t = useT()
  const page = useStore((s) => s.page)
  const setPage = useStore((s) => s.setPage)
  const count = useStore((s) => s.discovery?.skills.length)
  const discovering = useStore((s) => s.discovering)
  const discover = useStore((s) => s.discover)

  const nav: { id: Page; label: string; icon: ReactElement; count?: number }[] = [
    { id: 'overview', label: t('nav.overview'), icon: <IconOverview /> },
    { id: 'skills', label: t('nav.skills'), icon: <IconSkills />, count },
    { id: 'settings', label: t('nav.settings'), icon: <IconSettings /> }
  ]

  return (
    <nav className="sidebar" aria-label="Main">
      <div className="brand">
        <BrandMark />
        <span>{t('app.name')}</span>
      </div>
      {nav.map((item) => (
        <button
          key={item.id}
          type="button"
          className="nav-item"
          aria-current={page === item.id ? 'page' : undefined}
          onClick={() => setPage(item.id)}
        >
          {item.icon}
          {item.label}
          {item.count !== undefined && <span className="count">{item.count}</span>}
        </button>
      ))}

      <div className="sidebar-foot">
        <ScanProgress />
        <SkillspectorMini />
        <button type="button" className="btn small ghost" style={{ justifyContent: 'flex-start' }} disabled={discovering} onClick={() => void discover()}>
          <IconRefresh size={14} />
          {discovering ? t('common.rescanning') : t('common.rescan')}
        </button>
      </div>
    </nav>
  )
}

function SkillspectorMini(): ReactElement {
  const t = useT()
  const status = useStore((s) => s.skillspector)
  const checking = useStore((s) => s.checkingSkillspector)
  const setPage = useStore((s) => s.setPage)
  let dot = 'wait'
  let text = t('ss.checking')
  if (!checking && status) {
    dot = status.found ? 'ok' : 'bad'
    text = status.found ? t('ss.ready', { version: status.version ?? '' }) : t('ss.missing')
  }
  return (
    <button
      type="button"
      className="ss-mini"
      style={{ border: 0, background: 'none', padding: 0, textAlign: 'left', cursor: 'pointer' }}
      onClick={() => setPage(status?.found ? 'settings' : 'overview')}
    >
      <span className={`dot ${dot}`} />
      <span>{text}</span>
    </button>
  )
}

function ScanProgress(): ReactElement | null {
  const t = useT()
  const queue = useStore((s) => s.queue)
  const cancel = useStore((s) => s.cancelScans)
  const active = queue.running + queue.queued
  if (!active) return null
  const finished = queue.done + queue.failed + queue.cancelled
  const pct = queue.total ? Math.round((finished / queue.total) * 100) : 0
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} aria-live="polite">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span>{t('scan.progress', { done: finished, total: queue.total })}</span>
        <button type="button" className="btn small ghost icon-only" title={t('scan.cancelAll')} aria-label={t('scan.cancelAll')} onClick={() => void cancel()}>
          <IconStop size={14} />
        </button>
      </div>
      <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <span className="faint">{t('scan.running', { running: queue.running, queued: queue.queued })}</span>
    </div>
  )
}
