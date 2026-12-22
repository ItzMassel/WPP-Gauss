import fs from 'node:fs/promises'
import path from 'node:path'
import {config} from './config.js'
import {baseEnv, run} from './util.js'

/** Paths the agent may change. Everything else is reverted before a commit. */
const ALLOWED = [/^web\/src\//, /^web\/public\//, /^web\/index\.html$/]
/** The agent UI itself is off limits so nobody can switch the feature off by accident. */
const DENIED = [/^web\/src\/agent\//]

export const isAllowedPath = (p: string): boolean => ALLOWED.some((r) => r.test(p)) && !DENIED.some((r) => r.test(p))

function gitEnv(): NodeJS.ProcessEnv {
  const env = baseEnv({GIT_TERMINAL_PROMPT: '0'})
  if (config.githubToken) {
    // Passed via env (not argv/remote URL) so the token never shows up in `ps` or .git/config.
    const basic = Buffer.from(`x-access-token:${config.githubToken}`).toString('base64')
    env.GIT_CONFIG_COUNT = '1'
    env.GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraheader'
    env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${basic}`
  }
  return env
}

export async function git(cwd: string, args: string[], timeoutMs = 120_000): Promise<string> {
  const r = await run('git', args, {cwd, env: gitEnv(), timeoutMs})
  if (r.code !== 0) throw new Error(`git ${args[0]} fehlgeschlagen: ${r.output.slice(-1500)}`)
  return r.output
}

const exists = (p: string) => fs.access(p).then(() => true, () => false)

export async function ensureRepo(): Promise<void> {
  await fs.mkdir(config.sessionsDir, {recursive: true})
  if (!(await exists(path.join(config.repoDir, '.git')))) {
    await fs.mkdir(config.workDir, {recursive: true})
    await git(config.workDir, ['clone', '--no-checkout', config.repoUrl, config.repoDir], 300_000)
  }
  await git(config.repoDir, ['fetch', '--prune', 'origin'])
}

export const branchFor = (id: string) => `agent/${id}`
export const worktreeFor = (id: string) => path.join(config.sessionsDir, id)

export async function createWorktree(id: string): Promise<string> {
  await ensureRepo()
  const dir = worktreeFor(id)
  await git(config.repoDir, ['worktree', 'add', '-b', branchFor(id), dir, `origin/${config.baseBranch}`])
  return dir
}

export async function removeWorktree(id: string): Promise<void> {
  const dir = worktreeFor(id)
  if (await exists(config.repoDir)) {
    await git(config.repoDir, ['worktree', 'remove', '--force', dir]).catch(() => {})
    await git(config.repoDir, ['branch', '-D', branchFor(id)]).catch(() => {})
  }
  await fs.rm(dir, {recursive: true, force: true})
}

/**
 * Reverts every change outside the allowed paths and returns the paths that were kept.
 * Defence in depth: the agent is told to stay in web/src, this makes it a hard rule.
 */
export async function sanitizeChanges(dir: string): Promise<{kept: string[]; reverted: string[]}> {
  const out = await git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])
  const kept: string[] = []
  const reverted: string[] = []
  for (const entry of out.split('\0').filter(Boolean)) {
    const status = entry.slice(0, 2)
    const file = entry.slice(3)
    if (isAllowedPath(file) && !file.includes('..')) {
      kept.push(file)
      continue
    }
    reverted.push(file)
    if (status === '??') await fs.rm(path.join(dir, file), {recursive: true, force: true})
    else await git(dir, ['checkout', 'HEAD', '--', file])
  }
  return {kept, reverted}
}

export async function commitAll(dir: string, message: string, allowEmpty = false, exclude: string[] = []): Promise<boolean> {
  await git(dir, ['add', '-A'])
  if (exclude.length) await git(dir, ['reset', '-q', '--', ...exclude])
  const staged = await run('git', ['diff', '--cached', '--quiet'], {cwd: dir, env: gitEnv()})
  if (staged.code === 0 && !allowEmpty) return false
  await git(dir, [
    '-c', 'user.name=Gauss Agent',
    '-c', 'user.email=gauss-agent@users.noreply.github.com',
    'commit', ...(allowEmpty ? ['--allow-empty'] : []), '-m', message,
  ])
  return true
}

export async function push(dir: string, branch: string): Promise<void> {
  if (config.dryRun) return
  await git(dir, ['push', 'origin', `HEAD:refs/heads/${branch}`])
}
