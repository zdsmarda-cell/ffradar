/**
 * PM2 ecosystem configuration for FulfillRadar EU.
 *
 * Production commands (run inside `/home/ffradar/backend/`):
 *   pm2 delete ffradar 2>/dev/null || true
 *   pm2 start ecosystem.config.cjs
 *   pm2 restart ecosystem.config.cjs
 */
const fs = require('node:fs');
const path = require('node:path');

const standaloneScript = path.join(__dirname, 'server.mjs');
const hasStandaloneBundle = fs.existsSync(standaloneScript);
const logsDir = path.join(__dirname, 'logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

const appConfig = {
  name: 'ffradar',
  cwd: __dirname,
  script: hasStandaloneBundle
    ? standaloneScript
    : path.join(__dirname, 'node_modules/tsx/dist/cli.mjs'),
  exec_mode: 'fork',
  instances: 1,
  autorestart: true,
  watch: false,
  max_memory_restart: '512M',
  restart_delay: 3000,
  kill_timeout: 5000,
  merge_logs: true,
  time: true,
  error_file: path.join(logsDir, 'pm2-error.log'),
  out_file: path.join(logsDir, 'pm2-out.log'),
  env: {
    NODE_ENV: 'production',
  },
};

if (!hasStandaloneBundle) {
  appConfig.args = 'server.ts';
}

module.exports = {
  apps: [appConfig],
};
