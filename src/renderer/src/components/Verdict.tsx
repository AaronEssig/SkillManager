import type { ReactElement } from 'react'
import { securityStatus } from '@shared/filters'
import type { JobState, ScanResult, SecurityStatus } from '@shared/types'
import { verdictOf } from '@shared/verdict'
import { useT } from '../i18n'
import { useStore } from '../store'

/** The inspection tag: the one bold element, used for a skill's verdict. */
export function VerdictTag({ result }: { result: ScanResult | undefined }): ReactElement {
  const t = useT()
  const reviewed = useStore((s) => s.reviewed)
  const status = securityStatus(result, reviewed)
  // The score is SkillSpector's. It only belongs here if the verdict is, too.
  const showScore = result?.status === 'ok' && typeof result.score === 'number' && !verdictOf(result)
  return (
    <div className="tag" data-status={status} role="status">
      <span className="tag-label">{t(`status.${status}`)}</span>
      {showScore && (
        <span className="tag-score" title={t('sec.score')}>
          <b>{result.score}</b>
          <span>/100</span>
        </span>
      )}
    </div>
  )
}

/** Small status for lists: the running job wins over the stored verdict. */
export function StatusPill({
  result,
  job
}: {
  result: ScanResult | undefined
  job?: JobState
}): ReactElement {
  const t = useT()
  const reviewed = useStore((s) => s.reviewed)
  if (job === 'queued' || job === 'running') {
    return (
      <span className={`pill ${job === 'running' ? 'running' : ''}`} data-status="not-scanned">
        <span className="dot" />
        {t(job === 'running' ? 'status.running' : 'status.queued')}
      </span>
    )
  }
  const status: SecurityStatus = securityStatus(result, reviewed)
  return (
    <span className="pill" data-status={status}>
      <span className="dot" />
      {t(`status.${status}`)}
    </span>
  )
}

export const STATUS_ORDER: SecurityStatus[] = ['danger', 'caution', 'unverified', 'error', 'safe', 'not-scanned']
