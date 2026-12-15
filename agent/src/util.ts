import {spawn} from 'node:child_process'
import {config} from './config.js'

export interface RunResult {
  code: number | null
  output: string
  timedOut: boolean
}

/** Runs a command, collects stdout+stderr (tail only) and kills it after `timeoutMs`. */
export function run(
  cmd: string,
  args: string[],
  opts: {cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number; stdin?: string; shell?: boolean} = {},
): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {cwd: opts.cwd, env: opts.env ?? baseEnv(), shell: opts.shell, stdio: ['pipe', 'pipe', 'pipe']})
    let output = ''
    let timedOut = false
    const append = (d: Buffer) => {
      output += d.toString()
      if (output.length > 200_000) output = output.slice(-100_000)
    }
    child.stdout.on('data', append)
    child.stderr.on('data', append)
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true
          child.kill('SIGKILL')
        }, opts.timeoutMs)
      : undefined
    child.on('error', (err) => {
      if (timer) clearTimeout(timer)
      resolve({code: -1, output: output + String(err), timedOut})
    })
    child.on('close', (code) => {
      if (timer) clearTimeout(timer)
      resolve({code, output, timedOut})
    })
    child.stdin.on('error', () => {})
    child.stdin.end(opts.stdin ?? '')
  })
}

/** Minimal environment for child processes: none of the service's secrets leak into them. */
export function baseEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    LANG: 'C.UTF-8',
    // Windows (local development only): Node/Claude need these to find the profile and temp dir.
    USERPROFILE: process.env.USERPROFILE,
    APPDATA: process.env.APPDATA,
    LOCALAPPDATA: process.env.LOCALAPPDATA,
    SystemRoot: process.env.SystemRoot,
    TEMP: process.env.TEMP,
    NO_COLOR: '1',
    CI: '1',
    ...extra,
  }
}

export class Semaphore {
  private waiting: Array<() => void> = []
  private free: number
  constructor(slots: number) {
    this.free = slots
  }
  async acquire(): Promise<() => void> {
    if (this.free > 0) this.free--
    else await new Promise<void>((r) => this.waiting.push(r))
    let released = false
    return () => {
      if (released) return
      released = true
      const next = this.waiting.shift()
      if (next) next()
      else this.free++
    }
  }
}

/** Removes anything that looks like a secret before text is shown to visitors or logged to a PR. */
export function redact(text: string): string {
  let out = text
  const secrets = [config.githubToken, config.anthropicApiKey, ...config.accessCodes].filter((s) => s.length >= 6)
  for (const s of secrets) out = out.split(s).join('[entfernt]')
  return out
    .replace(/sk-ant-[A-Za-z0-9_-]{10,}/g, '[entfernt]')
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, '[entfernt]')
    .replace(/github_pat_[A-Za-z0-9_]{20,}/g, '[entfernt]')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[entfernt]')
}
