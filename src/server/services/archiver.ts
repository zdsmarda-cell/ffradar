import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import type {
  ArchivedSnapshot,
  ArchiveVariantKey,
  ArchiveVariantMeta,
} from '../../types/fulfillment.ts';
import {
  detectLanguageCode,
  translateSourceToMultilingual,
} from './translator.ts';

const ARCHIVE_ROOT = path.resolve(process.cwd(), process.env.ARCHIVE_DIR || '.data/archives');
const REPORTS_ROOT = path.resolve(process.cwd(), '.data/reports');
const MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024; // 2 MB cap

export function getArchiveRoot(): string {
  return ARCHIVE_ROOT;
}

export function getReportsRoot(): string {
  return REPORTS_ROOT;
}

export async function ensureStorageDirs(): Promise<void> {
  await fs.mkdir(ARCHIVE_ROOT, { recursive: true });
  await fs.mkdir(REPORTS_ROOT, { recursive: true });
}

function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('::ffff:')) {
      const v4 = lower.slice('::ffff:'.length);
      return isPrivateOrReservedIp(v4);
    }
    return false;
  }
  return true;
}

export async function validateSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Neplatný formát URL adresy.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Povoleny jsou pouze protokoly HTTP a HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL nesmí obsahovat přihlašovací údaje.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Interní nebo lokální adresy nejsou povoleny.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Privátní IP rozsahy nejsou povoleny.');
    }
    return parsed;
  }

  try {
    const resolved = await dns.lookup(host, { all: true });
    for (const entry of resolved) {
      if (isPrivateOrReservedIp(entry.address)) {
        throw new Error('Cílová doména ukazuje na privátní síťovou adresu.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('privátní')) {
      throw err;
    }
  }

  return parsed;
}

export function stripHtmlToReadableText(html: string): string {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');
  return withoutScripts
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTitleFromHtml(html: string, fallback: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return fallback;
  return match[1].replace(/\s+/g, ' ').trim().slice(0, 240) || fallback;
}

export function resolveConfinedFile(baseDir: string, fileName: string): string {
  const safeBase = path.resolve(baseDir);
  if (!/^[a-zA-Z0-9._-]+$/.test(fileName)) {
    throw new Error('Neplatný název souboru.');
  }
  const resolved = path.resolve(safeBase, fileName);
  if (!resolved.startsWith(safeBase + path.sep)) {
    throw new Error('Neoprávněná cesta k souboru.');
  }
  return resolved;
}

async function writeVariantFile(
  archiveId: string,
  suffix: 'cs' | 'en',
  content: string,
): Promise<ArchiveVariantMeta> {
  await ensureStorageDirs();
  const fileName = `${archiveId}.${suffix}.txt`;
  const fullPath = resolveConfinedFile(ARCHIVE_ROOT, fileName);
  const buffer = Buffer.from(content, 'utf8');
  await fs.writeFile(fullPath, buffer);
  return {
    fileName,
    byteSize: buffer.byteLength,
    language: suffix.toUpperCase(),
  };
}

export async function saveTextArchive(params: {
  id?: string;
  sourceUrl: string;
  title: string;
  content: string;
  contentType?: string;
  httpStatus?: number;
  fetchedAt?: string;
  originalLanguage?: string;
  csContent?: string | null;
  enContent?: string | null;
}): Promise<ArchivedSnapshot> {
  await ensureStorageDirs();
  const id = params.id || `arch_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const ext = params.contentType?.includes('html') ? 'html' : 'txt';
  const fileName = `${id}.${ext}`;
  const fullPath = resolveConfinedFile(ARCHIVE_ROOT, fileName);

  const buffer = Buffer.from(params.content, 'utf8');
  await fs.writeFile(fullPath, buffer);

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const plainText =
    ext === 'html' ? stripHtmlToReadableText(params.content) : params.content;
  const excerpt = plainText.slice(0, 480);
  const originalLanguage = (
    params.originalLanguage || detectLanguageCode(plainText, params.sourceUrl)
  )
    .trim()
    .toUpperCase()
    .slice(0, 8);

  const variants: NonNullable<ArchivedSnapshot['variants']> = {
    original: {
      fileName,
      byteSize: buffer.byteLength,
      language: originalLanguage,
    },
  };

  const csBody = params.csContent?.trim() || (originalLanguage === 'CS' ? plainText : null);
  const enBody = params.enContent?.trim() || (originalLanguage === 'EN' ? plainText : null);

  if (csBody) {
    variants.cs = await writeVariantFile(id, 'cs', csBody);
  }
  if (enBody) {
    variants.en = await writeVariantFile(id, 'en', enBody);
  }

  return {
    id,
    sourceUrl: params.sourceUrl,
    title: params.title,
    contentType: params.contentType || 'text/plain; charset=utf-8',
    httpStatus: params.httpStatus ?? 200,
    sha256,
    byteSize: buffer.byteLength,
    fileName,
    excerpt,
    originalLanguage,
    variants,
    fetchedAt: params.fetchedAt || new Date().toISOString(),
  };
}

export async function ensureSnapshotVariants(
  snapshot: ArchivedSnapshot,
  plainText?: string,
  options?: { csContent?: string | null; enContent?: string | null; forceAi?: boolean },
): Promise<ArchivedSnapshot> {
  const existingVariants = { ...(snapshot.variants || {}) };
  if (!existingVariants.original) {
    existingVariants.original = {
      fileName: snapshot.fileName,
      byteSize: snapshot.byteSize,
      language: snapshot.originalLanguage || 'EN',
    };
  }

  let readable = plainText;
  if (!readable) {
    try {
      const raw = await readArchivedContent(snapshot.fileName);
      readable = snapshot.fileName.endsWith('.html') ? stripHtmlToReadableText(raw) : raw;
    } catch {
      readable = snapshot.excerpt || snapshot.title;
    }
  }

  let origLang = snapshot.originalLanguage || detectLanguageCode(readable, snapshot.sourceUrl);
  let csBody = options?.csContent?.trim() || null;
  let enBody = options?.enContent?.trim() || null;

  const needsCs = !existingVariants.cs && !csBody;
  const needsEn = !existingVariants.en && !enBody;

  if ((needsCs || needsEn || options?.forceAi) && readable.trim().length > 0) {
    const tr = await translateSourceToMultilingual({
      title: snapshot.title,
      plainText: readable,
      sourceUrl: snapshot.sourceUrl,
      hintLanguage: origLang,
    });
    origLang = tr.originalLanguage || origLang;
    if (!csBody && tr.csText) csBody = tr.csText;
    if (!enBody && tr.enText) enBody = tr.enText;
  }

  if (csBody) {
    existingVariants.cs = await writeVariantFile(snapshot.id, 'cs', csBody);
  }
  if (enBody) {
    existingVariants.en = await writeVariantFile(snapshot.id, 'en', enBody);
  }
  existingVariants.original = {
    ...existingVariants.original,
    language: origLang,
  };

  return {
    ...snapshot,
    originalLanguage: origLang,
    variants: existingVariants,
  };
}

export async function fetchAndArchiveUrl(
  rawUrl: string,
  fallbackTitle: string,
  fallbackContent?: string,
  options?: {
    translate?: boolean;
    hintLanguage?: string;
    csContent?: string | null;
    enContent?: string | null;
  },
): Promise<{ snapshot: ArchivedSnapshot; plainText: string; liveFetched: boolean }> {
  const parsed = await validateSafePublicUrl(rawUrl);
  await ensureStorageDirs();

  const shouldTranslate = options?.translate !== false;

  try {
    const response = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(9000),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; FulfillRadarEU/1.0; +https://fulfillradar.eu)',
        Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9',
      },
    });

    const contentType = response.headers.get('content-type') || 'text/html; charset=utf-8';
    const rawBuffer = Buffer.from(await response.arrayBuffer());
    const sliced =
      rawBuffer.byteLength > MAX_DOWNLOAD_BYTES
        ? rawBuffer.subarray(0, MAX_DOWNLOAD_BYTES)
        : rawBuffer;
    const rawText = sliced.toString('utf8');

    const title = contentType.includes('html')
      ? extractTitleFromHtml(rawText, fallbackTitle)
      : fallbackTitle;

    const plainText = (
      contentType.includes('html') ? stripHtmlToReadableText(rawText) : rawText
    ).slice(0, 20000);

    let snapshot = await saveTextArchive({
      sourceUrl: parsed.toString(),
      title,
      content: rawText,
      contentType,
      httpStatus: response.status,
      originalLanguage: options?.hintLanguage,
      csContent: options?.csContent,
      enContent: options?.enContent,
    });

    if (shouldTranslate) {
      snapshot = await ensureSnapshotVariants(snapshot, plainText, {
        csContent: options?.csContent,
        enContent: options?.enContent,
      });
    }

    return { snapshot, plainText, liveFetched: true };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Síťová chyba při stahování';
    const body =
      fallbackContent ||
      [
        `Archivovaný záznam zdroje: ${fallbackTitle}`,
        `Zdrojová URL: ${parsed.toString()}`,
        `Čas pokusu o stažení: ${new Date().toISOString()}`,
        `Poznámka: Přímé stažení HTTP stránky nebylo dokončeno (${reason}). Extrahovaná data byla uložena z vyhledávacího indexu.`,
      ].join('\n');

    let snapshot = await saveTextArchive({
      sourceUrl: parsed.toString(),
      title: fallbackTitle,
      content: body,
      contentType: 'text/plain; charset=utf-8',
      httpStatus: 206,
      originalLanguage: options?.hintLanguage,
      csContent: options?.csContent,
      enContent: options?.enContent,
    });

    if (shouldTranslate) {
      snapshot = await ensureSnapshotVariants(snapshot, body, {
        csContent: options?.csContent,
        enContent: options?.enContent,
      });
    }

    return { snapshot, plainText: body, liveFetched: false };
  }
}

export async function readArchivedContent(fileName: string): Promise<string> {
  const fullPath = resolveConfinedFile(ARCHIVE_ROOT, fileName);
  return fs.readFile(fullPath, 'utf8');
}

export async function readArchiveVariant(
  snapshot: ArchivedSnapshot,
  variant: ArchiveVariantKey = 'original',
): Promise<{ content: string; fileName: string; resolvedVariant: ArchiveVariantKey }> {
  const meta = snapshot.variants?.[variant];
  if (meta?.fileName) {
    try {
      const content = await readArchivedContent(meta.fileName);
      return { content, fileName: meta.fileName, resolvedVariant: variant };
    } catch {
      // Fallback to original file if variant missing on disk
    }
  }
  const content = await readArchivedContent(snapshot.fileName);
  return { content, fileName: snapshot.fileName, resolvedVariant: 'original' };
}
