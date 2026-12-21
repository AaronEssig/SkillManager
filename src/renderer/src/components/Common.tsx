import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { useT } from '../i18n'
import { useStore } from '../store'
import { IconChevronDown, IconClose, IconCopy } from './Icons'

/** A button that opens a small menu below it. */
export function MenuButton({
  label,
  icon,
  items,
  disabled,
  className = 'btn'
}: {
  label: string
  icon?: ReactNode
  items: { label: string; onSelect: () => void; disabled?: boolean }[]
  disabled?: boolean
  className?: string
}): ReactElement {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="menu-wrap" ref={ref}>
      <button
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        {icon}
        {label}
        <IconChevronDown size={14} />
      </button>
      {open && (
        <div className="menu" role="menu">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false)
                item.onSelect()
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function Toasts(): ReactElement {
  const toasts = useStore((s) => s.toasts)
  const dismiss = useStore((s) => s.dismissToast)
  const t = useT()
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
          <span>{toast.text}</span>
          <button type="button" aria-label={t('common.close')} onClick={() => dismiss(toast.id)}>
            <IconClose size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}

/** A shell command with a copy button and a one-line explanation. */
export function CommandLine({ label, explain, command }: { label: string; explain: string; command: string }): ReactElement {
  const t = useT()
  const toast = useStore((s) => s.toast)
  return (
    <div className="cmd">
      <div className="cmd-label">{label}</div>
      <div className="cmd-explain">{explain}</div>
      <div className="cmd-line">
        <code>{command}</code>
        <button
          type="button"
          className="btn small"
          onClick={async () => {
            await window.skillManager.copyText(command)
            toast('info', t('common.copied'))
          }}
        >
          <IconCopy size={14} />
          {t('common.copy')}
        </button>
      </div>
    </div>
  )
}

export function ExternalLink({ href, children }: { href: string; children: ReactNode }): ReactElement {
  return (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault()
        void window.skillManager.openExternal(href)
      }}
    >
      {children}
    </a>
  )
}

/** Explains how to install SkillSpector when it is missing. */
export function SkillspectorSetup(): ReactElement | null {
  const t = useT()
  const status = useStore((s) => s.skillspector)
  const checking = useStore((s) => s.checkingSkillspector)
  const check = useStore((s) => s.checkSkillspector)
  if (!status || status.found) return null
  return (
    <section className="setup" aria-labelledby="setup-title">
      <h3 id="setup-title">{t('ss.missing')}</h3>
      <p>{t('ss.missingHint')}</p>
      <CommandLine label={t('ss.installUv')} explain={t('ss.installUvExplain')} command="uv tool install --python 3.13 skillspector" />
      <CommandLine
        label={t('ss.installPipx')}
        explain={t('ss.installPipxExplain')}
        command="pipx install --python python3.13 skillspector"
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginTop: 16 }}>
        <button type="button" className="btn primary" disabled={checking} onClick={() => void check()}>
          {checking ? t('ss.checking') : t('ss.checkAgain')}
        </button>
        <ExternalLink href="https://docs.astral.sh/uv/getting-started/installation/">{t('ss.getUv')}</ExternalLink>
        <ExternalLink href="https://github.com/NVIDIA/SkillSpector">github.com/NVIDIA/SkillSpector</ExternalLink>
      </div>
      {status.error && <p className="faint mono" style={{ marginTop: 12 }}>{status.error}</p>}
    </section>
  )
}
