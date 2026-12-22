import { useMemo, type ReactElement } from 'react'
import { isRiskyGap, openGaps } from '@shared/coverage'
import { isOutdated, securityStatus, sortSkills } from '@shared/filters'
import type { SecurityStatus } from '@shared/types'
import { verdictOf } from '@shared/verdict'
import { SkillspectorSetup } from '../components/Common'
import { IconScan } from '../components/Icons'
import { STATUS_ORDER, StatusPill } from '../components/Verdict'
import { useDuplicates, useSkills } from '../derived'
import { useT } from '../i18n'
import { useStore } from '../store'

export function Overview(): ReactElement {
  const t = useT()
  const skills = useSkills()
  const results = useStore((s) => s.results)
  const reviewed = useStore((s) => s.reviewed)
  const locations = useStore((s) => s.discovery?.locations)
  const discovery = useStore((s) => s.discovery)
  const showSkills = useStore((s) => s.showSkills)
  const select = useStore((s) => s.select)
  const startScans = useStore((s) => s.startScans)
  const ssFound = useStore((s) => s.skillspector?.found ?? false)
  const busy = useStore((s) => s.queue.running + s.queue.queued > 0)
  const duplicates = useDuplicates()

  const stats = useMemo(() => {
    const byStatus = new Map<SecurityStatus, number>()
    const agents = new Map<string, { name: string; count: number; flagged: number }>()
    let outdated = 0
    let spec = 0
    const unscanned: string[] = []
    for (const s of skills) {
      const r = results[s.id]
      const st = securityStatus(r, reviewed)
      byStatus.set(st, (byStatus.get(st) ?? 0) + 1)
      if (st === 'not-scanned') unscanned.push(s.id)
      if (isOutdated(s, r)) outdated++
      if (s.specIssues.length) spec++
      s.agentIds.forEach((id, i) => {
        const a = agents.get(id) ?? { name: s.agentNames[i] ?? id, count: 0, flagged: 0 }
        a.count++
        if (st === 'danger' || st === 'caution') a.flagged++
        agents.set(id, a)
      })
    }
    const flagged = skills.filter((s) => {
      const st = securityStatus(results[s.id], reviewed)
      return st === 'danger' || st === 'caution'
    })
    const attention = sortSkills(flagged, 'risk', 'desc', results, reviewed)
    return {
      byStatus,
      agents: [...agents].sort((a, b) => b[1].count - a[1].count),
      outdated,
      spec,
      dupes: duplicates.size,
      unscanned,
      attention
    }
  }, [skills, results, reviewed, duplicates])

  const usedLocations = locations?.filter((l) => (l.skillCount ?? 0) > 0).length ?? 0

  if (discovery && skills.length === 0) {
    return (
      <div className="page">
        <div className="page-inner">
          <header className="ov-head">
            <h1>{t('overview.title')}</h1>
            <p>{t('overview.empty')}</p>
          </header>
          <div style={{ marginTop: 20 }}>
            <SkillspectorSetup />
          </div>
        </div>
      </div>
    )
  }

  const openSkill = (id: string): void => {
    showSkills({})
    select(id, 'security')
  }

  return (
    <div className="page">
      <div className="page-inner">
        <header className="ov-head">
          <h1>{t('overview.title')}</h1>
          <p>
            {discovery
              ? t('overview.summary', {
                  skills: t('n.skills', { count: skills.length }),
                  agents: t('n.agents', { count: stats.agents.length }),
                  locations: t('n.folders', { count: usedLocations })
                })
              : t('common.rescanning')}
          </p>
        </header>

        {!ssFound && (
          <div style={{ marginTop: 24 }}>
            <SkillspectorSetup />
          </div>
        )}

        <section className="ledger" aria-labelledby="verdicts-title">
          <div className="ledger-head">
            <h2 id="verdicts-title">{t('overview.verdicts')}</h2>
            <button
              type="button"
              className="btn"
              disabled={!ssFound || busy || stats.unscanned.length === 0}
              onClick={() => void startScans(stats.unscanned)}
            >
              {t('scan.unscanned')}
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={!ssFound || busy || skills.length === 0}
              onClick={() => void startScans(skills.map((s) => s.id))}
            >
              <IconScan size={14} />
              {t('scan.all')}
            </button>
          </div>
          <div className="ledger-bar">
            {STATUS_ORDER.map((st) => {
              const n = stats.byStatus.get(st) ?? 0
              if (!n) return null
              return (
                <button
                  key={st}
                  type="button"
                  data-status={st}
                  style={{ flexGrow: n }}
                  title={`${t(`status.${st}`)}: ${n}`}
                  aria-label={`${t(`status.${st}`)}: ${n}`}
                  onClick={() => showSkills({ statuses: [st] })}
                />
              )
            })}
          </div>
          <div className="legend">
            {STATUS_ORDER.map((st) => (
              <button key={st} type="button" data-status={st} onClick={() => showSkills({ statuses: [st] })}>
                <span className="swatch" />
                {t(`status.${st}`)}
                <b>{stats.byStatus.get(st) ?? 0}</b>
              </button>
            ))}
          </div>
        </section>

        <div className="ov-grid">
          <section className="panel" aria-labelledby="attention-title">
            <h2 id="attention-title">{t('overview.attention')}</h2>
            {stats.attention.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>{t('overview.attentionEmpty')}</p>
            ) : (
              <div>
                {stats.attention.slice(0, 8).map((s) => {
                  const r = results[s.id]
                  const reason = verdictOf(r)?.reasons[0]
                  const top = r?.findings[0]
                  const hidden = openGaps(r?.gaps, reviewed).find(isRiskyGap)
                  return (
                    <button key={s.id} type="button" className="attention-row" onClick={() => openSkill(s.id)}>
                      <span style={{ minWidth: 0 }}>
                        <span className="name">{s.name}</span>
                        <span className="sub" style={{ display: 'block' }}>
                          {reason
                            ? `${t(`reason.${reason.kind}`)}${reason.places[0]?.file ? `: ${reason.places[0].file}` : ''}`
                            : hidden && r?.recommendation !== 'DO_NOT_INSTALL'
                              ? t('gap.riskyShort', { file: hidden.file })
                              : top
                              ? `${top.category}: ${top.pattern}`
                              : s.agentNames.join(', ')}
                        </span>
                      </span>
                      <StatusPill result={r} />
                    </button>
                  )
                })}
                {stats.attention.length > 8 && (
                  <button type="button" className="more" onClick={() => showSkills({ statuses: ['danger', 'caution'] })}>
                    {t('overview.show')} {stats.attention.length}
                  </button>
                )}
              </div>
            )}
          </section>

          <section className="panel" aria-labelledby="agents-title">
            <h2 id="agents-title">{t('overview.byAgent')}</h2>
            <table className="agent-table">
              <thead>
                <tr>
                  <th>{t('overview.agent')}</th>
                  <th className="num">{t('overview.count')}</th>
                  <th className="num">{t('overview.flagged')}</th>
                </tr>
              </thead>
              <tbody>
                {stats.agents.map(([id, a]) => (
                  <tr key={id}>
                    <td>
                      <button type="button" onClick={() => showSkills({ agents: [id] })}>
                        {a.name}
                      </button>
                    </td>
                    <td className="num">{a.count}</td>
                    <td className="num" style={{ color: a.flagged ? 'var(--danger)' : undefined }}>
                      {a.flagged || '–'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>

        <div className="hints">
          {stats.unscanned.length > 0 && ssFound && (
            <Hint text={t('overview.notScannedHint', { count: stats.unscanned.length })} onShow={() => showSkills({ statuses: ['not-scanned'] })} />
          )}
          {stats.outdated > 0 && (
            <Hint text={t('overview.outdatedHint', { count: stats.outdated })} onShow={() => showSkills({ outdated: 'yes' })} />
          )}
          {stats.spec > 0 && <Hint text={t('overview.specHint', { count: stats.spec })} onShow={() => showSkills({ specIssues: 'yes' })} />}
          {stats.dupes > 0 && <Hint text={t('overview.dupHint', { count: stats.dupes })} onShow={() => showSkills({ duplicates: 'yes' })} />}
        </div>
      </div>
    </div>
  )
}

function Hint({ text, onShow }: { text: string; onShow: () => void }): ReactElement {
  const t = useT()
  return (
    <div className="hint">
      <span>{text}</span>
      <button type="button" className="btn small" onClick={onShow}>
        {t('overview.show')}
      </button>
    </div>
  )
}
