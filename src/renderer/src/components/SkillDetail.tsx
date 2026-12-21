import { useEffect, useState, type ReactElement } from 'react'
import type { FileContent } from '@shared/api'
import { isOutdated } from '@shared/filters'
import type { Finding, ScanResult, Skill } from '@shared/types'
import { formatBytes, formatDate, shortPath, useJobState, useSkills } from '../derived'
import { useLang, useT } from '../i18n'
import { useStore, type DetailTab } from '../store'
import { IconAlert, IconCopy, IconExternal, IconFolder, IconScan, IconShield, IconTrash } from './Icons'
import { Markdown } from './Markdown'
import { StatusPill, VerdictTag } from './Verdict'

const TABS: DetailTab[] = ['overview', 'skillmd', 'files', 'security']

/** Frontmatter keys that already have their own row in the details tab. */
const SHOWN_KEYS = new Set(['name', 'description', 'license', 'allowed-tools', 'version'])

export function SkillDetail(): ReactElement {
  const t = useT()
  const selectedId = useStore((s) => s.selectedId)
  const tab = useStore((s) => s.detailTab)
  const setTab = useStore((s) => s.setDetailTab)
  const skill = useSkills().find((s) => s.id === selectedId)
  const result = useStore((s) => (selectedId ? s.results[selectedId] : undefined))

  if (!skill) {
    return (
      <section className="detail">
        <div className="placeholder">
          <IconShield size={28} />
          <span>{t('skills.pickOne')}</span>
        </div>
      </section>
    )
  }

  const findings = result?.status === 'ok' ? result.findings.length : 0

  return (
    <section className="detail" aria-label={skill.name}>
      <Header skill={skill} result={result} />
      <div className="detail-head" style={{ paddingTop: 0 }}>
        <div className="tabs" role="tablist">
          {TABS.map((id) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              {t(`detail.tab.${id}`)}
              {id === 'files' && <span className="badge">{skill.fileCount}</span>}
              {id === 'security' && findings > 0 && <span className="badge">{findings}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="detail-body" role="tabpanel">
        {tab === 'overview' && <DetailsTab skill={skill} />}
        {tab === 'skillmd' && <SkillMdTab key={skill.id} skill={skill} />}
        {tab === 'files' && <FilesTab key={skill.id} skill={skill} />}
        {tab === 'security' && <SecurityTab key={skill.id} skill={skill} result={result} />}
      </div>
    </section>
  )
}

function Header({ skill, result }: { skill: Skill; result: ScanResult | undefined }): ReactElement {
  const t = useT()
  const home = useStore((s) => s.appInfo?.homeDir)
  const toast = useStore((s) => s.toast)
  const discover = useStore((s) => s.discover)
  const startScans = useStore((s) => s.startScans)
  const ssFound = useStore((s) => s.skillspector?.found ?? false)
  const job = useJobState(skill.id)
  const busy = job === 'queued' || job === 'running'
  const trashable = skill.origins.filter((o) => o.scope !== 'plugin')
  // With several folders the user picks one in the details tab.
  const trashOrigin = trashable.length === 1 ? trashable[0] : undefined

  return (
    <div className="detail-head">
      <div className="detail-title">
        <h2>{skill.name}</h2>
        <StatusPill result={result} job={job} />
      </div>
      <div className="detail-sub mono">{shortPath(skill.realPath, home)}</div>
      <div className="detail-actions">
        <button type="button" className="btn small primary" disabled={!ssFound || busy} onClick={() => void startScans([skill.id])}>
          <IconScan size={14} />
          {result ? t('scan.again') : t('scan.one')}
        </button>
        <button type="button" className="btn small" onClick={() => void window.skillManager.revealSkill(skill.id)}>
          <IconFolder size={14} />
          {t('detail.reveal')}
        </button>
        <button
          type="button"
          className="btn small"
          onClick={async () => {
            const res = await window.skillManager.openSkillFile(skill.id)
            if (res.error) toast('error', res.error)
          }}
        >
          <IconExternal size={14} />
          {t('detail.open')}
        </button>
        <button
          type="button"
          className="btn small"
          onClick={async () => {
            await window.skillManager.copyText(skill.realPath)
            toast('info', t('common.copied'))
          }}
        >
          <IconCopy size={14} />
          {t('detail.copyPath')}
        </button>
        <button
          type="button"
          className="btn small ghost danger"
          disabled={!trashOrigin}
          title={trashOrigin ? undefined : t(trashable.length > 1 ? 'detail.trashPick' : 'detail.trashPlugin')}
          onClick={() => trashOrigin && void trashFolder(skill.id, trashOrigin.path, toast, t, discover)}
        >
          <IconTrash size={14} />
          {t('detail.trash')}
        </button>
      </div>
    </div>
  )
}

type Toast = ReturnType<typeof useStore.getState>['toast']
type T = ReturnType<typeof useT>

async function trashFolder(skillId: string, folder: string, toast: Toast, t: T, discover: () => Promise<void>): Promise<void> {
  const res = await window.skillManager.trashSkill(skillId, folder)
  if (res.error) toast('error', res.error)
  else if (res.trashed) {
    toast('info', t('detail.trashed'))
    await discover()
  }
}

function DetailsTab({ skill }: { skill: Skill }): ReactElement {
  const t = useT()
  const lang = useLang()
  const home = useStore((s) => s.appInfo?.homeDir)
  const toast = useStore((s) => s.toast)
  const discover = useStore((s) => s.discover)
  const severalTrashable = skill.origins.filter((o) => o.scope !== 'plugin').length > 1
  const extra = Object.entries(skill.frontmatter).filter(([k]) => !SHOWN_KEYS.has(k))

  return (
    <>
      <div className="section">
        <h3>{t('detail.description')}</h3>
        <p className="desc">{skill.description || <span className="faint">{t('detail.noDescription')}</span>}</p>
      </div>

      <div className="section">
        <dl className="kv">
          <dt>{t('detail.agents')}</dt>
          <dd>{skill.agentNames.join(', ')}</dd>

          <dt>{t('detail.locations')}</dt>
          <dd>
            <div className="path-list">
              {skill.origins.map((o) => (
                <div key={o.path} className="path-item">
                  <code title={o.path}>{shortPath(o.path, home)}</code>
                  <span className="chip">{t(`scope.${o.scope}`)}</span>
                  {o.isSymlink && <span className="chip">{t('detail.symlink')}</span>}
                  {o.realPath && o.realPath !== skill.realPath && (
                    <span className="chip" title={t('detail.copyHint')}>
                      {t('detail.copy')}
                    </span>
                  )}
                  {severalTrashable && o.scope !== 'plugin' && (
                    <button
                      type="button"
                      className="btn small ghost danger"
                      aria-label={t('detail.trashFolder')}
                      title={t('detail.trashFolder')}
                      onClick={() => void trashFolder(skill.id, o.path, toast, t, discover)}
                    >
                      <IconTrash size={13} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </dd>

          {skill.plugin && (
            <>
              <dt>{t('detail.plugin')}</dt>
              <dd>
                {skill.plugin.name}
                {skill.plugin.version && ` ${skill.plugin.version}`}
                {skill.plugin.marketplace && <span className="faint"> · {skill.plugin.marketplace}</span>}
              </dd>
            </>
          )}

          {skill.license && (
            <>
              <dt>{t('detail.license')}</dt>
              <dd>{skill.license}</dd>
            </>
          )}

          {skill.version && (
            <>
              <dt>{t('detail.version')}</dt>
              <dd>{skill.version}</dd>
            </>
          )}

          {skill.allowedTools.length > 0 && (
            <>
              <dt>{t('detail.allowedTools')}</dt>
              <dd style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {skill.allowedTools.map((tool) => (
                  <code key={tool} className="chip">
                    {tool}
                  </code>
                ))}
              </dd>
            </>
          )}

          <dt>{t('detail.files')}</dt>
          <dd>
            {skill.fileCount}
            {skill.filesTruncated && '+'} · {formatBytes(skill.totalBytes)}
            {skill.hasScripts && <span className="chip" style={{ marginLeft: 8 }}>{t('filters.q.scripts')}</span>}
          </dd>

          <dt>{t('detail.modified')}</dt>
          <dd>{formatDate(skill.modifiedAt, lang)}</dd>
        </dl>
      </div>

      <div className="section">
        <h3>{t('detail.spec')}</h3>
        {skill.specIssues.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            {t('detail.specOk')}
          </p>
        ) : (
          <ul className="spec-list">
            {skill.specIssues.map((i) => (
              <li key={i.code}>
                {t(`spec.${i.code}`)}
                {i.detail && <span className="faint"> ({i.detail})</span>}
              </li>
            ))}
          </ul>
        )}
      </div>

      {extra.length > 0 && (
        <div className="section">
          <h3>{t('detail.frontmatter')}</h3>
          <table className="fm-table">
            <tbody>
              {extra.map(([k, v]) => (
                <tr key={k}>
                  <td className="mono">{k}</td>
                  <td className="mono">{typeof v === 'string' ? v : JSON.stringify(v, null, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

function SkillMdTab({ skill }: { skill: Skill }): ReactElement {
  const t = useT()
  const [raw, setRaw] = useState(false)
  const [source, setSource] = useState<string | null>(null)

  useEffect(() => {
    if (!raw || source !== null) return
    const rel = skill.skillFile.split(/[\\/]/).pop() ?? 'SKILL.md'
    void window.skillManager.readSkillFile(skill.id, rel).then((f) => setSource(f.content))
  }, [raw, source, skill])

  return (
    <>
      <div className="segmented" style={{ marginBottom: 14 }}>
        <button type="button" aria-pressed={!raw} onClick={() => setRaw(false)}>
          {t('detail.rendered')}
        </button>
        <button type="button" aria-pressed={raw} onClick={() => setRaw(true)}>
          {t('detail.raw')}
        </button>
      </div>
      {skill.bodyTruncated && <p className="faint">{t('detail.truncated')}</p>}
      {raw ? <pre className="raw">{source ?? ''}</pre> : <Markdown text={skill.body} />}
    </>
  )
}

function FilesTab({ skill }: { skill: Skill }): ReactElement {
  const t = useT()
  const [selected, setSelected] = useState<string | null>(null)
  const [content, setContent] = useState<FileContent | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!selected) return
    let alive = true
    setContent(null)
    setError(null)
    window.skillManager
      .readSkillFile(skill.id, selected)
      .then((c) => alive && setContent(c))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      alive = false
    }
  }, [selected, skill.id])

  return (
    <div className="files">
      <div className="file-list" role="listbox" aria-label={t('detail.files')}>
        {skill.files.map((f) => (
          <button
            key={f.relPath}
            type="button"
            role="option"
            className="file-row"
            aria-selected={selected === f.relPath}
            onClick={() => setSelected(f.relPath)}
          >
            <code>{f.relPath}</code>
            {f.isScript && <span className="chip">{t('detail.script')}</span>}
            <span className="size">{formatBytes(f.size)}</span>
          </button>
        ))}
      </div>
      <div>
        {!selected && <p className="faint">{t('detail.selectFile')}</p>}
        {error && <p className="notice err">{error}</p>}
        {content?.binary && <p className="faint">{t('detail.binary')}</p>}
        {content && !content.binary && (
          <>
            {content.truncated && <p className="faint">{t('detail.truncated')}</p>}
            <pre className="raw">{content.content}</pre>
          </>
        )}
      </div>
    </div>
  )
}

function SecurityTab({ skill, result }: { skill: Skill; result: ScanResult | undefined }): ReactElement {
  const t = useT()
  const lang = useLang()
  const startScans = useStore((s) => s.startScans)
  const ssFound = useStore((s) => s.skillspector?.found ?? false)
  const job = useJobState(skill.id)
  const [raw, setRaw] = useState<string | null>(null)
  const busy = job === 'queued' || job === 'running'

  if (!result) {
    return (
      <div className="section">
        <VerdictTag result={undefined} />
        <p style={{ marginTop: 16 }}>{t('sec.notScanned')}</p>
        <p className="muted" style={{ maxWidth: '62ch' }}>
          {t('sec.scanHint')}
        </p>
        <button type="button" className="btn primary" disabled={!ssFound || busy} onClick={() => void startScans([skill.id])}>
          <IconScan size={14} />
          {busy ? t(job === 'running' ? 'status.running' : 'status.queued') : t('scan.one')}
        </button>
      </div>
    )
  }

  const mode = result.mode === 'llm' ? t('scan.modeLlm') : t('scan.modeStatic')

  return (
    <>
      <div className="sec-head">
        <VerdictTag result={result} />
        <div className="sec-meta">
          {t('sec.scannedAt', { when: formatDate(result.scannedAt, lang), version: result.skillspectorVersion ?? '?', mode })}
          {result.status === 'ok' && result.severity && (
            <div>
              {t('sec.severity')}: {t(`severity.${result.severity}`)}
            </div>
          )}
        </div>
      </div>

      {isOutdated(skill, result) && (
        <div className="notice">
          <IconAlert />
          <span>{t('sec.outdated')}</span>
        </div>
      )}
      {result.status === 'ok' && result.complete === false && (
        <div className="notice">
          <IconAlert />
          <span>{t('sec.incomplete', { coverage: result.coveragePercent ?? '?' })}</span>
        </div>
      )}
      {result.llmRequested && result.llmError && (
        <div className="notice">
          <IconAlert />
          <span>{t('sec.llmError', { error: result.llmError })}</span>
        </div>
      )}
      {result.status === 'error' && (
        <div className="notice err">
          <IconAlert />
          <div>
            <b>{t('sec.error')}</b>
            {result.error && <pre>{result.error}</pre>}
          </div>
        </div>
      )}

      {result.status === 'ok' && (
        <div className="findings">
          <h3 style={{ fontSize: 14 }}>
            {t('sec.findings')} ({result.findings.length})
          </h3>
          {result.findings.length === 0 && <p className="muted">{t('sec.noFindings')}</p>}
          {result.findings.map((f, i) => (
            <FindingItem key={`${f.ruleId}-${i}`} finding={f} />
          ))}
          {result.suppressedCount > 0 && <p className="faint">{t('sec.suppressed', { count: result.suppressedCount })}</p>}
        </div>
      )}

      <div style={{ marginTop: 20 }}>
        <button
          type="button"
          className="btn small ghost"
          onClick={async () => {
            if (raw !== null) return setRaw(null)
            const report = await window.skillManager.getRawReport(skill.id)
            setRaw(report ? JSON.stringify(report, null, 2) : '{}')
          }}
        >
          {raw !== null ? t('sec.hideRaw') : t('sec.rawReport')}
        </button>
        {raw !== null && (
          <pre className="raw" style={{ marginTop: 8 }}>
            {raw}
          </pre>
        )}
      </div>
    </>
  )
}

function FindingItem({ finding: f }: { finding: Finding }): ReactElement {
  const t = useT()
  const where = f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : f.surface
  return (
    <details className="finding">
      <summary>
        <span className={`sev sev-${f.severity}`}>{t(`severity.${f.severity}`)}</span>
        <span className="ftitle">
          <b>{f.pattern || f.category}</b>
          <span>
            {f.category}
            {where && ` · ${where}`}
          </span>
        </span>
        <span className="rule">{f.ruleId}</span>
      </summary>
      <div className="finding-body">
        {f.finding && f.finding !== f.pattern && <p>{f.finding}</p>}
        {f.explanation && (
          <div>
            <h4>{t('sec.why')}</h4>
            <p>{f.explanation}</p>
          </div>
        )}
        {f.remediation && (
          <div>
            <h4>{t('sec.fix')}</h4>
            <p>{f.remediation}</p>
          </div>
        )}
        {f.snippet && (
          <div>
            <h4>{t('sec.code')}</h4>
            <pre>{f.snippet}</pre>
          </div>
        )}
        <div className="faint" style={{ fontSize: 12 }}>
          {t('sec.confidence')}: {Math.round(f.confidence * 100)}%
          {f.occurrences.length > 1 &&
            ` · ${t('sec.location')}: ${f.occurrences
              .slice(0, 6)
              .map((o) => `${o.file ?? ''}${o.line ? `:${o.line}` : ''}`)
              .join(', ')}`}
        </div>
      </div>
    </details>
  )
}
