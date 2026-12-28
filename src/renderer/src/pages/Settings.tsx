import { useEffect, useState, type ReactElement } from 'react'
import type { AiModelError, SecretStatus } from '@shared/api'
import { AGENTS } from '@shared/agents'
import { PROVIDERS, providerById, type ProviderField } from '@shared/providers'
import type { AiModel, LanguageSetting, ScanMode, SkillLocation, ThemeSetting } from '@shared/types'
import { ExternalLink, SkillspectorSetup } from '../components/Common'
import { IconPlus, IconRefresh } from '../components/Icons'
import { shortPath, useAiProgress } from '../derived'
import { useLang, useT, type MessageKey, type T } from '../i18n'
import { useStore } from '../store'

const isBuiltin = (loc: SkillLocation): boolean => !loc.id.startsWith('project:') && !loc.id.startsWith('custom:')

export function Settings(): ReactElement | null {
  const t = useT()
  const settings = useStore((s) => s.settings)
  const appInfo = useStore((s) => s.appInfo)
  if (!settings || !appInfo) return null
  return (
    <div className="page">
      <div className="page-inner settings">
        <h1>{t('settings.title')}</h1>
        <LocationsSection />
        <ScannerSection />
        <AiSection />
        <AppearanceSection />
        <section className="settings-section" aria-labelledby="about-title">
          <h2 id="about-title">{t('settings.about')}</h2>
          <p>
            SkillManager · {t('settings.version', { version: appInfo.version })}
            <br />
            {t('settings.aboutText')}{' '}
            <ExternalLink href="https://github.com/AaronEssig/SkillManager">github.com/AaronEssig/SkillManager</ExternalLink>
          </p>
          <p>{t('ss.about')}</p>
          <p>
            {t('settings.dataDir')} <code>{appInfo.userDataDir}</code>
          </p>
        </section>
      </div>
    </div>
  )
}

function LocationsSection(): ReactElement {
  const t = useT()
  const settings = useStore((s) => s.settings)!
  // A new empty list inside of the selector would render this page again and again.
  const locations = useStore((s) => s.discovery?.locations) ?? []
  const home = useStore((s) => s.appInfo?.homeDir)
  const update = useStore((s) => s.updateSettings)

  const toggle = (loc: SkillLocation): void => {
    const agent = AGENTS.find((a) => a.id === loc.agentId)
    if (isBuiltin(loc) && agent?.disabledByDefault) {
      const list = settings.enabledLocations
      void update({ enabledLocations: loc.enabled ? list.filter((x) => x !== loc.id) : [...list, loc.id] }, true)
    } else {
      const list = settings.disabledLocations
      void update({ disabledLocations: loc.enabled ? [...list, loc.id] : list.filter((x) => x !== loc.id) }, true)
    }
  }

  const addFolder = async (key: 'customFolders' | 'projectFolders'): Promise<void> => {
    const folder = await window.skillManager.pickFolder()
    if (folder && !settings[key].includes(folder)) await update({ [key]: [...settings[key], folder] }, true)
  }
  const removeFolder = (key: 'customFolders' | 'projectFolders', folder: string): void => {
    void update({ [key]: settings[key].filter((x) => x !== folder) }, true)
  }

  const builtin = locations.filter(isBuiltin)
  // Folders that exist (or were switched off) first; missing ones are tucked away.
  const shownBuiltin = builtin.filter((l) => l.exists || !l.enabled)
  const missingBuiltin = builtin.filter((l) => l.enabled && !l.exists)
  const projectLocs = locations.filter((l) => l.id.startsWith('project:'))

  return (
    <section className="settings-section" aria-labelledby="loc-title">
      <h2 id="loc-title">{t('settings.locations')}</h2>
      <p>{t('settings.locationsHint')}</p>

      <h3>{t('settings.builtin')}</h3>
      <LocationTable locations={shownBuiltin} onToggle={toggle} />
      {missingBuiltin.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary className="faint" style={{ cursor: 'pointer', padding: '4px 0' }}>
            {t('settings.notFoundFolders', { count: missingBuiltin.length })}
          </summary>
          <div style={{ marginTop: 6 }}>
            <LocationTable locations={missingBuiltin} onToggle={toggle} />
          </div>
        </details>
      )}

      <h3>{t('settings.projects')}</h3>
      <p>{t('settings.projectsHint')}</p>
      <FolderList
        folders={settings.projectFolders}
        home={home}
        count={(folder) =>
          projectLocs
            .filter((l) => l.projectPath && (l.projectPath === folder || shortPath(l.projectPath, home) === folder || l.projectPath.endsWith(folder)))
            .reduce((n, l) => n + (l.skillCount ?? 0), 0)
        }
        onRemove={(f) => removeFolder('projectFolders', f)}
      />
      <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => void addFolder('projectFolders')}>
        <IconPlus size={14} />
        {t('settings.addProject')}
      </button>

      <h3>{t('settings.custom')}</h3>
      <p>{t('settings.customHint')}</p>
      <FolderList
        folders={settings.customFolders}
        home={home}
        count={(folder) => locations.find((l) => l.id.startsWith('custom:') && (l.path === folder || l.path.endsWith(folder)))?.skillCount ?? 0}
        onRemove={(f) => removeFolder('customFolders', f)}
      />
      <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => void addFolder('customFolders')}>
        <IconPlus size={14} />
        {t('settings.addFolder')}
      </button>
    </section>
  )
}

function LocationTable({ locations, onToggle }: { locations: SkillLocation[]; onToggle: (l: SkillLocation) => void }): ReactElement {
  return (
    <table className="loc-table">
      <tbody>
        {locations.map((loc) => (
          <tr key={loc.id} className={loc.enabled ? '' : 'off'}>
            <td style={{ width: 28 }}>
              <input
                type="checkbox"
                className="check"
                aria-label={`${loc.agentName} ${loc.displayPath}`}
                checked={loc.enabled}
                onChange={() => onToggle(loc)}
              />
            </td>
            <td style={{ width: 200 }} title={AGENTS.find((a) => a.id === loc.agentId)?.note}>
              {loc.agentName}
            </td>
            <td className="path">{loc.displayPath}</td>
            <td className="state">
              <LocationState loc={loc} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function LocationState({ loc }: { loc: SkillLocation }): ReactElement {
  const t = useT()
  if (!loc.enabled) return <>{t('common.off')}</>
  if (loc.error) return <span title={loc.error}>{t('settings.missing')}</span>
  if (!loc.exists) return <>{t('settings.missing')}</>
  return <span style={{ color: loc.skillCount ? 'var(--ink)' : undefined }}>{t('settings.skills', { count: loc.skillCount ?? 0 })}</span>
}

function FolderList({
  folders,
  home,
  count,
  onRemove
}: {
  folders: string[]
  home: string | undefined
  count: (folder: string) => number
  onRemove: (folder: string) => void
}): ReactElement | null {
  const t = useT()
  if (!folders.length) return null
  return (
    <table className="loc-table">
      <tbody>
        {folders.map((f) => (
          <tr key={f}>
            <td className="path">{shortPath(f, home)}</td>
            <td className="state">{t('settings.skills', { count: count(f) })}</td>
            <td style={{ width: 90, textAlign: 'right' }}>
              <button type="button" className="btn small ghost" onClick={() => onRemove(f)}>
                {t('common.remove')}
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** A text input that saves when it loses focus or on Enter. */
function LazyInput({
  id,
  value,
  onCommit,
  placeholder,
  mono,
  type = 'text'
}: {
  id?: string
  value: string
  onCommit: (v: string) => void
  placeholder?: string
  mono?: boolean
  type?: string
}): ReactElement {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = (): void => {
    if (draft !== value) onCommit(draft.trim())
  }
  return (
    <input
      id={id}
      type={type}
      className={`input ${mono ? 'mono' : ''}`}
      value={draft}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
      }}
    />
  )
}

function ScannerSection(): ReactElement {
  const t = useT()
  const settings = useStore((s) => s.settings)!
  const ss = settings.skillspector
  const status = useStore((s) => s.skillspector)
  const checking = useStore((s) => s.checkingSkillspector)
  const check = useStore((s) => s.checkSkillspector)
  const update = useStore((s) => s.updateSettings)
  const clearResults = useStore((s) => s.clearResults)
  const toast = useStore((s) => s.toast)
  const resultCount = useStore((s) => Object.keys(s.results).length)
  const provider = providerById(ss.provider)

  const setMode = (mode: ScanMode): void => void update({ skillspector: { mode } })

  return (
    <section className="settings-section" aria-labelledby="scanner-title">
      <h2 id="scanner-title">{t('settings.scanner')}</h2>
      <p>{t('ss.about')}</p>

      <div className="field">
        <span className="label">{t('ss.title')}</span>
        <div className="control">
          <div className="row-inline">
            <span className={`dot ${checking ? 'wait' : status?.found ? 'ok' : 'bad'}`} />
            <span>
              {checking || !status
                ? t('ss.checking')
                : status.found
                  ? t('ss.ready', { version: status.version ?? '' })
                  : t('ss.missing')}
            </span>
            <button type="button" className="btn small" disabled={checking} onClick={() => void check()}>
              <IconRefresh size={14} />
              {t('ss.checkAgain')}
            </button>
          </div>
          {status?.found && status.path && <small className="mono">{status.path}</small>}
          {status && !status.found && status.searched.length > 0 && (
            <details>
              <summary className="faint" style={{ cursor: 'pointer', fontSize: 12.5 }}>
                {t('ss.searched')}
              </summary>
              <pre className="raw" style={{ marginTop: 6 }}>
                {status.searched.join('\n')}
              </pre>
            </details>
          )}
        </div>
      </div>

      {status && !status.found && (
        <div style={{ margin: '4px 0 12px' }}>
          <SkillspectorSetup />
        </div>
      )}

      <div className="field">
        <label htmlFor="exe">{t('settings.exePath')}</label>
        <div className="control">
          <div className="row-inline">
            <LazyInput id="exe" mono value={ss.executablePath} onCommit={(v) => void update({ skillspector: { executablePath: v } })} />
            <button
              type="button"
              className="btn"
              onClick={async () => {
                const file = await window.skillManager.pickFile()
                if (file) await update({ skillspector: { executablePath: file } })
              }}
            >
              {t('settings.browse')}
            </button>
          </div>
          <small>{t('settings.exePathHint')}</small>
        </div>
      </div>

      <div className="field">
        <span className="label">{t('settings.mode')}</span>
        <div className="control" role="radiogroup" aria-label={t('settings.mode')}>
          <label className="radio-card">
            <input type="radio" name="mode" checked={ss.mode === 'static'} onChange={() => setMode('static')} />
            <span>
              {t('scan.modeStatic')}
              <small>{t('settings.modeStaticHint')}</small>
            </span>
          </label>
          <label className="radio-card">
            <input type="radio" name="mode" checked={ss.mode === 'llm'} onChange={() => setMode('llm')} />
            <span>
              {t('scan.modeLlm')}
              <small>{t('settings.modeLlmHint')}</small>
            </span>
          </label>
        </div>
      </div>

      <div className="field">
        <span className="label">{t('settings.verdict')}</span>
        <div className="control" role="radiogroup" aria-label={t('settings.verdict')}>
          <label className="radio-card">
            <input
              type="radio"
              name="verdict"
              checked={!ss.coverageGapsAsRisk}
              onChange={() => void update({ skillspector: { coverageGapsAsRisk: false } })}
            />
            <span>
              {t('settings.verdictCombined')}
              <small>{t('settings.verdictCombinedHint')}</small>
            </span>
          </label>
          <label className="radio-card">
            <input
              type="radio"
              name="verdict"
              checked={ss.coverageGapsAsRisk}
              onChange={() => void update({ skillspector: { coverageGapsAsRisk: true } })}
            />
            <span>
              {t('settings.verdictSkillspector')}
              <small>{t('settings.verdictSkillspectorHint')}</small>
            </span>
          </label>
          <small>{t('settings.verdictNote')}</small>
        </div>
      </div>

      {ss.mode === 'llm' && (
        <>
          <div className="field">
            <label htmlFor="provider">{t('settings.provider')}</label>
            <div className="control">
              <select id="provider" className="select" value={ss.provider} onChange={(e) => void update({ skillspector: { provider: e.target.value } })}>
                {PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="field">
            <label htmlFor="model">{t('settings.model')}</label>
            <div className="control">
              <LazyInput id="model" mono value={ss.model} onCommit={(v) => void update({ skillspector: { model: v } })} />
              <small>{t('settings.modelHint')}</small>
            </div>
          </div>
          {provider?.fields.map((f) => <ProviderFieldRow key={f.env} field={f} />)}
        </>
      )}

      <div className="field">
        <label htmlFor="osv">{t('settings.osv')}</label>
        <div className="control">
          <div className="row-inline">
            <LazyInput id="osv" mono value={ss.osvDbPath} onCommit={(v) => void update({ skillspector: { osvDbPath: v } })} />
            <button
              type="button"
              className="btn"
              onClick={async () => {
                const folder = await window.skillManager.pickFolder()
                if (folder) await update({ skillspector: { osvDbPath: folder } })
              }}
            >
              {t('settings.browse')}
            </button>
          </div>
          <small>{t('settings.osvHint')}</small>
        </div>
      </div>

      <div className="field">
        <label htmlFor="conc">{t('settings.concurrency')}</label>
        <div className="control">
          <input
            id="conc"
            className="input"
            type="number"
            min={1}
            max={8}
            style={{ width: 90 }}
            value={ss.concurrency}
            onChange={(e) => void update({ skillspector: { concurrency: Number(e.target.value) } })}
          />
        </div>
      </div>

      <div className="field">
        <label htmlFor="timeout">{t('settings.timeout')}</label>
        <div className="control">
          <input
            id="timeout"
            className="input"
            type="number"
            min={1}
            max={120}
            style={{ width: 90 }}
            value={ss.timeoutMinutes}
            onChange={(e) => void update({ skillspector: { timeoutMinutes: Number(e.target.value) } })}
          />
        </div>
      </div>

      <div className="field">
        <span className="label">{t('settings.results')}</span>
        <div className="control">
          <div className="row-inline">
            <button
              type="button"
              className="btn danger"
              disabled={resultCount === 0}
              onClick={async () => {
                await clearResults()
                toast('info', t('settings.resultsCleared'))
              }}
            >
              {t('settings.clearResults')}
            </button>
            <span className="faint">{resultCount}</span>
          </div>
        </div>
      </div>
    </section>
  )
}

function ProviderFieldRow({ field }: { field: ProviderField }): ReactElement {
  const t = useT()
  const settings = useStore((s) => s.settings)!
  const update = useStore((s) => s.updateSettings)
  const toast = useStore((s) => s.toast)
  const [secrets, setSecrets] = useState<SecretStatus | null>(null)
  const [draft, setDraft] = useState('')
  const id = `pf-${field.env}`

  useEffect(() => {
    if (field.secret) void window.skillManager.getSecretStatus().then(setSecrets)
  }, [field.secret])

  if (!field.secret) {
    return (
      <div className="field">
        <label htmlFor={id}>{field.label}</label>
        <div className="control">
          <LazyInput
            id={id}
            mono
            placeholder={field.placeholder}
            value={settings.skillspector.providerEnv[field.env] ?? ''}
            onCommit={(v) => {
              const env = { ...settings.skillspector.providerEnv }
              if (v) env[field.env] = v
              else delete env[field.env]
              void update({ skillspector: { providerEnv: env } })
            }}
          />
          <small className="mono">{field.env}</small>
        </div>
      </div>
    )
  }

  const stored = secrets?.stored[field.env] ?? false
  return (
    <div className="field">
      <label htmlFor={id}>{field.label}</label>
      <div className="control">
        {secrets && !secrets.available ? (
          <small>{t('settings.secretUnavailable')}</small>
        ) : (
          <div className="row-inline">
            <input
              id={id}
              type="password"
              className="input mono"
              autoComplete="off"
              placeholder={stored ? '••••••••' : field.placeholder}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button
              type="button"
              className="btn"
              disabled={!draft.trim()}
              onClick={async () => {
                try {
                  setSecrets(await window.skillManager.setSecret(field.env, draft.trim()))
                  setDraft('')
                } catch (e) {
                  toast('error', e instanceof Error ? e.message : String(e))
                }
              }}
            >
              {t('common.save')}
            </button>
            {stored && (
              <button
                type="button"
                className="btn ghost"
                onClick={async () => setSecrets(await window.skillManager.setSecret(field.env, null))}
              >
                {t('common.remove')}
              </button>
            )}
          </div>
        )}
        <small>
          <span className="mono">{field.env}</span> ·{' '}
          <span className={`secret-state ${stored ? 'ok' : ''}`}>{stored ? t('settings.secretSaved') : t('settings.secretMissing')}</span>
        </small>
      </div>
    </div>
  )
}

const GUIDE = 'https://github.com/AaronEssig/SkillManager/blob/main/ai/'
const MODEL_ERRORS: Record<AiModelError, MessageKey> = {
  'not-a-model': 'settings.aiNotAModel',
  'other-version': 'settings.aiOtherVersion',
  damaged: 'settings.aiDamaged'
}

/** Whether an AI model looks at the skills, and which one. */
function AiSection(): ReactElement {
  const t = useT()
  const lang = useLang()
  const model = useStore((s) => s.aiModel)
  const setAiModel = useStore((s) => s.setAiModel)
  const on = useStore((s) => s.settings!.useAiModel)
  const unused = useStore((s) => s.settings!.skillspector.coverageGapsAsRisk)
  const update = useStore((s) => s.updateSettings)
  const toast = useStore((s) => s.toast)

  const change = async (what: 'choose' | 'remove'): Promise<void> => {
    const error = await setAiModel(what)
    if (error) toast('error', error in MODEL_ERRORS ? t(MODEL_ERRORS[error as AiModelError]) : t('settings.aiUnreadable', { error }))
  }

  return (
    <section className="settings-section" aria-labelledby="ai-title">
      <h2 id="ai-title">{t('settings.ai')}</h2>
      <p>
        {t('settings.aiHint')} <ExternalLink href={GUIDE + (lang === 'de' ? 'README.de.md' : 'README.md')}>{t('settings.aiGuide')}</ExternalLink>
      </p>
      <div className="field">
        <span className="label">{t('settings.aiUse')}</span>
        <div className="control" role="radiogroup" aria-label={t('settings.aiUse')}>
          <label className="radio-card">
            <input type="radio" name="ai" checked={on} onChange={() => void update({ useAiModel: true })} />
            <span>
              {t('settings.aiOn')}
              <small>{t('settings.aiOnHint')}</small>
            </span>
          </label>
          <label className="radio-card">
            <input type="radio" name="ai" checked={!on} onChange={() => void update({ useAiModel: false })} />
            <span>
              {t('settings.aiOff')}
              <small>{t('settings.aiOffHint')}</small>
            </span>
          </label>
        </div>
      </div>
      {on && (
        <div className="field">
          <span className="label">{t('settings.aiFile')}</span>
          <div className="control">
            <div className="row-inline">
              <span className={`dot ${!model ? 'bad' : unused ? '' : 'ok'}`} />
              <span>
                {model
                  ? t(model.own ? 'settings.aiOwn' : 'settings.aiIncluded', {
                      date: new Date(`${model.created}T00:00`).toLocaleDateString(lang, { dateStyle: 'long' })
                    })
                  : t('settings.aiNone')}
              </span>
              <button type="button" className="btn small" onClick={() => void change('choose')}>
                {t('settings.aiChoose')}
              </button>
              {model?.own && (
                <button type="button" className="btn small ghost" onClick={() => void change('remove')}>
                  {t('settings.aiBack')}
                </button>
              )}
            </div>
            {model && <small>{unused ? t('settings.aiUnused') : <AiProgress />}</small>}
            {model && <small>{measured(model, t)}</small>}
          </div>
        </div>
      )}
    </section>
  )
}

/** How many skills the model has looked at. */
function AiProgress(): ReactElement | null {
  const t = useT()
  const progress = useAiProgress()
  if (!progress?.scanned) return null
  const { scanned, answered, failed } = progress
  const state = answered < scanned ? 'settings.aiRunning' : failed ? 'settings.aiFailed' : 'settings.aiDone'
  return <>{t(state, { checked: answered - failed, count: scanned })}</>
}

/** The numbers of skills and no shares: "100%" would promise more than a few dozen skills can prove. */
function measured({ results }: AiModel, t: T): string {
  const [missed, found] = results.missed
  const [harmless, wrong] = results.harmless
  return t('settings.aiMeasured', { missed, found, harmless, wrong })
}

function AppearanceSection(): ReactElement {
  const t = useT()
  const settings = useStore((s) => s.settings)!
  const update = useStore((s) => s.updateSettings)
  const themes: ThemeSetting[] = ['system', 'light', 'dark']
  return (
    <section className="settings-section" aria-labelledby="appearance-title">
      <h2 id="appearance-title">{t('settings.appearance')}</h2>
      <div className="field">
        <span className="label">{t('settings.theme')}</span>
        <div className="control">
          <div className="segmented" role="group" aria-label={t('settings.theme')}>
            {themes.map((th) => (
              <button key={th} type="button" aria-pressed={settings.theme === th} onClick={() => void update({ theme: th })}>
                {t(`settings.theme.${th}`)}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="field">
        <label htmlFor="lang">{t('settings.language')}</label>
        <div className="control">
          <select
            id="lang"
            className="select"
            style={{ width: 220 }}
            value={settings.language}
            onChange={(e) => void update({ language: e.target.value as LanguageSetting })}
          >
            <option value="system">{t('settings.language.system')}</option>
            <option value="en">English</option>
            <option value="de">Deutsch</option>
            <option value="fr">Français</option>
          </select>
        </div>
      </div>
    </section>
  )
}
