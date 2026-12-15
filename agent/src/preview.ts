import fs from 'node:fs/promises'
import path from 'node:path'
import {config} from './config.js'
import {baseEnv, redact, run, Semaphore} from './util.js'

/** Builds are heavy (the server also hosts other sites): one at a time. */
const buildLock = new Semaphore(1)

export interface BuildResult {
  ok: boolean
  log: string
  /** Failure of the tooling (npm install), not of the agent's code: retrying with the agent is pointless. */
  infra?: boolean
}

// npm is a .cmd shim on Windows (local development); arguments here are constants, so a shell is safe.
const shell = process.platform === 'win32'

const exists = (p: string) => fs.access(p).then(() => true, () => false)

export async function buildWeb(worktree: string): Promise<BuildResult> {
  const release = await buildLock.acquire()
  try {
    const web = path.join(worktree, 'web')
    if (!(await exists(path.join(web, 'node_modules')))) {
      // Lockfile is not agent-editable, so dependencies are exactly the reviewed ones.
      const install = await run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], {
        cwd: web, env: baseEnv(), timeoutMs: config.buildTimeoutMs, shell,
      })
      if (install.code !== 0) return {ok: false, infra: true, log: redact(install.output.slice(-3000))}
    }
    const build = await run('npm', ['run', 'build'], {cwd: web, env: baseEnv(), timeoutMs: config.buildTimeoutMs, shell})
    return {ok: build.code === 0, log: redact(build.output.slice(-3000))}
  } finally {
    release()
  }
}

async function nginx(action: 'add' | 'remove', pr: number): Promise<void> {
  if (!config.nginxHelper || config.dryRun) return
  const r = await run('sudo', ['-n', config.nginxHelper, action, String(pr)], {timeoutMs: 30_000})
  if (r.code !== 0) throw new Error(`nginx-Konfiguration fehlgeschlagen: ${r.output.slice(-500)}`)
}

/** Copies web/dist to <previewDir>/pr-N/dist (swap, so visitors never see a half-written site). */
export async function publishPreview(worktree: string, pr: number): Promise<void> {
  const root = path.join(config.previewDir, `pr-${pr}`)
  await fs.mkdir(root, {recursive: true})
  const next = path.join(root, 'dist.new')
  const live = path.join(root, 'dist')
  const old = path.join(root, 'dist.old')
  await fs.rm(next, {recursive: true, force: true})
  await fs.cp(path.join(worktree, 'web', 'dist'), next, {recursive: true})
  await fs.rm(old, {recursive: true, force: true})
  if (await exists(live)) await fs.rename(live, old)
  await fs.rename(next, live)
  await fs.rm(old, {recursive: true, force: true})
  await nginx('add', pr)
}

export async function removePreview(pr: number): Promise<void> {
  await nginx('remove', pr).catch(() => {})
  await fs.rm(path.join(config.previewDir, `pr-${pr}`), {recursive: true, force: true})
}
