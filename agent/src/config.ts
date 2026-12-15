import path from 'node:path'

const env = process.env

function num(key: string, fallback: number): number {
  const n = Number(env[key])
  return Number.isFinite(n) && env[key] !== '' && env[key] !== undefined ? n : fallback
}

const workDir = env.AGENT_WORK_DIR ?? '/var/lib/gauss-agent'

export const config = {
  port: num('PORT', 3020),
  /** Master switch. Anything but "true" turns the whole feature off. */
  enabled: env.AGENT_ENABLED === 'true',
  /** Comma separated list of access codes that may start a session. */
  accessCodes: (env.AGENT_ACCESS_CODES ?? '').split(',').map((s) => s.trim()).filter(Boolean),

  githubToken: env.GITHUB_TOKEN ?? '',
  githubRepo: env.GITHUB_REPO ?? 'ItzMassel/WPP-Gauss',
  /** Where the working clone comes from; only overridden for local testing. */
  repoUrl: env.AGENT_REPO_URL ?? `https://github.com/${env.GITHUB_REPO ?? 'ItzMassel/WPP-Gauss'}.git`,
  baseBranch: env.BASE_BRANCH ?? 'main',

  workDir,
  repoDir: path.join(workDir, 'repo'),
  sessionsDir: path.join(workDir, 'sessions'),
  dataFile: path.join(workDir, 'data', 'sessions.json'),

  /** nginx serves <previewDir>/pr-<N>/dist for gauss-pr-<N>.chessperiment.app */
  previewDir: env.PREVIEW_DIR ?? '/opt/gauss-previews',
  previewUrlTemplate: env.PREVIEW_URL_TEMPLATE ?? 'https://gauss-pr-{pr}.chessperiment.app',
  /** Root-owned helper (sudoers whitelist) that writes/removes the per-PR nginx site. Empty = skip. */
  nginxHelper: env.NGINX_HELPER ?? '/usr/local/sbin/gauss-preview-nginx.sh',

  claudeBin: env.CLAUDE_BIN ?? 'claude',
  claudeModel: env.CLAUDE_MODEL ?? '',
  /** If set, Claude Code authenticates with this key; otherwise with the `claude login` of the service user. */
  anthropicApiKey: env.ANTHROPIC_API_KEY ?? '',

  maxConcurrentTurns: num('MAX_CONCURRENT_TURNS', 2),
  maxActiveSessions: num('MAX_ACTIVE_SESSIONS', 10),
  maxMessagesPerSession: num('MAX_MESSAGES_PER_SESSION', 20),
  maxSessionsPerIpPerDay: num('MAX_SESSIONS_PER_IP_PER_DAY', 5),
  maxPromptChars: num('MAX_PROMPT_CHARS', 2000),
  sessionMaxAgeHours: num('SESSION_MAX_AGE_HOURS', 72),
  autoFixAttempts: num('AUTO_FIX_ATTEMPTS', 2),
  turnTimeoutMs: num('TURN_TIMEOUT_MIN', 10) * 60_000,
  buildTimeoutMs: num('BUILD_TIMEOUT_MIN', 6) * 60_000,

  /** Local testing: no push, no pull request, previews are only built and copied. */
  dryRun: env.AGENT_DRY_RUN === 'true',
}

export function previewUrl(pr: number): string {
  return config.previewUrlTemplate.replace('{pr}', String(pr))
}
