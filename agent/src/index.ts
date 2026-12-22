import express from 'express'
import {config} from './config.js'
import {parseImages} from './images.js'
import {rateLimit} from './ratelimit.js'
import {
  activeSessionCount, authSession, closeSession, createSession, loadSessions, sendMessage, sweep, viewOf,
} from './sessions.js'
import {timingSafeEqual} from 'node:crypto'

const app = express()
app.set('trust proxy', 1) // behind nginx
app.disable('x-powered-by')
// Only the two routes that accept pictures take a large body.
const json = express.json({limit: '5mb'})

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const bearer = (req: express.Request) => str(req.headers.authorization).replace(/^Bearer /, '')

const writeLimit = rateLimit(20, 60_000)
const createLimit = rateLimit(5, 60_000)

function codeOk(code: string): boolean {
  let ok = false
  for (const c of config.accessCodes) {
    const a = Buffer.from(code)
    const b = Buffer.from(c)
    if (a.length === b.length && timingSafeEqual(a, b)) ok = true
  }
  return ok
}

const dailyByIp = new Map<string, number[]>()
function overDailyLimit(ip: string): boolean {
  const since = Date.now() - 86_400_000
  const hits = (dailyByIp.get(ip) ?? []).filter((t) => t > since)
  if (hits.length >= config.maxSessionsPerIpPerDay) return true
  hits.push(Date.now())
  dailyByIp.set(ip, hits)
  return false
}

app.get('/config', (_req, res) => {
  res.json({enabled: config.enabled && config.accessCodes.length > 0, maxPromptChars: config.maxPromptChars})
})

app.post('/sessions', createLimit, json, (req, res) => {
  if (!config.enabled || config.accessCodes.length === 0) {
    res.status(403).json({error: 'Der Website-Agent ist derzeit ausgeschaltet.'})
    return
  }
  if (!codeOk(str(req.body?.code))) {
    res.status(401).json({error: 'Der Zugangscode ist falsch.'})
    return
  }
  const prompt = str(req.body?.prompt).trim()
  if (!prompt || prompt.length > config.maxPromptChars) {
    res.status(400).json({error: `Bitte beschreibe deinen Wunsch (höchstens ${config.maxPromptChars} Zeichen).`})
    return
  }
  const images = parseImages(req.body?.images)
  if ('error' in images) {
    res.status(400).json(images)
    return
  }
  if (activeSessionCount() >= config.maxActiveSessions) {
    res.status(503).json({error: 'Es laufen gerade zu viele Sitzungen. Bitte versuche es später erneut.'})
    return
  }
  if (overDailyLimit(req.ip ?? 'unknown')) {
    res.status(429).json({error: 'Du hast heute schon genug Sitzungen gestartet.'})
    return
  }
  const {session, token} = createSession(prompt)
  sendMessage(session, prompt, images)
  res.status(201).json({id: session.id, token})
})

app.get('/sessions/:id', (req, res) => {
  const s = authSession(req.params.id, bearer(req))
  if (!s) {
    res.status(404).json({error: 'Sitzung nicht gefunden.'})
    return
  }
  const after = Math.max(0, Number(req.query.after) || 0)
  res.json(viewOf(s, after))
})

app.post('/sessions/:id/messages', writeLimit, json, (req, res) => {
  const s = authSession(req.params.id, bearer(req))
  if (!s) {
    res.status(404).json({error: 'Sitzung nicht gefunden.'})
    return
  }
  if (!config.enabled) {
    res.status(403).json({error: 'Der Website-Agent ist derzeit ausgeschaltet.'})
    return
  }
  const prompt = str(req.body?.prompt).trim()
  if (!prompt || prompt.length > config.maxPromptChars) {
    res.status(400).json({error: `Bitte gib eine Nachricht ein (höchstens ${config.maxPromptChars} Zeichen).`})
    return
  }
  const images = parseImages(req.body?.images)
  if ('error' in images) {
    res.status(400).json(images)
    return
  }
  const err = sendMessage(s, prompt, images)
  if (err) {
    res.status(409).json({error: err})
    return
  }
  res.status(202).json({ok: true})
})

app.delete('/sessions/:id', writeLimit, async (req, res) => {
  const s = authSession(req.params.id, bearer(req))
  if (!s) {
    res.status(404).json({error: 'Sitzung nicht gefunden.'})
    return
  }
  if (s.status === 'working' || s.status === 'building') {
    res.status(409).json({error: 'Der Agent arbeitet noch.'})
    return
  }
  await closeSession(s, s.changed
    ? 'Sitzung beendet. Der Pull Request bleibt zur Prüfung bestehen.'
    : 'Sitzung beendet. Es gab keine Änderungen, der Pull Request wurde geschlossen.')
  res.json({ok: true})
})

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if ((err as {type?: string}).type === 'entity.too.large') {
    res.status(413).json({error: 'Die Bilder sind zu groß.'})
    return
  }
  console.error(err)
  res.status(500).json({error: 'Interner Fehler.'})
})

await loadSessions()
setInterval(() => void sweep().catch((e) => console.error('sweep', e)), 10 * 60_000).unref()

app.listen(config.port, '127.0.0.1', () => {
  console.log(`gauss-agent on :${config.port} (enabled=${config.enabled}, dryRun=${config.dryRun})`)
})
