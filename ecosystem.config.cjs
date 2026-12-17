/**
 * PM2 ecosystem configuration for FulfillRadar EU.
 *
 * Usage on production server:
 *   npm install
 *   npm run build
 *   pm2 start ecosystem.config.cjs
 *   pm2 restart ecosystem.config.cjs
 *
 * Secrets and runtime settings (DB_HOST, DB_USER, DB_PASSWORD, DB_NAME, PORT,
 * APP_PORT, SSL_KEY_PATH, SSL_CERT_PATH, GEMINI_API_KEY) are loaded directly
 * from `.env` by `server.ts` via `dotenv/config`.
 */
module.exports = {
  apps: [
    {
      name: 'ffradar',
      cwd: __dirname,
      script: './node_modules/tsx/dist/cli.mjs',
      args: 'server.ts',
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
