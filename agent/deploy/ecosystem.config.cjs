// pm2 config; started as the gauss-agent user by deploy/setup.sh.
module.exports = {
  apps: [{
    name: 'gauss-agent',
    script: 'dist/index.js',
    cwd: '/opt/gauss-agent/agent',
    // Secrets live in /etc/gauss-agent.env (not in the repo) and are loaded by node itself.
    node_args: '--env-file=/etc/gauss-agent.env',
    max_memory_restart: '400M',
  }],
}
