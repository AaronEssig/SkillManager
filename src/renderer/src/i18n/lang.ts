export type Lang = 'en' | 'de'

export function resolveLang(setting: string | undefined, locale: string | undefined): Lang {
  if (setting === 'en' || setting === 'de') return setting
  return (locale ?? navigator.language ?? 'en').toLowerCase().startsWith('de') ? 'de' : 'en'
}
