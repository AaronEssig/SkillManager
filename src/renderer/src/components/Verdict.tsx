import type { ReactElement } from 'react'
import { securityStatus } from '@shared/filters'
import type { JobState, ScanResult, SecurityStatus } from '@shared/types'
import { useT } from '../i18n'

/** The inspection tag: the one bold element, used for a skill's verdict. */
export function VerdictTag({ result }: { result: ScanResult | undefined }): ReactElement {
  const t = useT()
  const status = securityStatus(result)
  const showScore = result?.status === 'ok' && typeof result.score === 'number'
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
  if (job === 'queued' || job === 'running') {
    return (
      <span className={`pill ${job === 'running' ? 'running' : ''}`} data-status="not-scanned">
        <span className="dot" />
        {t(job === 'running' ? 'status.running' : 'status.queued')}
      </span>
    )
  }
  const status: SecurityStatus = securityStatus(result)
  return (
    <span className="pill" data-status={status}>
      <span className="dot" />
      {t(`status.${status}`)}
    </span>
  )
}

export const STATUS_ORDER: SecurityStatus[] = ['danger', 'caution', 'error', 'safe', 'not-scanned']
