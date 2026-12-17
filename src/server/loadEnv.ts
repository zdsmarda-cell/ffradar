import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const entryDir = path.dirname(fileURLToPath(import.meta.url));
const candidates = [
  path.resolve(process.cwd(), '.env'),
  path.resolve(entryDir, '.env'),
  path.resolve(entryDir, '..', '.env'),
];

const seen = new Set<string>();
for (const envPath of candidates) {
  if (seen.has(envPath)) continue;
  seen.add(envPath);
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
  }
}
