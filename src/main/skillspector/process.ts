import { spawn } from 'node:child_process'

export interface RunOptions {
  env?: NodeJS.ProcessEnv
  timeoutMs: number
  signal?: AbortSignal
  maxStdoutBytes?: number
  maxStderrBytes?: number
  cwd?: string
}

export interface RunOutcome {
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  cancelled: boolean
  stdoutTruncated: boolean
  durationMs: number
  spawnError?: string
}

/**
 * Runs a program without a shell, collects its output and kills the whole
 * process tree on timeout or cancel.
 */
export function runProcess(exe: string, args: string[], opts: RunOptions): Promise<RunOutcome> {
  const started = Date.now()
  const maxOut = opts.maxStdoutBytes ?? 64 * 1024 * 1024
  const maxErr = opts.maxStderrBytes ?? 1024 * 1024
  const isWin = process.platform === 'win32'
  // .cmd/.bat launchers cannot be spawned directly on Windows.
  const needsShell = isWin && /\.(cmd|bat)$/i.test(exe)

  return new Promise((resolve) => {
    const out: Buffer[] = []
    let outLen = 0
    let stdoutTruncated = false
    let err = ''
    let timedOut = false
    let cancelled = false
    let settled = false

    let child: ReturnType<typeof spawn>
    try {
      child = spawn(needsShell ? `"${exe}"` : exe, needsShell ? args.map(quoteWinArg) : args, {
        env: opts.env,
        cwd: opts.cwd,
        windowsHide: true,
        shell: needsShell,
        detached: !isWin,
        stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch (e) {
      resolve({
        exitCode: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        cancelled: false,
        stdoutTruncated: false,
        durationMs: Date.now() - started,
        spawnError: e instanceof Error ? e.message : String(e)
      })
      return
    }

    const finish = (exitCode: number | null, spawnError?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      resolve({
        exitCode,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: err,
        timedOut,
        cancelled,
        stdoutTruncated,
        durationMs: Date.now() - started,
        spawnError
      })
    }

    const onAbort = (): void => {
      cancelled = true
      killTree(child)
    }
    const timer = setTimeout(() => {
      timedOut = true
      killTree(child)
    }, opts.timeoutMs)

    if (opts.signal) {
      if (opts.signal.aborted) onAbort()
      else opts.signal.addEventListener('abort', onAbort, { once: true })
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      if (outLen + chunk.length > maxOut) {
        stdoutTruncated = true
        return
      }
      out.push(chunk)
      outLen += chunk.length
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8')
      if (err.length > maxErr) err = err.slice(err.length - maxErr)
    })
    child.on('error', (e) => finish(null, e.message))
    child.on('close', (code) => finish(code))
  })
}

function quoteWinArg(a: string): string {
  return /[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a
}

export function killTree(child: ReturnType<typeof spawn>): void {
  if (child.pid === undefined || child.exitCode !== null) return
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    } else {
      process.kill(-child.pid, 'SIGTERM')
      setTimeout(() => {
        try {
          if (child.exitCode === null && child.pid !== undefined) process.kill(-child.pid, 'SIGKILL')
        } catch {
          // already gone
        }
      }, 3000).unref()
    }
  } catch {
    try {
      child.kill('SIGKILL')
    } catch {
      // already gone
    }
  }
}
