import fs from 'node:fs/promises'
import path from 'node:path'
import type { SkillspectorStatus } from '@shared/types'
import { runProcess } from './process'

export interface LocateOptions {
  configuredPath?: string
  platform: NodeJS.Platform
  home: string
  env: NodeJS.ProcessEnv
  /** Extra PATH entries, e.g. from the login shell. */
  extraPathDirs?: string[]
  /** Replaceable for tests. */
  probe?: (exe: string) => Promise<{ version?: string; error?: string }>
}

export function executableNames(platform: NodeJS.Platform): string[] {
  return platform === 'win32'
    ? ['skillspector.exe', 'skillspector.cmd', 'skillspector.bat', 'skillspector']
    : ['skillspector']
}

function envPath(env: NodeJS.ProcessEnv): string[] {
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH')
  return (key ? env[key] ?? '' : '').split(path.delimiter).filter(Boolean)
}

/** Folders where uv, pipx, pip and Homebrew put command-line tools. */
export async function wellKnownDirs(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv): Promise<string[]> {
  const dirs: string[] = []
  if (env.UV_TOOL_BIN_DIR) dirs.push(env.UV_TOOL_BIN_DIR)
  if (env.XDG_BIN_HOME) dirs.push(env.XDG_BIN_HOME)
  if (env.PIPX_BIN_DIR) dirs.push(env.PIPX_BIN_DIR)
  dirs.push(path.join(home, '.local', 'bin'))
  if (platform === 'win32') {
    const roots = [
      env.APPDATA && path.join(env.APPDATA, 'Python'),
      env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Python')
    ].filter((x): x is string => !!x)
    for (const root of roots) {
      try {
        for (const name of (await fs.readdir(root)).sort().reverse()) {
          dirs.push(path.join(root, name, 'Scripts'))
        }
      } catch {
        // not installed
      }
    }
  } else {
    dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin')
    if (platform === 'darwin') {
      try {
        const pyRoot = path.join(home, 'Library', 'Python')
        for (const v of (await fs.readdir(pyRoot)).sort().reverse()) dirs.push(path.join(pyRoot, v, 'bin'))
      } catch {
        // not installed
      }
    }
  }
  return dirs
}

export async function candidatePaths(opts: LocateOptions): Promise<string[]> {
  const names = executableNames(opts.platform)
  const out: string[] = []
  const add = (p: string): void => {
    if (!out.includes(p)) out.push(p)
  }
  const configured = opts.configuredPath?.trim()
  if (configured) {
    try {
      const st = await fs.stat(configured)
      if (st.isDirectory()) names.forEach((n) => add(path.join(configured, n)))
      else add(configured)
    } catch {
      add(configured)
    }
  }
  const dirs = [...envPath(opts.env), ...(opts.extraPathDirs ?? []), ...(await wellKnownDirs(opts.platform, opts.home, opts.env))]
  for (const d of dirs) for (const n of names) add(path.join(d, n))
  return out
}

async function isFile(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isFile()
  } catch {
    return false
  }
}

export function parseVersion(output: string): string | undefined {
  return /v?(\d+\.\d+\.\d+(?:[-.+][0-9A-Za-z.]+)?)/.exec(output)?.[1]
}

export async function probeVersion(exe: string, env?: NodeJS.ProcessEnv): Promise<{ version?: string; error?: string }> {
  const res = await runProcess(exe, ['--version'], { env, timeoutMs: 60_000 })
  if (res.spawnError) return { error: res.spawnError }
  if (res.timedOut) return { error: 'skillspector --version timed out' }
  const version = parseVersion(res.stdout) ?? parseVersion(res.stderr)
  if (res.exitCode === 0 && version) return { version }
  const msg = (res.stderr || res.stdout).trim().split('\n').slice(-3).join('\n')
  return { error: msg || `skillspector --version exited with ${res.exitCode}` }
}

/** Finds a working SkillSpector CLI. The user-configured path wins. */
export async function locateSkillspector(opts: LocateOptions): Promise<SkillspectorStatus> {
  const probe = opts.probe ?? ((exe: string) => probeVersion(exe, opts.env))
  const candidates = await candidatePaths(opts)
  const searched: string[] = []
  let lastError: string | undefined
  for (const c of candidates) {
    if (!(await isFile(c))) continue
    searched.push(c)
    const r = await probe(c)
    if (r.version) {
      return { found: true, path: c, version: r.version, searched, checkedAt: new Date().toISOString() }
    }
    lastError = r.error
  }
  const shownDirs = [...new Set(candidates.map((c) => path.dirname(c)))]
  return {
    found: false,
    error: lastError,
    searched: searched.length ? searched : shownDirs,
    checkedAt: new Date().toISOString()
  }
}

let loginPathCache: Promise<string[]> | undefined

/**
 * Apps started from the macOS Finder or a Linux desktop don't inherit the
 * shell's PATH. Ask the user's login shell for it (once).
 */
export function loginShellPath(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Promise<string[]> {
  if (platform === 'win32') return Promise.resolve([])
  loginPathCache ??= (async () => {
    const shell = env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/bash')
    const marker = '__SKILLMANAGER_PATH__'
    const res = await runProcess(shell, ['-ilc', `printf "${marker}%s${marker}" "$PATH"`], {
      env: { ...env, TERM: 'dumb' },
      timeoutMs: 8000
    })
    const m = new RegExp(`${marker}(.*?)${marker}`, 's').exec(res.stdout)
    return m ? m[1].split(':').filter(Boolean) : []
  })().catch(() => [])
  return loginPathCache
}
