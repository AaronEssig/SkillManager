import path from 'node:path'
import { providerById } from '@shared/providers'
import type { SkillspectorSettings } from '@shared/types'

/**
 * Environment for a scan process. Static scans get no provider settings.
 * LLM scans get the active provider's settings and secrets only.
 */
export function buildScanEnv(
  base: NodeJS.ProcessEnv,
  settings: SkillspectorSettings,
  secrets: Record<string, string>,
  extraPathDirs: string[] = []
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base }
  env.NO_COLOR = '1'
  env.PYTHONIOENCODING = 'utf-8'
  env.PYTHONUTF8 = '1'

  if (extraPathDirs.length) {
    const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
    const current = (env[key] ?? '').split(path.delimiter).filter(Boolean)
    const merged = [...current]
    for (const d of extraPathDirs) if (!merged.includes(d)) merged.push(d)
    env[key] = merged.join(path.delimiter)
  }

  if (settings.osvDbPath.trim()) env.SKILLSPECTOR_OSV_DB_PATH = settings.osvDbPath.trim()

  if (settings.mode === 'llm') {
    env.SKILLSPECTOR_PROVIDER = settings.provider
    if (settings.model.trim()) env.SKILLSPECTOR_MODEL = settings.model.trim()
    const provider = providerById(settings.provider)
    for (const field of provider?.fields ?? []) {
      const value = field.secret ? secrets[field.env] : settings.providerEnv[field.env]
      if (value && value.trim()) env[field.env] = value.trim()
    }
  }
  return env
}

/**
 * Command-line arguments for one scan. The target comes after "--". With a
 * baseline, the findings it drops are still listed ("suppressed").
 */
export function scanArgs(target: string, mode: SkillspectorSettings['mode'], baseline?: string): string[] {
  return [
    'scan',
    '--format',
    'json',
    ...(mode === 'static' ? ['--no-llm'] : []),
    ...(baseline ? ['--baseline', baseline, '--show-suppressed'] : []),
    '--',
    target
  ]
}
