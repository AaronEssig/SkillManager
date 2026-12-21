import { useEffect, type ReactElement } from 'react'
import { Toasts } from './components/Common'
import { Sidebar } from './components/Sidebar'
import { useT } from './i18n'
import { Overview } from './pages/Overview'
import { Settings } from './pages/Settings'
import { Skills } from './pages/Skills'
import { useStore } from './store'

function useTheme(): void {
  const theme = useStore((s) => s.settings?.theme ?? 'system')
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = (): void => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
}

export function App(): ReactElement {
  const t = useT()
  const ready = useStore((s) => s.ready)
  const page = useStore((s) => s.page)
  const lang = useStore((s) => s.lang)
  useTheme()

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  if (!ready) return <div className="loading">{t('common.rescanning')}</div>

  return (
    <div className="app">
      <Sidebar />
      <main className="main">
        {page === 'overview' && <Overview />}
        {page === 'skills' && <Skills />}
        {page === 'settings' && <Settings />}
      </main>
      <Toasts />
    </div>
  )
}
