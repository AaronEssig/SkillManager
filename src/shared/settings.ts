import { DEFAULT_PROVIDER, providerById } from './providers'
import type { LanguageSetting, Settings, SkillspectorSettings, ThemeSetting } from './types'

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  language: 'system',
  theme: 'system',
  disabledLocations: [],
  enabledLocations: [],
  customFolders: [],
  projectFolders: [],
  useAiModel: true,
  skillspector: {
    executablePath: '',
    mode: 'static',
    provider: DEFAULT_PROVIDER,
    model: '',
    providerEnv: {},
    osvDbPath: '',
    concurrency: 2,
    timeoutMinutes: 20,
    coverageGapsAsRisk: false
  }
}

export type SettingsPatch = Partial<Omit<Settings, 'skillspector' | 'version'>> & {
  skillspector?: Partial<SkillspectorSettings>
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function strList(v: unknown, max = 500): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (const x of v) {
    if (typeof x === 'string' && x.trim() && !out.includes(x.trim())) out.push(x.trim())
    if (out.length >= max) break
  }
  return out
}

function str(v: unknown, fallback: string, max = 4096): string {
  return typeof v === 'string' ? v.slice(0, max) : fallback
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback
}

/** Turns anything (e.g. a settings file from disk) into valid settings. */
export function normalizeSettings(raw: unknown): Settings {
  const d = DEFAULT_SETTINGS
  const r = isObj(raw) ? raw : {}
  const s = isObj(r.skillspector) ? r.skillspector : {}
  const providerEnv: Record<string, string> = {}
  if (isObj(s.providerEnv)) {
    for (const [k, v] of Object.entries(s.providerEnv)) {
      if (/^[A-Z][A-Z0-9_]{0,63}$/.test(k) && typeof v === 'string') providerEnv[k] = v.slice(0, 2048)
    }
  }
  const provider = str(s.provider, d.skillspector.provider, 64)
  return {
    version: 1,
    language: oneOf<LanguageSetting>(r.language, ['system', 'en', 'de', 'fr'], d.language),
    theme: oneOf<ThemeSetting>(r.theme, ['system', 'light', 'dark'], d.theme),
    disabledLocations: strList(r.disabledLocations),
    enabledLocations: strList(r.enabledLocations),
    customFolders: strList(r.customFolders, 100),
    projectFolders: strList(r.projectFolders, 100),
    useAiModel: r.useAiModel !== false,
    skillspector: {
      executablePath: str(s.executablePath, ''),
      mode: oneOf(s.mode, ['static', 'llm'] as const, d.skillspector.mode),
      provider: providerById(provider) ? provider : d.skillspector.provider,
      model: str(s.model, '', 256),
      providerEnv,
      osvDbPath: str(s.osvDbPath, ''),
      concurrency: clampInt(s.concurrency, 1, 8, d.skillspector.concurrency),
      timeoutMinutes: clampInt(s.timeoutMinutes, 1, 120, d.skillspector.timeoutMinutes),
      coverageGapsAsRisk: s.coverageGapsAsRisk === true
    }
  }
}

export function applySettingsPatch(current: Settings, patch: SettingsPatch): Settings {
  return normalizeSettings({
    ...current,
    ...patch,
    skillspector: { ...current.skillspector, ...(patch.skillspector ?? {}) }
  })
}
