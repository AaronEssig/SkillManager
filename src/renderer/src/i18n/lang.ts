export type Lang = 'en' | 'de' | 'fr'

export function resolveLang(setting: string | undefined, locale: string | undefined): Lang {
  if (setting === 'en' || setting === 'de' || setting === 'fr') return setting
  const system = (locale ?? navigator.language ?? 'en').toLowerCase()
  if (system.startsWith('de')) return 'de'
  return system.startsWith('fr') ? 'fr' : 'en'
}
