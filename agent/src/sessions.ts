import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import {runClaude} from './claude.js'
import {config, previewUrl} from './config.js'
import {branchFor, commitAll, createWorktree, push, removeWorktree, sanitizeChanges, worktreeFor} from './git.js'
import * as github from './github.js'
import {imageNote, saveImages, unusedUploads, type Upload} from './images.js'
import {buildWeb, publishPreview, removePreview} from './preview.js'
import {redact, Semaphore} from './util.js'

export type Status = 'idle' | 'working' | 'building' | 'closed'

export interface SessionEvent {
  t: number
  kind: 'user' | 'assistant' | 'tool' | 'status' | 'error'
  text: string
}

export interface Session {
  id: string
  /** Short label for the session list: the first request of the visitor. */
  title: string
  /** The visitor's first request in full, quoted in the PR description. */
  request: string
  tokenHash: string
  claudeSessionId: string
  status: Status
  createdAt: number
  lastActiveAt: number
  messageCount: number
  /** The git worktree exists. */
  worktreeReady?: boolean
  /** Claude Code has completed at least one turn, so later turns --resume it. */
  started: boolean
  previewGone?: boolean
  /** At least one commit with real changes was pushed (an untouched session closes its PR again). */
  changed?: boolean
  /** The preview site has been published at least once. */
  previewReady?: boolean
  prNumber?: number
  prUrl?: string
  previewUrl?: string
  events: SessionEvent[]
}

const sessions = new Map<string, Session>()
const claudeSlots = new Semaphore(config.maxConcurrentTurns)
/** Cloning/fetching/adding worktrees on the one shared clone must not overlap. */
const repoLock = new Semaphore(1)
let dryRunCounter = 9000

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex')

async function save(): Promise<void> {
  await fs.mkdir(path.dirname(config.dataFile), {recursive: true})
  const tmp = `${config.dataFile}.tmp`
  await fs.writeFile(tmp, JSON.stringify([...sessions.values()]))
  await fs.rename(tmp, config.dataFile)
}

export async function loadSessions(): Promise<void> {
  try {
    const list = JSON.parse(await fs.readFile(config.dataFile, 'utf8')) as Session[]
    for (const s of list) {
      // A restart interrupts any running turn; the session itself survives.
      if (s.status === 'working' || s.status === 'building') {
        s.status = 'idle'
        s.events.push({t: Date.now(), kind: 'error', text: 'Der Server wurde neu gestartet. Bitte sende deine Nachricht erneut.'})
      }
      sessions.set(s.id, s)
    }
  } catch {
    /* first start */
  }
}

function emit(s: Session, kind: SessionEvent['kind'], text: string): void {
  s.events.push({t: Date.now(), kind, text: redact(text)})
  if (s.events.length > 500) s.events.splice(0, s.events.length - 500)
}

export const activeSessionCount = () => [...sessions.values()].filter((s) => s.status !== 'closed').length

export function createSession(title: string): {session: Session; token: string} {
  const id = crypto.randomBytes(4).toString('hex')
  const token = crypto.randomBytes(24).toString('base64url')
  const session: Session = {
    id,
    request: title,
    title: title.replace(/\s+/g, ' ').slice(0, 80),
    tokenHash: sha(token),
    claudeSessionId: crypto.randomUUID(),
    status: 'idle',
    createdAt: Date.now(),
    lastActiveAt: Date.now(),
    messageCount: 0,
    started: false,
    events: [],
  }
  sessions.set(id, session)
  return {session, token}
}

export function authSession(id: string, token: string): Session | undefined {
  const s = sessions.get(id)
  if (!s || !token) return undefined
  const a = Buffer.from(sha(token))
  const b = Buffer.from(s.tokenHash)
  return crypto.timingSafeEqual(a, b) ? s : undefined
}

export function viewOf(s: Session, after: number) {
  return {
    id: s.id,
    title: s.title,
    status: s.status,
    prNumber: s.prNumber,
    prUrl: s.prUrl,
    previewUrl: s.previewReady ? s.previewUrl : undefined,
    messagesLeft: Math.max(0, config.maxMessagesPerSession - s.messageCount),
    total: s.events.length,
    events: s.events.slice(after),
  }
}

/** Queues a visitor message. Returns an error string if it can't be accepted. */
export function sendMessage(s: Session, prompt: string, images: Upload[] = []): string | null {
  if (s.status === 'closed') return 'Diese Sitzung ist beendet.'
  if (s.status !== 'idle') return 'Der Agent arbeitet noch. Bitte warte, bis er fertig ist.'
  if (s.messageCount >= config.maxMessagesPerSession) return 'Das Nachrichtenlimit dieser Sitzung ist erreicht.'
  s.messageCount++
  s.lastActiveAt = Date.now()
  s.status = 'working'
  emit(s, 'user', images.length ? `${prompt}\n📎 ${images.length} Bild(er)` : prompt)
  void save()
  void processTurn(s, prompt, images).catch((err) => {
    emit(s, 'error', `Interner Fehler: ${err instanceof Error ? err.message : String(err)}`)
    s.status = 'idle'
    void save()
  })
  return null
}

export async function closeSession(s: Session, note: string): Promise<void> {
  if (s.status === 'closed') return
  s.status = 'closed'
  emit(s, 'status', note)
  await removeWorktree(s.id).catch(() => {})
  // A session that never changed anything must not leave an empty PR behind.
  if (!s.changed && s.prNumber && !s.previewGone) {
    if (!config.dryRun) await github.closePull(s.prNumber).catch(() => {})
    await removePreview(s.prNumber)
    s.previewGone = true
  }
  await save()
}

/** Every session owns one branch and one pull request, opened as soon as the session starts. */
async function openPullRequest(s: Session, worktree: string): Promise<void> {
  await commitAll(worktree, 'Agent-Sitzung gestartet', true)
  await push(worktree, branchFor(s.id))
  if (config.dryRun) {
    s.prNumber = ++dryRunCounter
    s.prUrl = `local://pr/${s.prNumber}`
  } else {
    const pr = await github.createPull(`Agent: ${s.title.slice(0, 70)}`, prBody(s), branchFor(s.id))
    s.prNumber = pr.number
    s.prUrl = pr.html_url
  }
  s.previewUrl = previewUrl(s.prNumber)
  if (!config.dryRun) await github.updatePullBody(s.prNumber, prBody(s)).catch(() => {})
}

async function processTurn(s: Session, prompt: string, images: Upload[]): Promise<void> {
  const worktree = worktreeFor(s.id)
  let nextPrompt = prompt

  for (let attempt = 0; attempt <= config.autoFixAttempts; attempt++) {
    s.status = 'working'
    if (!s.worktreeReady) {
      emit(s, 'status', 'Arbeitsbereich wird vorbereitet …')
      const done = await repoLock.acquire()
      try {
        await createWorktree(s.id)
      } finally {
        done()
      }
      s.worktreeReady = true
    }
    if (!s.prNumber) {
      await openPullRequest(s, worktree)
      emit(s, 'status', `Pull Request #${s.prNumber} wurde angelegt.`)
      await save()
    }
    // A failed first turn may have left a half-created Claude session behind: start over with a fresh id.
    if (!s.started) s.claudeSessionId = crypto.randomUUID()

    if (attempt === 0 && images.length) nextPrompt += imageNote(await saveImages(worktree, images))

    const release = await claudeSlots.acquire()
    let outcome
    try {
      outcome = await runClaude({
        cwd: worktree,
        prompt: nextPrompt,
        claudeSessionId: s.claudeSessionId,
        resume: s.started,
        onEvent: (e) => emit(s, e.kind, e.text),
      })
    } finally {
      release()
    }
    if (outcome.ok) s.started = true
    if (!outcome.ok) {
      emit(s, 'error', outcome.error ?? 'Der Agent ist fehlgeschlagen.')
      break
    }

    const {kept, reverted} = await sanitizeChanges(worktree)
    if (reverted.length) emit(s, 'status', `Änderungen außerhalb der erlaubten Ordner wurden verworfen (${reverted.length}).`)
    const unused = await unusedUploads(worktree, kept)
    if (kept.length === unused.length) {
      emit(s, 'status', 'Es gab keine Änderungen am Code.')
      break
    }

    s.status = 'building'
    emit(s, 'status', 'Vorschau wird gebaut …')
    await save()
    const build = await buildWeb(worktree)
    if (!build.ok) {
      if (build.infra) console.error(`[${s.id}] build tooling failed:\n${build.log}`)
      if (!build.infra && attempt < config.autoFixAttempts) {
        emit(s, 'status', 'Der Build ist fehlgeschlagen, der Agent korrigiert das …')
        nextPrompt = `The build failed. Fix the errors below with minimal changes.\n\n${build.log}`
        continue
      }
      emit(s, 'error', build.infra
        ? 'Die Vorschau konnte wegen eines Serverproblems nicht gebaut werden. Bitte informiere die Ersteller.'
        : 'Der Build ist fehlgeschlagen. Die Änderung wurde noch nicht veröffentlicht. Beschreibe, was passieren soll, und der Agent versucht es erneut.')
      break
    }

    await commitAll(worktree, `Agent: ${prompt.replace(/\s+/g, ' ').slice(0, 60)}`, false, unused)
    await push(worktree, branchFor(s.id))
    s.changed = true
    await publishPreview(worktree, s.prNumber!)
    s.previewReady = true
    emit(s, 'status', 'Die Vorschau ist aktualisiert.')
    break
  }

  s.status = 'idle'
  s.lastActiveAt = Date.now()
  await save()
}

function prBody(s: Session): string {
  return [
    'Dieser Pull Request wurde vom Website-Agenten erstellt. **Nicht automatisch mergen – bitte prüfen.**',
    '',
    s.prNumber ? `**Vorschau:** ${previewUrl(s.prNumber)} (erscheint nach der ersten Änderung)` : '**Vorschau:** folgt.',
    '',
    '**Wunsch des Besuchers:**',
    ...github.defang(s.request.slice(0, 1500)).split('\n').map((l) => `> ${l}`),
  ].join('\n')
}

/**
 * Housekeeping, every 10 minutes:
 *  - sessions whose PR was merged/closed, or that are too old, are closed (worktree removed);
 *  - the preview of a PR is removed once the PR itself is merged/closed, whoever closed the session.
 */
export async function sweep(): Promise<void> {
  const now = Date.now()
  for (const s of [...sessions.values()]) {
    if (s.status === 'working' || s.status === 'building') continue

    let prDone = false
    if (s.prNumber && !s.previewGone && !config.dryRun) {
      const pr = await github.getPull(s.prNumber).catch(() => null)
      prDone = pr?.state === 'closed'
    }

    if (s.status !== 'closed' && (prDone || now - s.lastActiveAt > config.sessionMaxAgeHours * 3_600_000)) {
      await closeSession(s, prDone ? 'Der Pull Request wurde abgeschlossen. Die Sitzung ist beendet.' : 'Die Sitzung ist abgelaufen.')
    }
    if (s.prNumber && !s.previewGone && (prDone || (config.dryRun && s.status === 'closed'))) {
      await removePreview(s.prNumber)
      s.previewGone = true
      await save()
    }
    // Forget sessions that have been over for a week.
    if (s.status === 'closed' && (s.previewGone || !s.prNumber) && now - s.lastActiveAt > 7 * 86_400_000) {
      sessions.delete(s.id)
      await save()
    }
  }
}
