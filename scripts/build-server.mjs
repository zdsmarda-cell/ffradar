import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

function loadEsbuild() {
  try {
    return require('esbuild');
  } catch {
    const tsxEntry = require.resolve('tsx');
    const esbuildPath = require.resolve('esbuild', { paths: [path.dirname(tsxEntry)] });
    return require(esbuildPath);
  }
}

const esbuild = loadEsbuild();

await esbuild.build({
  entryPoints: ['server.ts'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  packages: 'external',
  outfile: 'server.mjs',
  sourcemap: false,
  logLevel: 'info',
});

console.log('[build-server] Standalone backend bundle written to server.mjs');
