import { useState, type ReactElement } from 'react'
import type { ReviewedHashes } from '@shared/coverage'
import { missedByAi, securityStatus } from '@shared/filters'
import type { ScanResult, Skill } from '@shared/types'
import { placeName, type Reason, type ReasonPlace, type Verdict } from '@shared/verdict'
import { useT, type MessageKey } from '../i18n'
import { useStore } from '../store'

const FIRST_PLACES = 4

function summaryKey(verdict: Verdict, result: ScanResult, reviewed: ReviewedHashes): MessageKey {
  if (verdict.status === 'danger') return 'why.danger'
  if (verdict.status === 'caution') return 'why.caution'
  if (securityStatus(result, reviewed) === 'unverified') return missedByAi(result) ? 'why.noneAi' : 'why.noneUnread'
  if (verdict.reasons.length === 0) return 'why.none'
  return result.checks?.aboutSecurity ? 'why.security' : 'why.weakOnly'
}

/** Why a skill got its verdict: what was found, how much it says, and where. */
export function Reasons({ skill, result, verdict }: { skill: Skill; result: ScanResult; verdict: Verdict }): ReactElement {
  const t = useT()
  const reviewed = useStore((s) => s.reviewed)
  return (
    <section className="reasons" aria-labelledby="reasons-title">
      <h3 id="reasons-title">{t('why.title')}</h3>
      <p className="muted">{t(summaryKey(verdict, result, reviewed))}</p>
      {verdict.reasons.length > 0 && (
        <ul className="reason-list">
          {verdict.reasons.map((r) => (
            <ReasonItem key={r.kind} skill={skill} reason={r} />
          ))}
        </ul>
      )}
    </section>
  )
}

/** Own checks and SkillSpector often point at the same line. It is listed once. */
function byLine(places: ReasonPlace[]): ReasonPlace[][] {
  const lines = new Map<string, ReasonPlace[]>()
  for (const p of places) {
    const key = `${p.file ?? ''}:${p.line ?? ''}`
    lines.set(key, [...(lines.get(key) ?? []), p])
  }
  return [...lines.values()]
}

function ReasonItem({ skill, reason }: { skill: Skill; reason: Reason }): ReactElement {
  const t = useT()
  const [all, setAll] = useState(false)
  const lines = byLine(reason.places)
  const shown = all ? lines : lines.slice(0, FIRST_PLACES)
  const more = lines.length - shown.length
  return (
    <li className="reason" data-level={reason.level}>
      <div className="reason-head">
        <b>{t(`reason.${reason.kind}`)}</b>
        <span className="chip">{t(`why.level.${reason.level}`)}</span>
      </div>
      <p>{t(`reason.${reason.kind}.text`)}</p>
      <ul className="places">
        {shown.map((places, i) => (
          <Place key={i} skill={skill} places={places} />
        ))}
      </ul>
      {more > 0 && (
        <button type="button" className="more" onClick={() => setAll(true)}>
          {t('why.more', { count: more })}
        </button>
      )}
    </li>
  )
}

/** Everything found in one line. */
function Place({ skill, places }: { skill: Skill; places: ReasonPlace[] }): ReactElement {
  const t = useT()
  const showFile = useStore((s) => s.showFile)
  const { file, line, last } = places[0]
  const snippet = places.find((p) => p.snippet)?.snippet
  const where = file && placeName(file, line, last)
  // The list of files has no archives' contents, and nothing from the folder of Git.
  const listed = skill.files.some((f) => f.relPath === file)
  return (
    <li>
      {file && !listed && <span className="place mono">{where}</span>}
      {file && listed && (
        <button type="button" className="place mono" title={t('why.openFile')} onClick={() => showFile(file)}>
          {where}
        </button>
      )}
      {snippet && <code>{snippet}</code>}
      {places
        .filter((p) => p.source === 'skillspector')
        .map((p, i) => (
          <span key={i} className="faint">
            SkillSpector {p.ruleId}
            {p.text && `: ${p.text}`}
          </span>
        ))}
    </li>
  )
}
