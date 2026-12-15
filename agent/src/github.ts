import {config} from './config.js'

async function gh<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://api.github.com/repos/${config.githubRepo}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${config.githubToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'gauss-agent',
      ...(body ? {'Content-Type': 'application/json'} : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) throw new Error(`GitHub ${method} ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`)
  return (await res.json()) as T
}

export interface PullRequest {
  number: number
  html_url: string
  state: 'open' | 'closed'
  merged?: boolean
}

export const createPull = (title: string, body: string, head: string) =>
  gh<PullRequest>('POST', '/pulls', {title, body, head, base: config.baseBranch})

export const updatePullBody = (number: number, body: string) => gh<PullRequest>('PATCH', `/pulls/${number}`, {body})

export const closePull = (number: number) => gh<PullRequest>('PATCH', `/pulls/${number}`, {state: 'closed'})

export const getPull = (number: number) => gh<PullRequest>('GET', `/pulls/${number}`)

export const commentOnPull = (number: number, body: string) => gh<unknown>('POST', `/issues/${number}/comments`, {body})

/** Stops GitHub from notifying people when a visitor's text contains an @name. */
export const defang = (text: string) => text.replace(/@/g, '@​')
