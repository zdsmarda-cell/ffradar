/**
 * PM2 ecosystem configuration for FulfillRadar EU.
 *
 * Separate frontend/backend deployment:
 *   1) Run `npm run build` in repo -> produces `dist/*` (frontend) and `server.mjs` (standalone backend)
 *   2) Copy `dist/*` to Apache/frontend webroot
 *   3) Copy `server.mjs`, `package.json`, `ecosystem.config.cjs`, `.env` to `/home/ffradar/backend/`
 *      and run `npm install` + `pm2 start ecosystem.config.cjs` (or `pm2 restart ecosystem.config.cjs`)
 *
 * Automatically prefers standalone `server.mjs` when present; falls back to `tsx server.ts`
 * when running directly inside a full repository checkout.
 */
const fs = require('node:fs');
const path = require('node:path');

const hasStandaloneBundle = fs.existsSync(path.join(__dirname, 'server.mjs'));

module.exports = {
  apps: [
    {
      name: 'ffradar',
      cwd: __dirname,
      script: hasStandaloneBundle ? './server.mjs' : './node_modules/tsx/dist/cli.mjs',
      args: hasStandaloneBundle ? undefined : 'server.ts',
      interpreter: 'node',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      restart_delay: 3000,
      kill_timeout: 5000,
      merge_logs: true,
      time: true,
      error_file: './logs/pm2-error.log',
      out_file: './logs/pm2-out.log',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
