import {useCallback, useEffect, useRef, useState} from 'react'
import {useNavigate} from 'react-router-dom'
import {
  endSession, fetchSession, loadCode, loadStored, sendAgentMessage, startSession, store, storeCode,
  type AgentEvent, type AgentView, type StoredSession,
} from './api'
import ImagePicker from './ImagePicker'

const STATUS_LABEL: Record<AgentView['status'], string> = {
  idle: 'Bereit',
  working: 'Agent arbeitet …',
  building: 'Vorschau wird gebaut …',
  closed: 'Beendet',
}

const muted = {color: 'var(--color-textMuted)'} as const
const field = {
  width: '100%', padding: '0.7rem 0.85rem', borderRadius: '2px', font: 'inherit', fontSize: '1rem',
  background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)',
} as const

const isBusy = (v?: AgentView) => v?.status === 'working' || v?.status === 'building'

function EventLine({e}: {e: AgentEvent}) {
  if (e.kind === 'tool') return <div style={{fontSize: '0.78rem', ...muted, opacity: 0.7}}>· {e.text}</div>
  if (e.kind === 'status') return <div style={{fontSize: '0.82rem', ...muted, fontStyle: 'italic'}}>{e.text}</div>
  if (e.kind === 'error') return <div style={{fontSize: '0.9rem', color: '#e5867a'}}>{e.text}</div>
  const mine = e.kind === 'user'
  return (
    <div style={{
      alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '85%', whiteSpace: 'pre-wrap', lineHeight: 1.6,
      padding: '0.7rem 0.95rem', borderRadius: '2px', fontSize: '1rem',
      background: mine ? 'rgba(201,168,76,0.12)' : 'var(--color-surface)',
      border: `1px solid ${mine ? 'rgba(201,168,76,0.35)' : 'var(--color-border)'}`,
    }}>
      {e.text}
    </div>
  )
}

export default function AgentPage() {
  const navigate = useNavigate()
  const [sessions, setSessions] = useState<StoredSession[]>(loadStored)
  const [selected, setSelected] = useState<string>(() => loadStored()[0]?.id ?? 'new')
  const [views, setViews] = useState<Record<string, AgentView>>({})
  const [events, setEvents] = useState<Record<string, AgentEvent[]>>({})
  const [code, setCode] = useState(loadCode)
  const [text, setText] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const seen = useRef<Record<string, number>>({})
  const logEnd = useRef<HTMLDivElement>(null)
  const sessionsRef = useRef(sessions)
  useEffect(() => {
    sessionsRef.current = sessions
  }, [sessions])

  const forget = useCallback((id: string) => {
    const next = sessionsRef.current.filter((s) => s.id !== id)
    store(next)
    sessionsRef.current = next
    setSessions(next)
    setSelected((cur) => (cur === id ? next[0]?.id ?? 'new' : cur))
    delete seen.current[id]
    const without = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== id))
    setViews(without)
    setEvents(without)
  }, [])

  // One loop polls every session of this browser; faster while any agent is busy.
  useEffect(() => {
    let stop = false
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      let anyBusy = false
      await Promise.all(sessionsRef.current.map(async (s) => {
        try {
          const v = await fetchSession(s, seen.current[s.id] ?? 0)
          if (stop) return
          seen.current[s.id] = v.total
          anyBusy ||= isBusy(v)
          setViews((old) => ({...old, [s.id]: v}))
          if (v.events.length) setEvents((old) => ({...old, [s.id]: [...(old[s.id] ?? []), ...v.events]}))
        } catch (err) {
          if (!stop && (err as {status?: number}).status === 404) forget(s.id)
        }
      }))
      if (!stop) timer = setTimeout(tick, anyBusy ? 1500 : 5000)
    }
    tick()
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [forget])

  const current = sessions.find((s) => s.id === selected)
  const view = current ? views[current.id] : undefined
  const log = current ? events[current.id] ?? [] : []

  useEffect(() => {
    logEnd.current?.scrollIntoView({behavior: 'smooth', block: 'end'})
  }, [log.length, selected])

  const start = async () => {
    setBusy(true)
    setError('')
    try {
      const {id, token} = await startSession(code.trim(), text.trim(), images)
      storeCode(code.trim())
      const next = [{id, token, title: text.trim().slice(0, 80)}, ...sessionsRef.current]
      store(next)
      sessionsRef.current = next
      setSessions(next)
      setSelected(id)
      setText('')
      setImages([])
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const send = async () => {
    if (!current) return
    setBusy(true)
    setError('')
    try {
      await sendAgentMessage(current, text.trim(), images)
      setText('')
      setImages([])
      setViews((old) => (old[current.id] ? {...old, [current.id]: {...old[current.id], status: 'working'}} : old))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const end = async () => {
    if (!current || !confirm('Sitzung wirklich beenden? Der Pull Request bleibt zur Prüfung bestehen.')) return
    await endSession(current).catch(() => {})
  }

  const working = isBusy(view)
  const closed = view?.status === 'closed'
  const select = (id: string) => {
    setSelected(id)
    setError('')
    setText('')
    setImages([])
  }

  return (
    <div style={{minHeight: '100vh', background: 'var(--color-background)'}}>
      <header style={{
        borderBottom: '1px solid var(--color-border)', padding: '1.1rem 3rem',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      }}>
        <button onClick={() => navigate('/')} className="btn-outline" style={{padding: '0.4rem 1rem', fontSize: '0.7rem'}}>
          Zurück
        </button>
        <span style={{fontFamily: "'Playfair Display', Georgia, serif", fontSize: '1.2rem', letterSpacing: '0.15em'}}>
          SEITE BEARBEITEN
        </span>
        <span style={{width: '5rem'}} />
      </header>

      <div style={{display: 'flex', flexWrap: 'wrap', gap: '2rem', maxWidth: '70rem', margin: '0 auto', padding: '2rem 1.25rem 4rem'}}>
        {/* Session list: several sessions can run at the same time, each with its own pull request */}
        <aside style={{flex: '0 0 15rem', minWidth: '12rem', display: 'flex', flexDirection: 'column', gap: '0.5rem'}}>
          <button className="btn-primary" onClick={() => select('new')} style={{padding: '0.6rem 1rem', fontSize: '0.75rem'}}>
            + Neue Sitzung
          </button>
          {sessions.map((s) => {
            const v = views[s.id]
            return (
              <button
                key={s.id}
                onClick={() => select(s.id)}
                style={{
                  textAlign: 'left', cursor: 'pointer', padding: '0.65rem 0.8rem', borderRadius: '2px', font: 'inherit',
                  color: 'var(--color-text)', background: s.id === selected ? 'var(--color-surface)' : 'transparent',
                  border: `1px solid ${s.id === selected ? 'rgba(201,168,76,0.45)' : 'var(--color-border)'}`,
                }}
              >
                <div style={{fontSize: '0.9rem', lineHeight: 1.35, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical'}}>
                  {v?.title ?? s.title}
                </div>
                <div style={{fontSize: '0.7rem', marginTop: '0.3rem', color: isBusy(v) ? 'var(--color-accent)' : 'var(--color-textFaint)'}}>
                  {v ? STATUS_LABEL[v.status] : '…'}{v?.prNumber ? ` · PR #${v.prNumber}` : ''}
                </div>
              </button>
            )
          })}
        </aside>

        <main style={{flex: '1 1 26rem', minWidth: 0}}>
          {!current ? (
            <>
              <p style={{...muted, lineHeight: 1.7, marginBottom: '1.5rem'}}>
                Beschreibe, was du an der Seite ändern möchtest. Für jeden Wunsch startet eine eigene Sitzung mit einem
                KI-Agenten, eigenem Pull Request und eigener Vorschau. Du kannst mehrere Sitzungen gleichzeitig laufen
                lassen. Nichts geht live, bevor die Ersteller es geprüft haben.
              </p>
              {!loadCode() && (
                <>
                  <label style={{display: 'block', fontSize: '0.8rem', ...muted, marginBottom: '0.35rem'}}>Zugangscode</label>
                  <input value={code} onChange={(e) => setCode(e.target.value)} type="password" autoComplete="off" style={{...field, marginBottom: '1rem'}} />
                </>
              )}
              <label style={{display: 'block', fontSize: '0.8rem', ...muted, marginBottom: '0.35rem'}}>Dein Wunsch</label>
              <textarea
                value={text} onChange={(e) => setText(e.target.value)} rows={5} maxLength={2000}
                placeholder="z. B. Mach den Hero-Titel auf der Startseite größer und füge einen Untertitel hinzu."
                style={{...field, resize: 'vertical', marginBottom: '1rem'}}
              />
              <ImagePicker images={images} onChange={setImages} disabled={busy} />
              <button className="btn-primary" disabled={busy || !code.trim() || !text.trim()} onClick={start}>
                {busy ? 'Starte …' : 'Sitzung starten'}
              </button>
            </>
          ) : (
            <>
              <div style={{
                display: 'flex', flexWrap: 'wrap', gap: '0.75rem 1.5rem', alignItems: 'center', marginBottom: '1.5rem',
                padding: '0.8rem 1rem', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: '2px',
              }}>
                <span style={{fontSize: '0.8rem', color: working ? 'var(--color-accent)' : 'var(--color-textMuted)'}}>
                  {view ? STATUS_LABEL[view.status] : 'Verbinde …'}
                </span>
                {view?.previewUrl && (
                  <a href={view.previewUrl} target="_blank" rel="noreferrer" style={{color: 'var(--color-accent)', fontSize: '0.85rem'}}>
                    Vorschau öffnen ↗
                  </a>
                )}
                {view?.prUrl && !view.prUrl.startsWith('local:') && (
                  <a href={view.prUrl} target="_blank" rel="noreferrer" style={{color: 'var(--color-accent)', fontSize: '0.85rem'}}>
                    Pull Request #{view.prNumber} ↗
                  </a>
                )}
                <span style={{flex: 1}} />
                {view && !closed && <span style={{fontSize: '0.75rem', ...muted}}>{view.messagesLeft} Nachrichten übrig</span>}
                <button className="btn-outline" onClick={closed ? () => forget(current.id) : end} style={{padding: '0.3rem 0.8rem', fontSize: '0.7rem'}}>
                  {closed ? 'Entfernen' : 'Beenden'}
                </button>
              </div>

              <div style={{display: 'flex', flexDirection: 'column', gap: '0.65rem', marginBottom: '1.5rem'}}>
                {log.map((e, i) => <EventLine key={i} e={e} />)}
                {working && <div style={{fontSize: '0.85rem', ...muted}}>…</div>}
                <div ref={logEnd} />
              </div>

              {!closed && (
                <>
                  <textarea
                    value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={2000}
                    placeholder={working ? 'Der Agent arbeitet …' : 'Noch etwas ändern? Schreibe eine Nachricht …'}
                    disabled={working}
                    style={{...field, resize: 'vertical', marginBottom: '0.75rem'}}
                  />
                  <ImagePicker images={images} onChange={setImages} disabled={busy || working} />
                  <button className="btn-primary" disabled={busy || working || !text.trim()} onClick={send}>
                    Senden
                  </button>
                </>
              )}
            </>
          )}
          {error && <p style={{color: '#e5867a', marginTop: '1rem'}}>{error}</p>}
        </main>
      </div>
    </div>
  )
}
