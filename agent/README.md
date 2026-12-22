# Website agent + PR previews

Visitors with an access code can open **/bearbeiten** (or the "Seite bearbeiten" button), describe a change and a
Claude Code agent implements it. Every request is its own **session**: own branch `agent/<id>`, own **pull request**
(opened immediately) and own **preview** at `https://gauss-pr-<PR>.chessperiment.app`. A visitor can run several
sessions at the same time, and each session stays live: follow-up messages resume the same Claude Code session and
push more commits to the same PR. Nothing is merged automatically.

```
Browser ──/agent-api──▶ Vercel rewrite ─▶ gauss-agent.chessperiment.app ─▶ nginx ─▶ agent service (:3020)
                                                                                       │ per session
                                                   git worktree ◀── claude -p --resume ┤ (file tools only)
                                                   npm run build ──▶ /opt/gauss-previews/pr-N/dist
                                                   git push + GitHub PR
gauss-pr-N.chessperiment.app ─▶ nginx (per-PR site) ─▶ static dist, /api ─▶ gauss-api :3010
```

The preview mechanism is Chessperiment's (one exact-name nginx site per PR, written by a sudo-whitelisted helper,
`*.chessperiment.app` wildcard certificate), except the previews are static files, so no pm2 process per PR is needed.
Previews use the **real Gauß API** (same as production); changes to `server/` are not part of previews.

## Safety model

- `AGENT_ENABLED=false` switches everything off (button disappears, API refuses). Access needs a code from `AGENT_ACCESS_CODES`.
- Limits: sessions per IP/day, active sessions, messages per session, concurrent Claude runs, 2000 characters per message.
- Visitors can attach up to 3 pictures (PNG/JPG/GIF/WebP, 1 MB each, shrunk in the browser) per message. They land in
  `web/public/uploads/`; only pictures a page refers to are committed.
- Claude gets **only** `Read, Edit, Write, Glob, Grep` (no shell, no web), no memory (`CLAUDE_CODE_DISABLE_AUTO_MEMORY`,
  `--setting-sources project`), and a scrubbed environment (no GitHub token, no service secrets).
- After every turn changes outside `web/src`, `web/public`, `web/index.html` (and anything in `web/src/agent`) are **reverted**;
  `package.json`/lockfile can't be changed, so builds only run reviewed dependencies.
- The service runs as its own unix user `gauss-agent` without sudo (except the nginx helper) and has no access to other users' files.
  Path deny rules (`/home`, `/etc`, `/opt`, …) are only an extra layer; the unix user is the real boundary.
- Output shown to visitors/PRs is scrubbed of token-like strings. PRs always need a human review.
- Auth to Claude: `claude login` of the service user (or `ANTHROPIC_API_KEY`). Note that serving other people's requests from a
  personal subscription may conflict with Anthropic's terms; an API key is the safe choice.

## Setup on the server (once)

1. Create a **fine-grained GitHub token** for `ItzMassel/WPP-Gauss` with *Contents: read/write* and *Pull requests: read/write*.
2. Merge this to `main` (the server clones `main`), then: `ssh -t chessperiment 'sudo bash -s' < agent/deploy/setup.sh`
   (creates the user, installs Claude Code CLI, nginx helper + sudoers entry, nginx site, builds and starts pm2 `gauss-agent`).
   The first run creates `/etc/gauss-agent.env` and stops so you can add `GITHUB_TOKEN`; run it again afterwards.
3. `ssh -t chessperiment 'sudo -iu gauss-agent claude'` and log in (`/login`).
4. In `/etc/gauss-agent.env` set `AGENT_ENABLED=true`, note the generated `AGENT_ACCESS_CODES`, then
   `sudo -u gauss-agent pm2 restart gauss-agent --update-env`.
5. Production (Vercel) needs the `/agent-api` rewrite in `web/vercel.json` (already added) and a redeploy.

Update later: `sudo -iu gauss-agent /opt/gauss-agent/agent/deploy/update.sh`.
To turn the feature off temporarily: `AGENT_ENABLED=false` + restart.

## Local development

`agent/.env.local` (see `.env.example`), `AGENT_DRY_RUN=true` builds previews without pushing or opening PRs,
`AGENT_REPO_URL` can point to a local clone. `npm run dev:agent` from the repo root; the Vite dev server proxies `/agent-api`.
