// Client for the Gauß website agent (agent/ workspace). Same-origin: "/agent-api" is proxied to the agent
// service (Vercel rewrite in production, nginx on previews, Vite proxy in dev).
const BASE = '/agent-api'

export type AgentStatus = 'idle' | 'working' | 'building' | 'closed'

export interface AgentEvent {
  t: number
  kind: 'user' | 'assistant' | 'tool' | 'status' | 'error'
  text: string
}

export interface AgentView {
  id: string
  title: string
  status: AgentStatus
  prNumber?: number
  prUrl?: string
  previewUrl?: string
  messagesLeft: number
  total: number
  events: AgentEvent[]
}

export interface StoredSession {
  id: string
  token: string
  title: string
}

const KEY = 'gauss-agent-sessions'
const CODE_KEY = 'gauss-agent-code'

/** All sessions of this browser: several can run side by side, each with its own PR. */
export const loadStored = (): StoredSession[] => {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}
export const store = (list: StoredSession[]) => localStorage.setItem(KEY, JSON.stringify(list))

/** The access code is only remembered for this tab, so further sessions don't ask again. */
export const loadCode = () => sessionStorage.getItem(CODE_KEY) ?? ''
export const storeCode = (code: string) => sessionStorage.setItem(CODE_KEY, code)

async function call<T>(path: string, init?: RequestInit & {token?: string}): Promise<T> {
  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.token ? {Authorization: `Bearer ${init.token}`} : {}),
    },
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Der Agent ist nicht erreichbar.'), {status: res.status})
  return data as T
}

export const fetchEnabled = () =>
  call<{enabled: boolean; maxPromptChars: number}>('/config').then((c) => c.enabled, () => false)

/** Data URLs to the bare base64 the API expects. */
const base64 = (images: string[]) => images.map((url) => url.slice(url.indexOf(',') + 1))

export const startSession = (code: string, prompt: string, images: string[]) =>
  call<{id: string; token: string}>('/sessions', {method: 'POST', body: JSON.stringify({code, prompt, images: base64(images)})})

export const fetchSession = (s: StoredSession, after: number) =>
  call<AgentView>(`/sessions/${s.id}?after=${after}`, {token: s.token})

export const sendAgentMessage = (s: StoredSession, prompt: string, images: string[]) =>
  call<{ok: true}>(`/sessions/${s.id}/messages`, {method: 'POST', body: JSON.stringify({prompt, images: base64(images)}), token: s.token})

export const endSession = (s: StoredSession) => call<{ok: true}>(`/sessions/${s.id}`, {method: 'DELETE', token: s.token})
