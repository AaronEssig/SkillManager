import { useStore } from '../store'
import { de } from './de'
import { en, type MessageKey, type Messages } from './en'
import { fr } from './fr'
import type { Lang } from './lang'

const dictionaries: Record<Lang, Messages> = { en, de, fr }

export { resolveLang, type Lang } from './lang'

export function translate(lang: Lang, key: MessageKey, vars?: Record<string, string | number>): string {
  // "key_one" holds the singular form, used when the count is 1.
  const one = `${key}_one` as MessageKey
  if (vars?.count === 1 && one in en) key = one
  let s = dictionaries[lang][key] ?? en[key] ?? key
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v))
  return s
}

export type T = (key: MessageKey, vars?: Record<string, string | number>) => string

export function useT(): T {
  const lang = useStore((s) => s.lang)
  return (key, vars) => translate(lang, key, vars)
}

export function useLang(): Lang {
  return useStore((s) => s.lang)
}

export type { MessageKey }
