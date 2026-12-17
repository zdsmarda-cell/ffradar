import './src/server/loadEnv.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import express from 'express';
import { MARIADB_SCHEMA_SQL } from './src/server/db/schemaSql.ts';
import { store } from './src/server/db/store.ts';
import {
  authenticateWithCredentials,
  changeUserPassword,
  createJwtAuthMiddleware,
  refreshAuthSession,
  revokeSessionByRefreshOrId,
  type AuthenticatedRequest,
} from './src/server/services/auth.ts';
import {
  ensureSnapshotVariants,
  fetchAndArchiveUrl,
  readArchiveVariant,
  validateSafePublicUrl,
} from './src/server/services/archiver.ts';
import {
  discoverLinkedInContacts,
  discoverVerifiedClientsWithAI,
  researchAndAddProvider,
  researchShippingRatesWithAI,
  resolveOfficialCompanyName,
  runAgentSync,
  runSearchDiscovery,
  verifyClientsWithAI,
} from './src/server/services/agentCollector.ts';
import {
  generateWeeklyPdfReport,
  getReportFilePath,
  getSchemaSqlPath,
} from './src/server/services/pdfGenerator.ts';
import {
  generatePriceListCsv,
  generatePriceListPdfBuffer,
} from './src/server/services/priceListService.ts';
import {
  COUNTRY_CODEBOOK,
  detectCountryFromQuery,
  detectCountryFromWebContent,
} from './src/server/services/countryCodebook.ts';
import {
  runAllSourcesSweep,
  runFullOperatorResearch,
} from './src/server/services/deepResearchService.ts';
import type {
  AppLanguage,
  ArchiveVariantKey,
  ClientReference,
  ContactPerson,
  FinancialReport,
  MonitoredSource,
  SearchQueryScope,
  SearchQuerySource,
  ServicePrice,
  ShippingRate,
  SourceType,
} from './src/types/fulfillment.ts';

function resolveAppPort(): number {
  const explicitAppPort = Number(process.env.APP_PORT);
  if (Number.isInteger(explicitAppPort) && explicitAppPort > 0 && explicitAppPort <= 65535) {
    return explicitAppPort;
  }
  const fallbackPort = Number(process.env.PORT);
  // Avoid binding Express to MariaDB port when PORT=3306 is configured for DB_HOST
  if (
    Number.isInteger(fallbackPort) &&
    fallbackPort > 0 &&
    fallbackPort <= 65535 &&
    !(process.env.DB_HOST && fallbackPort === 3306)
  ) {
    return fallbackPort;
  }
  return 3000;
}

const APP_PORT = resolveAppPort();
const SYNC_INTERVAL_HOURS = Math.max(1, Number(process.env.SYNC_INTERVAL_HOURS || 6));
const DISCOVERY_INTERVAL_MINUTES = Math.max(
  15,
  Number(process.env.DISCOVERY_INTERVAL_MINUTES || 60),
);
const DISCOVERY_BATCH_SIZE = Math.min(8, Math.max(1, Number(process.env.DISCOVERY_BATCH_SIZE || 3)));
const SOURCE_SWEEP_INTERVAL_MINUTES = Math.max(
  15,
  Number(process.env.SOURCE_SWEEP_INTERVAL_MINUTES || 60),
);
const AUTO_SCHEDULER_ENABLED = String(process.env.AUTO_SCHEDULER_ENABLED || 'true').toLowerCase() !== 'false';

function computeNextWeeklyMonday(): string {
  const now = new Date();
  const targetDay = Number(process.env.WEEKLY_REPORT_DAY || 1); // Monday
  const diff = (targetDay - now.getDay() + 7) % 7 || 7;
  const next = new Date(now.getTime() + diff * 24 * 60 * 60 * 1000);
  next.setHours(7, 0, 0, 0);
  return next.toISOString();
}

let discoveryInFlight = false;
let sourceSweepInFlight = false;
let fullSyncInFlight = false;

function scheduleAutomation() {
  const syncIntervalMs = SYNC_INTERVAL_HOURS * 60 * 60 * 1000;
  const discoveryIntervalMs = DISCOVERY_INTERVAL_MINUTES * 60 * 1000;
  const sourceSweepIntervalMs = SOURCE_SWEEP_INTERVAL_MINUTES * 60 * 1000;
  const earliestIntervalMs = Math.min(discoveryIntervalMs, sourceSweepIntervalMs);
  let nextSync = new Date(Date.now() + earliestIntervalMs).toISOString();
  let nextReport = computeNextWeeklyMonday();
  store.setScheduleMetadata(nextSync, nextReport);

  if (!AUTO_SCHEDULER_ENABLED) {
    console.log('[Scheduler] AUTO_SCHEDULER_ENABLED=false — background automation paused.');
    return;
  }

  const runHourlyDiscovery = async () => {
    if (discoveryInFlight) return;
    discoveryInFlight = true;
    try {
      console.log(
        `[Scheduler] Running hourly multi-engine EU discovery + deep research (${DISCOVERY_BATCH_SIZE} country queries)...`,
      );
      const res = await runSearchDiscovery(undefined, DISCOVERY_BATCH_SIZE);
      console.log(`[Scheduler] Discovery finished: ${res.message}`);
    } catch (err) {
      console.error('[Scheduler] Hourly discovery failed:', err);
    } finally {
      discoveryInFlight = false;
      nextSync = new Date(Date.now() + earliestIntervalMs).toISOString();
      store.setScheduleMetadata(nextSync, computeNextWeeklyMonday());
    }
  };

  const runDueSourcesSweep = async () => {
    if (sourceSweepInFlight || fullSyncInFlight) return;
    sourceSweepInFlight = true;
    try {
      console.log('[Scheduler] Sweeping all due active monitored sources (pricing, socials, reviews, news)...');
      const res = await runAllSourcesSweep({ onlyDue: true, extractPriceChanges: true });
      console.log(
        `[Scheduler] Source sweep finished: checked ${res.sourcesChecked}/${res.totalActiveSources} active sources (changed: ${res.sourcesChanged}, price updates: ${res.pricesUpdated}, errors: ${res.errorsCount}).`,
      );
    } catch (err) {
      console.error('[Scheduler] Due source sweep failed:', err);
    } finally {
      sourceSweepInFlight = false;
      nextSync = new Date(Date.now() + earliestIntervalMs).toISOString();
      store.setScheduleMetadata(nextSync, computeNextWeeklyMonday());
    }
  };

  const runFullPeriodicSync = async () => {
    if (fullSyncInFlight) return;
    fullSyncInFlight = true;
    try {
      console.log('[Scheduler] Running full scheduled synchronization of 100% active sources, pricing, socials & news...');
      const res = await runAgentSync({ onlyDueSources: false, isScheduled: true });
      console.log(`[Scheduler] Full scheduled sync finished: ${res.message}`);
    } catch (err) {
      console.error('[Scheduler] Scheduled full sync failed:', err);
    } finally {
      fullSyncInFlight = false;
      nextSync = new Date(Date.now() + earliestIntervalMs).toISOString();
      store.setScheduleMetadata(nextSync, computeNextWeeklyMonday());
    }
  };

  // Startup warmup (45s after boot): automatically checks any unchecked/overdue sources without waiting for user clicks
  setTimeout(() => {
    void runDueSourcesSweep();
  }, 45_000);

  // Hourly multi-engine EU discovery + full deep research on every newly discovered operator
  setInterval(() => {
    void runHourlyDiscovery();
  }, discoveryIntervalMs);

  // Hourly sweep of all due monitored sources (pricing pages, social media, reviews, news, registries)
  setInterval(() => {
    void runDueSourcesSweep();
  }, sourceSweepIntervalMs);

  // Full 100% monitored-source archive, price-change diffing, AI news/fees & rotating deep operator refresh
  setInterval(() => {
    void runFullPeriodicSync();
  }, syncIntervalMs);

  // Weekly automatic PDF report check every 6 hours
  setInterval(async () => {
    try {
      const { weeklyReports } = await store.getReportsData();
      const latest = weeklyReports[0];
      const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
      if (!latest || Date.now() - new Date(latest.createdAt).getTime() >= sevenDaysMs) {
        console.log('[Scheduler] Generating automated weekly PDF summary...');
        await generateWeeklyPdfReport('auto_weekly');
      }
      nextReport = computeNextWeeklyMonday();
      store.setScheduleMetadata(nextSync, nextReport);
    } catch (err) {
      console.error('[Scheduler] Weekly PDF generation failed:', err);
    }
  }, 6 * 60 * 60 * 1000);
}

async function startServer() {
  await store.init();
  const initialReports = await store.getReportsData();
  if (initialReports.weeklyReports.length === 0) {
    try {
      await generateWeeklyPdfReport('auto_weekly');
    } catch (err) {
      console.warn('[Init] Initial weekly PDF generation skipped:', err);
    }
  }
  scheduleAutomation();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  const REFRESH_COOKIE_NAME = 'ffradar_rt';

  const configuredCorsOrigins = new Set(
    [
      ...(process.env.CORS_ORIGINS || '').split(','),
      process.env.APP_URL || '',
    ]
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        try {
          return new URL(s).origin;
        } catch {
          return '';
        }
      })
      .filter(Boolean),
  );

  const isAllowedOriginRequest = (req: express.Request, originHeader: string): string | null => {
    try {
      const parsedOrigin = new URL(originHeader);
      const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '');
      const serverHostname = hostHeader.split(':')[0].toLowerCase();
      const isSameHostname =
        Boolean(serverHostname) && parsedOrigin.hostname.toLowerCase() === serverHostname;
      const isAllowed =
        (parsedOrigin.protocol === 'https:' || parsedOrigin.protocol === 'http:') &&
        (isSameHostname || configuredCorsOrigins.has(parsedOrigin.origin));
      return isAllowed ? parsedOrigin.origin : null;
    } catch {
      return null;
    }
  };

  const parseCookies = (cookieHeader: string | undefined): Record<string, string> => {
    const out: Record<string, string> = {};
    if (!cookieHeader) return out;
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const key = part.slice(0, idx).trim();
      const rawVal = part.slice(idx + 1).trim();
      if (!key) continue;
      try {
        out[key] = decodeURIComponent(rawVal);
      } catch {
        out[key] = rawVal;
      }
    }
    return out;
  };

  const isHttpsContext = (req: express.Request): boolean => {
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const originHeader = String(req.headers.origin || '').toLowerCase();
    return Boolean(req.secure || forwardedProto === 'https' || originHeader.startsWith('https://'));
  };

  const setRefreshCookie = (
    req: express.Request,
    res: express.Response,
    token: string,
    maxAgeSeconds: number,
  ) => {
    const parts = [
      `${REFRESH_COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/api/auth',
      `Max-Age=${Math.max(60, Math.floor(maxAgeSeconds))}`,
      'HttpOnly',
    ];
    if (isHttpsContext(req)) {
      parts.push('Secure', 'SameSite=None', 'Partitioned');
    } else {
      parts.push('SameSite=Lax');
    }
    res.append('Set-Cookie', parts.join('; '));
  };

  const clearRefreshCookie = (req: express.Request, res: express.Response) => {
    const parts = [
      `${REFRESH_COOKIE_NAME}=`,
      'Path=/api/auth',
      'Max-Age=0',
      'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      'HttpOnly',
    ];
    if (isHttpsContext(req)) {
      parts.push('Secure', 'SameSite=None', 'Partitioned');
    } else {
      parts.push('SameSite=Lax');
    }
    res.append('Set-Cookie', parts.join('; '));
  };

  const verifyCookieCsrf = (req: express.Request): boolean => {
    const xrw = String(req.headers['x-requested-with'] || '').trim();
    if (!xrw) return false;
    const originHeader = req.headers.origin;
    if (originHeader && !isAllowedOriginRequest(req, originHeader)) {
      return false;
    }
    return true;
  };

  app.use((req, res, next) => {
    const originHeader = req.headers.origin;
    if (originHeader) {
      const allowedOrigin = isAllowedOriginRequest(req, originHeader);
      if (allowedOrigin) {
        res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  /* ==================== PUBLIC AUTH ENDPOINTS ==================== */

  app.post('/api/auth/login', async (req, res) => {
    try {
      const body = (req.body || {}) as { username?: string; password?: string };
      if (typeof body.username !== 'string' || typeof body.password !== 'string') {
        res.status(400).json({ error: 'Zadejte uživatelské jméno a heslo.' });
        return;
      }
      const tokens = await authenticateWithCredentials(store, body.username, body.password);
      if (!tokens) {
        res.status(401).json({ error: 'Neplatné přihlašovací údaje.' });
        return;
      }
      setRefreshCookie(req, res, tokens.refreshToken, tokens.inactivityTimeoutSeconds);
      res.json(tokens);
    } catch (err) {
      console.error('POST /api/auth/login error:', err);
      res.status(500).json({ error: 'Přihlášení selhalo.' });
    }
  });

  app.post('/api/auth/refresh', async (req, res) => {
    try {
      const body = (req.body || {}) as { refreshToken?: string };
      const bodyToken = typeof body.refreshToken === 'string' ? body.refreshToken.trim() : '';
      const cookies = parseCookies(req.headers.cookie);
      const cookieToken = cookies[REFRESH_COOKIE_NAME]?.trim() || '';

      if (cookieToken && !verifyCookieCsrf(req)) {
        res.status(403).json({ error: 'Neplatný zdroj požadavku.', code: 'CSRF_REJECTED' });
        return;
      }

      const tokenToUse = cookieToken || bodyToken;
      if (!tokenToUse) {
        res.status(401).json({ error: 'Chybí refresh token.', code: 'NO_SESSION' });
        return;
      }

      const result = await refreshAuthSession(store, tokenToUse);
      if (!result.tokens) {
        clearRefreshCookie(req, res);
        res.status(401).json({
          error:
            result.code === 'SESSION_IDLE_EXPIRED'
              ? 'Relace vypršela po 24 hodinách nečinnosti. Přihlaste se prosím znovu.'
              : 'Neplatný refresh token.',
          code: result.code || 'INVALID_REFRESH',
        });
        return;
      }
      setRefreshCookie(req, res, result.tokens.refreshToken, result.tokens.inactivityTimeoutSeconds);
      res.json(result.tokens);
    } catch (err) {
      console.error('POST /api/auth/refresh error:', err);
      res.status(500).json({ error: 'Obnovení relace selhalo.' });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    try {
      const body = (req.body || {}) as { refreshToken?: string };
      const bodyToken = typeof body.refreshToken === 'string' ? body.refreshToken.trim() : '';
      const cookies = parseCookies(req.headers.cookie);
      const cookieToken = cookies[REFRESH_COOKIE_NAME]?.trim() || '';

      if (cookieToken && !verifyCookieCsrf(req)) {
        res.status(403).json({ error: 'Neplatný zdroj požadavku.' });
        return;
      }

      const tokenToRevoke = cookieToken || bodyToken || undefined;
      await revokeSessionByRefreshOrId(store, {
        refreshToken: tokenToRevoke,
      });
      clearRefreshCookie(req, res);
      res.json({ ok: true });
    } catch (err) {
      console.error('POST /api/auth/logout error:', err);
      res.status(500).json({ error: 'Odhlášení selhalo.' });
    }
  });

  /* ==================== JWT GUARD FOR ALL /api/* ROUTES ==================== */

  const requireJwtAuth = createJwtAuthMiddleware(store);
  app.use('/api', requireJwtAuth);

  app.get('/api/auth/me', (req: AuthenticatedRequest, res) => {
    res.json({ user: req.authUser, sessionId: req.authSessionId });
  });

  app.post('/api/auth/change-password', async (req: AuthenticatedRequest, res) => {
    try {
      const body = (req.body || {}) as { currentPassword?: string; newPassword?: string };
      if (!req.authUser || !body.currentPassword || !body.newPassword) {
        res.status(400).json({ error: 'Vyplňte současné i nové heslo.' });
        return;
      }
      const out = await changeUserPassword(
        store,
        req.authUser.id,
        body.currentPassword,
        body.newPassword,
      );
      if (!out.ok) {
        res.status(400).json({ error: out.error || 'Změna hesla selhala.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('POST /api/auth/change-password error:', err);
      res.status(500).json({ error: 'Změna hesla selhala.' });
    }
  });

  /* ==================== LAZY / SCOPED DB-FIRST READ ENDPOINTS ==================== */

  app.get('/api/overview', async (_req, res) => {
    try {
      const overview = await store.getOverview();
      res.json(overview);
    } catch (err) {
      console.error('GET /api/overview error:', err);
      res.status(500).json({ error: 'Nepodařilo se načíst přehled.' });
    }
  });

  app.get('/api/tabs/comparison', async (_req, res) => {
    try {
      res.json(await store.getComparisonData());
    } catch (err) {
      console.error('GET /api/tabs/comparison error:', err);
      res.status(500).json({ error: 'Nepodařilo se načíst srovnání operátorů.' });
    }
  });

  app.get('/api/tabs/shipping', async (req, res) => {
    try {
      res.json(
        await store.getShippingData({
          country: typeof req.query.country === 'string' ? req.query.country : undefined,
          carrier: typeof req.query.carrier === 'string' ? req.query.carrier : undefined,
          deliveryType:
            typeof req.query.deliveryType === 'string' ? req.query.deliveryType : undefined,
        }),
      );
    } catch (err) {
      console.error('GET /api/tabs/shipping error:', err);
      res.status(500).json({ error: 'Nepodařilo se načíst tarify dopravy.' });
    }
  });

  app.get('/api/tabs/fees-reviews', async (req, res) => {
    try {
      res.json(
        await store.getFeesReviewsData(
          typeof req.query.providerId === 'string' ? req.query.providerId : undefined,
        ),
      );
    } catch (err) {
      console.error('GET /api/tabs/fees-reviews error:', err);
      res.status(500).json({ error: 'Nepodařilo se načíst poplatky a recenze.' });
    }
  });

  app.get('/api/tabs/news', async (req, res) => {
    try {
      res.json(
        await store.getNewsData({
          category: typeof req.query.category === 'string' ? req.query.category : undefined,
          providerId: typeof req.query.providerId === 'string' ? req.query.providerId : undefined,
          q: typeof req.query.q === 'string' ? req.query.q : undefined,
          limit: typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined,
        }),
      );
    } catch (err) {
      console.error('GET /api/tabs/news error:', err);
      res.status(500).json({ error: 'Nepodařilo se načíst zprávy.' });
    }
  });

  app.get('/api/tabs/finance-clients', async (req, res) => {
    try {
      res.json(
        await store.getFinanceClientsData(
          typeof req.query.providerId === 'string' ? req.query.providerId : undefined,
        ),
      );
    } catch (err) {
      console.error('GET /api/tabs/finance-clients error:', err);
      res.status(500).json({ error: 'Nepodařilo se načíst finance a klienty.' });
    }
  });

  app.get('/api/tabs/contacts', async (req, res) => {
    try {
      res.json(
        await store.getContactsData(
          typeof req.query.providerId === 'string' ? req.query.providerId : undefined,
        ),
      );
    } catch (err) {
      console.error('GET /api/tabs/contacts error:', err);
      res.status(500).json({ error: 'Nepodařilo se načíst kontakty.' });
    }
  });

  app.get('/api/tabs/sources', async (_req, res) => {
    try {
      res.json(await store.getSourcesData());
    } catch (err) {
      console.error('GET /api/tabs/sources error:', err);
      res.status(500).json({ error: 'Nepodařilo se načíst zdroje.' });
    }
  });

  app.get('/api/tabs/history', async (req, res) => {
    try {
      res.json(
        await store.getHistoryData({
          entityType: typeof req.query.entityType === 'string' ? req.query.entityType : undefined,
          providerId: typeof req.query.providerId === 'string' ? req.query.providerId : undefined,
          q: typeof req.query.q === 'string' ? req.query.q : undefined,
          limit: typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined,
        }),
      );
    } catch (err) {
      console.error('GET /api/tabs/history error:', err);
      res.status(500).json({ error: 'Nepodařilo se načíst historii změn.' });
    }
  });

  app.get('/api/tabs/reports', async (_req, res) => {
    try {
      res.json(await store.getReportsData());
    } catch (err) {
      console.error('GET /api/tabs/reports error:', err);
      res.status(500).json({ error: 'Nepodařilo se načíst týdenní reporty.' });
    }
  });

  app.get('/api/providers/:id/detail', async (req, res) => {
    try {
      const detail = await store.getProviderDetail(req.params.id);
      if (!detail) {
        res.status(404).json({ error: 'Operátor nebyl nalezen.' });
        return;
      }
      res.json(detail);
    } catch (err) {
      console.error('GET /api/providers/:id/detail error:', err);
      res.status(500).json({ error: 'Nepodařilo se načíst detail operátora.' });
    }
  });

  app.get('/api/providers/:id/price-lists', async (req, res) => {
    try {
      const versions = await store.getProviderPriceListVersions(req.params.id);
      res.json({ versions });
    } catch (err) {
      console.error('GET /api/providers/:id/price-lists error:', err);
      res.status(500).json({ error: 'Nepodařilo se načíst verze ceníků.' });
    }
  });

  app.get('/api/providers/:id/price-lists/:versionId/download', async (req, res) => {
    try {
      const result = await store.getPriceListVersionForDownload(
        req.params.id,
        req.params.versionId,
      );
      if (!result) {
        res.status(404).json({ error: 'Požadovaná verze ceníku nebyla nalezena.' });
        return;
      }
      const format = String(req.query.format || 'pdf').toLowerCase() === 'csv' ? 'csv' : 'pdf';
      const lang: AppLanguage = String(req.query.lang || '').toLowerCase() === 'en' ? 'en' : 'cs';
      const slug = result.provider.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || result.provider.id;
      const baseName = `pricelist-${slug}-v${result.version.versionNumber}-${result.version.effectiveDate}`;

      if (format === 'csv') {
        const csv = generatePriceListCsv(result.provider, result.version, lang);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${baseName}.csv"`);
        res.send(csv);
        return;
      }

      const pdfBuffer = await generatePriceListPdfBuffer(result.provider, result.version, lang);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${baseName}.pdf"`);
      res.send(pdfBuffer);
    } catch (err) {
      console.error('GET /api/providers/:id/price-lists/:versionId/download error:', err);
      res.status(500).json({ error: 'Nepodařilo se vygenerovat soubor ceníku.' });
    }
  });

  app.post('/api/providers/:id/price-lists/snapshot', async (req, res) => {
    try {
      const body = (req.body || {}) as { note?: string };
      const created = await store.createPriceListVersionSnapshot({
        providerId: req.params.id,
        note: typeof body.note === 'string' ? body.note.trim().slice(0, 300) : undefined,
      });
      if (!created) {
        res.status(404).json({ error: 'Operátor nebo jeho ceny nebyly nalezeny.' });
        return;
      }
      res.json({ version: created, dashboard: await store.getOverview() });
    } catch (err) {
      console.error('POST /api/providers/:id/price-lists/snapshot error:', err);
      res.status(500).json({ error: 'Nepodařilo se uložit novou verzi ceníku.' });
    }
  });

  app.get('/api/dashboard', async (_req, res) => {
    try {
      const overview = await store.getOverview();
      res.json(overview);
    } catch (err) {
      console.error('GET /api/dashboard error:', err);
      res.status(500).json({ error: 'Nepodařilo se načíst přehled.' });
    }
  });

  app.post('/api/sync', async (req, res) => {
    try {
      const body = req.body as {
        sourceId?: string;
        providerId?: string;
        customTopic?: string;
      };
      const result = await runAgentSync({
        sourceId: typeof body.sourceId === 'string' ? body.sourceId : undefined,
        providerId: typeof body.providerId === 'string' ? body.providerId : undefined,
        customTopic: typeof body.customTopic === 'string' ? body.customTopic.slice(0, 220) : undefined,
      });
      const dashboard = await store.getOverview();
      res.json({ result, dashboard });
    } catch (err) {
      console.error('POST /api/sync error:', err);
      const message = err instanceof Error ? err.message : 'Synchronizace selhala.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/countries', (_req, res) => {
    res.json({
      countries: COUNTRY_CODEBOOK.map(({ code, nameCs, nameEn, regionLabel }) => ({
        code,
        nameCs,
        nameEn,
        regionLabel,
      })),
    });
  });

  app.post('/api/providers/:id/full-research', async (req, res) => {
    try {
      const result = await runFullOperatorResearch(req.params.id);
      const dashboard = await store.getOverview();
      res.json({ result, dashboard });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Kompletní rešerše operátora selhala.';
      res.status(400).json({ error: message });
    }
  });

  app.patch('/api/providers/:id', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        name?: string;
        autoDetectName?: boolean;
      };
      const detail = await store.getProviderDetail(req.params.id);
      if (!detail) {
        res.status(404).json({ error: 'Operátor nebyl nalezen.' });
        return;
      }

      let targetName = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
      let autoDetected = false;

      if (body.autoDetectName) {
        const resolved = await resolveOfficialCompanyName({
          websiteUrl: detail.provider.websiteUrl,
          hintName: detail.provider.name,
        });
        targetName = resolved.officialName;
        autoDetected = true;
      }

      if (!targetName || targetName.length < 2) {
        res.status(400).json({ error: 'Zadejte platný název operátora (alespoň 2 znaky).' });
        return;
      }

      const updated = await store.updateProvider(req.params.id, { name: targetName });
      if (!updated) {
        res.status(404).json({ error: 'Operátor nebyl nalezen.' });
        return;
      }

      const dashboard = await store.getOverview();
      res.json({
        provider: updated.provider,
        previousName: updated.previousName,
        autoDetected,
        dashboard,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Úprava operátora selhala.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/providers/research', async (req, res) => {
    try {
      const { name, country, websiteUrl } = req.body as {
        name?: string;
        country?: string;
        websiteUrl?: string;
      };
      if (!websiteUrl?.trim()) {
        res.status(400).json({ error: 'Vyplňte platnou URL webu operátora.' });
        return;
      }
      await validateSafePublicUrl(websiteUrl.trim());
      const out = await researchAndAddProvider({
        name: name?.trim() ? name.trim().slice(0, 120) : undefined,
        country: country?.trim() ? country.trim().slice(0, 80) : undefined,
        websiteUrl: websiteUrl.trim(),
      });
      const dashboard = await store.getOverview();
      res.status(201).json({ ...out, dashboard });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Nepodařilo se přidat operátora.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/sources', async (req, res) => {
    try {
      const body = req.body as {
        name?: string;
        url?: string;
        providerId?: string | null;
        sourceType?: SourceType;
        language?: string;
        checkFrequency?: 'daily' | 'weekly';
        notes?: string;
      };
      if (!body.name?.trim() || !body.url?.trim()) {
        res.status(400).json({ error: 'Vyplňte název zdroje a platnou URL adresu.' });
        return;
      }
      const parsed = await validateSafePublicUrl(body.url.trim());
      const dash = await store.getOverview();
      const matchedProvider = body.providerId
        ? dash.providers.find((p) => p.id === body.providerId)
        : null;

      const { snapshot, plainText, liveFetched } = await fetchAndArchiveUrl(
        parsed.toString(),
        body.name.trim(),
      );
      await store.addArchive(snapshot);

      const detectedLanguage = (
        body.language?.trim() ||
        snapshot.originalLanguage ||
        'EN'
      )
        .toUpperCase()
        .slice(0, 16);

      // Automatically detect country/region from crawled web content & URL using the unified codebook
      const detectedCountry = detectCountryFromWebContent({
        url: parsed.toString(),
        title: snapshot.title || body.name.trim(),
        text: plainText,
        language: detectedLanguage,
        providerCountry: matchedProvider?.country || null,
      });

      const newSource: MonitoredSource = {
        id: `src_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        providerId: matchedProvider?.id ?? null,
        providerName: matchedProvider?.name ?? 'Globální / EU trh',
        name: body.name.trim().slice(0, 200),
        url: parsed.toString(),
        sourceType: body.sourceType || 'zpravodajstvi',
        language: detectedLanguage,
        region: detectedCountry.regionLabel,
        checkFrequency: body.checkFrequency === 'weekly' ? 'weekly' : 'daily',
        active: true,
        lastCheckedAt: snapshot.fetchedAt,
        lastStatus: liveFetched ? 'ok' : 'warning',
        lastHttpCode: snapshot.httpStatus,
        lastArchiveId: snapshot.id,
        itemsExtracted: 1,
        notes: (body.notes || '').trim().slice(0, 400),
      };

      await store.addMonitoredSource(newSource);
      const dashboard = await store.getOverview();
      res.status(201).json({
        source: newSource,
        detectedCountry: {
          code: detectedCountry.code,
          nameCs: detectedCountry.nameCs,
          nameEn: detectedCountry.nameEn,
          regionLabel: detectedCountry.regionLabel,
        },
        dashboard,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Nepodařilo se přidat zdroj.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/search-queries', async (req, res) => {
    try {
      const body = req.body as {
        query?: string;
        language?: string;
        scope?: SearchQueryScope;
        autoAddProviders?: boolean;
        notes?: string;
      };
      if (!body.query?.trim()) {
        res.status(400).json({ error: 'Zadejte vyhledávací frázi.' });
        return;
      }
      const queryText = body.query.trim().slice(0, 320);
      const queryLang = (body.language || 'EN').trim().slice(0, 16);
      const detectedCountry = detectCountryFromQuery(queryText, queryLang);

      const sq: SearchQuerySource = {
        id: `sq_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        query: queryText,
        language: queryLang,
        region: detectedCountry.regionLabel,
        scope: body.scope || 'discover_providers',
        autoAddProviders: body.autoAddProviders !== false,
        active: true,
        lastRunAt: null,
        lastStatus: 'pending',
        providersDiscovered: 0,
        sourcesDiscovered: 0,
        newsDiscovered: 0,
        contactsDiscovered: 0,
        notes: (body.notes || '').trim().slice(0, 320),
      };
      await store.addSearchQuery(sq);
      const dashboard = await store.getOverview();
      res.status(201).json({ searchQuery: sq, dashboard });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Nepodařilo se přidat vyhledávací frázi.';
      res.status(400).json({ error: message });
    }
  });

  app.patch('/api/search-queries/:id', async (req, res) => {
    try {
      const body = req.body as { active?: boolean; autoAddProviders?: boolean };
      const updated = await store.updateSearchQuery(req.params.id, {
        ...(typeof body.active === 'boolean' ? { active: body.active } : {}),
        ...(typeof body.autoAddProviders === 'boolean'
          ? { autoAddProviders: body.autoAddProviders }
          : {}),
      });
      if (!updated) {
        res.status(404).json({ error: 'Vyhledávací fráze nebyla nalezena.' });
        return;
      }
      const dashboard = await store.getOverview();
      res.json({ searchQuery: updated, dashboard });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Úprava fráze selhala.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/search-queries/run', async (req, res) => {
    try {
      const body = req.body as { queryId?: string };
      const result = await runSearchDiscovery(
        typeof body.queryId === 'string' && body.queryId.trim() ? body.queryId.trim() : undefined,
      );
      const dashboard = await store.getOverview();
      res.json({ result, dashboard });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'AI vyhledávání podle frází selhalo.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/contacts', async (req, res) => {
    try {
      const body = req.body as Partial<ContactPerson>;
      if (!body.providerId || !body.fullName?.trim() || !body.position?.trim()) {
        res.status(400).json({ error: 'Vyplňte operátora, jméno osoby a pozici.' });
        return;
      }
      const srcUrl = body.sourceUrl?.trim() || 'https://www.linkedin.com';
      await validateSafePublicUrl(srcUrl);

      const contact: ContactPerson = {
        id: `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        providerId: body.providerId,
        fullName: body.fullName.trim().slice(0, 160),
        position: body.position.trim().slice(0, 160),
        department: (body.department || 'Obchod').trim().slice(0, 100),
        email: (body.email || '').trim().slice(0, 160),
        phone: (body.phone || '').trim().slice(0, 60),
        linkedinUrl: (body.linkedinUrl || '').trim().slice(0, 300),
        location: (body.location || 'EU').trim().slice(0, 100),
        sourceUrl: srcUrl,
        sourceName: (body.sourceName || 'Ruční záznam / Web').trim().slice(0, 160),
        archiveId: null,
        updatedAt: new Date().toISOString(),
      };
      await store.addContact(contact);
      const dashboard = await store.getOverview();
      res.status(201).json({ contact, dashboard });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Nepodařilo se uložit kontakt.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/contacts/discover-linkedin', async (req, res) => {
    try {
      const body = req.body as { providerId?: string };
      const result = await discoverLinkedInContacts(
        typeof body.providerId === 'string' && body.providerId.trim()
          ? body.providerId.trim()
          : undefined,
      );
      const dashboard = await store.getOverview();
      res.json({ result, dashboard });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Dohledání kontaktů na LinkedInu selhalo.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/clients', async (req, res) => {
    try {
      const body = req.body as Partial<ClientReference> & { servicesText?: string };
      if (!body.providerId || !body.clientName?.trim() || !body.sinceDate?.trim()) {
        res.status(400).json({ error: 'Vyplňte operátora, název klienta a datum začátku spolupráce.' });
        return;
      }
      const srcUrl = body.sourceUrl?.trim() || 'https://or.justice.cz';
      await validateSafePublicUrl(srcUrl);

      const services = Array.isArray(body.services)
        ? body.services
        : (body.servicesText || 'B2C fulfillment')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);

      const client: ClientReference = {
        id: `cli_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        providerId: body.providerId,
        clientName: body.clientName.trim().slice(0, 180),
        industry: (body.industry || 'E-commerce').trim().slice(0, 120),
        country: (body.country || 'CZ').trim().slice(0, 40),
        sinceDate: body.sinceDate.trim().slice(0, 20),
        untilDate: body.untilDate ? String(body.untilDate).trim().slice(0, 20) : null,
        status:
          body.status === 'historical' || body.status === 'unverified' ? body.status : 'active',
        verificationNote: (body.verificationNote || 'Ručně ověřený záznam se zdrojovou URL.').trim().slice(0, 260),
        lastVerifiedAt: new Date().toISOString(),
        services,
        clientRevenueEurM:
          body.clientRevenueEurM !== undefined && body.clientRevenueEurM !== null && String(body.clientRevenueEurM) !== ''
            ? Number(body.clientRevenueEurM)
            : null,
        annualParcels:
          body.annualParcels !== undefined && body.annualParcels !== null && String(body.annualParcels) !== ''
            ? Number(body.annualParcels)
            : null,
        annualUnits:
          body.annualUnits !== undefined && body.annualUnits !== null && String(body.annualUnits) !== ''
            ? Number(body.annualUnits)
            : null,
        skuCount:
          body.skuCount !== undefined && body.skuCount !== null && String(body.skuCount) !== ''
            ? Number(body.skuCount)
            : null,
        notes: (body.notes || '').trim().slice(0, 400),
        sourceName: (body.sourceName || 'Výroční zpráva / Case study').trim().slice(0, 160),
        sourceUrl: srcUrl,
        archiveId: null,
        updatedAt: new Date().toISOString(),
      };
      await store.addClient(client);
      const dashboard = await store.getOverview();
      res.status(201).json({ client, dashboard });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Nepodařilo se uložit klienta.';
      res.status(400).json({ error: message });
    }
  });

  app.patch('/api/clients/:id', async (req, res) => {
    try {
      const body = req.body as {
        status?: 'active' | 'historical' | 'unverified';
        untilDate?: string | null;
        verificationNote?: string;
      };
      const updated = await store.updateClient(req.params.id, {
        ...(body.status ? { status: body.status } : {}),
        ...(body.untilDate !== undefined ? { untilDate: body.untilDate } : {}),
        ...(typeof body.verificationNote === 'string'
          ? { verificationNote: body.verificationNote.slice(0, 260) }
          : {}),
        lastVerifiedAt: new Date().toISOString(),
      });
      if (!updated) {
        res.status(404).json({ error: 'Klient nebyl nalezen.' });
        return;
      }
      const dashboard = await store.getOverview();
      res.json({ client: updated, dashboard });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Úprava klienta selhala.';
      res.status(400).json({ error: message });
    }
  });

  app.delete('/api/clients/:id', async (req, res) => {
    try {
      const reason =
        typeof req.query.reason === 'string' && req.query.reason.trim()
          ? req.query.reason.trim().slice(0, 200)
          : 'Odebráno uživatelem (neaktuální / vlastní sklad)';
      const ok = await store.deleteClient(req.params.id, reason);
      if (!ok) {
        res.status(404).json({ error: 'Klient nebyl nalezen.' });
        return;
      }
      const dashboard = await store.getOverview();
      res.json({ ok: true, dashboard });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Odebrání klienta selhalo.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/clients/verify', async (req, res) => {
    try {
      const body = req.body as { providerId?: string };
      const result = await verifyClientsWithAI(
        typeof body.providerId === 'string' && body.providerId.trim()
          ? body.providerId.trim()
          : undefined,
      );
      const dashboard = await store.getOverview();
      res.json({ result, dashboard });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ověření klientů selhalo.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/clients/discover', async (req, res) => {
    try {
      const body = req.body as { providerId?: string };
      const result = await discoverVerifiedClientsWithAI(
        typeof body.providerId === 'string' && body.providerId.trim()
          ? body.providerId.trim()
          : undefined,
      );
      const dashboard = await store.getOverview();
      res.json({ result, dashboard });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Dohledání ověřených klientů selhalo.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/financials', async (req, res) => {
    try {
      const body = req.body as Partial<FinancialReport>;
      if (!body.providerId || !body.fiscalYear || body.revenueEurM === undefined) {
        res.status(400).json({ error: 'Vyplňte operátora, fiskální rok a obrat v mil. EUR.' });
        return;
      }
      const srcUrl = body.sourceUrl?.trim() || 'https://or.justice.cz';
      await validateSafePublicUrl(srcUrl);

      const report: FinancialReport = {
        id: `fin_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        providerId: body.providerId,
        fiscalYear: Number(body.fiscalYear),
        revenueEurM: Number(body.revenueEurM),
        ebitdaEurM: body.ebitdaEurM !== undefined && body.ebitdaEurM !== null ? Number(body.ebitdaEurM) : null,
        netProfitEurM:
          body.netProfitEurM !== undefined && body.netProfitEurM !== null
            ? Number(body.netProfitEurM)
            : null,
        yoyGrowthPct:
          body.yoyGrowthPct !== undefined && body.yoyGrowthPct !== null
            ? Number(body.yoyGrowthPct)
            : null,
        employees: body.employees !== undefined && body.employees !== null ? Number(body.employees) : null,
        annualParcelsM:
          body.annualParcelsM !== undefined && body.annualParcelsM !== null
            ? Number(body.annualParcelsM)
            : null,
        reportTitle: (body.reportTitle || `Výroční zpráva ${body.fiscalYear}`).trim().slice(0, 240),
        sourceName: (body.sourceName || 'Obchodní rejstřík').trim().slice(0, 160),
        sourceUrl: srcUrl,
        archiveId: null,
        updatedAt: new Date().toISOString(),
      };

      await store.addFinancial(report);
      const dashboard = await store.getOverview();
      res.status(201).json({ report, dashboard });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Nepodařilo se uložit finanční výsledek.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/prices/update', async (req, res) => {
    try {
      const body = req.body as {
        providerId?: string;
        serviceType?: ServicePrice['serviceType'];
        priceEur?: number;
        sourceUrl?: string;
        sourceName?: string;
      };
      if (!body.providerId || !body.serviceType || typeof body.priceEur !== 'number' || body.priceEur < 0) {
        res.status(400).json({ error: 'Neplatné parametry pro aktualizaci ceny.' });
        return;
      }
      const srcUrl = body.sourceUrl?.trim() || 'https://www.skladon.cz';
      await validateSafePublicUrl(srcUrl);
      const updated = await store.updatePrice(
        body.providerId,
        body.serviceType,
        body.priceEur,
        srcUrl,
        body.sourceName?.trim() || 'Aktualizovaný ceník',
        null,
      );
      if (!updated) {
        res.status(404).json({ error: 'Cenová položka nebyla nalezena.' });
        return;
      }
      const dashboard = await store.getOverview();
      res.json({ price: updated, dashboard });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Aktualizace ceny selhala.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/shipping', async (req, res) => {
    try {
      const body = req.body as Partial<ShippingRate>;
      if (
        !body.providerId ||
        !body.destinationCountry?.trim() ||
        !body.carrier?.trim() ||
        body.priceUpTo1kgEur === undefined ||
        body.priceUpTo2kgEur === undefined
      ) {
        res.status(400).json({
          error: 'Vyplňte operátora, cílovou zemi, přepravce a ceny alespoň pro 1 kg a 2 kg.',
        });
        return;
      }

      const p1 = Number(body.priceUpTo1kgEur);
      const p2 = Number(body.priceUpTo2kgEur);
      const p5 =
        body.priceUpTo5kgEur !== undefined && String(body.priceUpTo5kgEur) !== ''
          ? Number(body.priceUpTo5kgEur)
          : Number((p2 * 1.2).toFixed(2));
      const p10 =
        body.priceUpTo10kgEur !== undefined && String(body.priceUpTo10kgEur) !== ''
          ? Number(body.priceUpTo10kgEur)
          : Number((p5 * 1.28).toFixed(2));
      const fuel =
        body.fuelSurchargePct !== undefined && String(body.fuelSurchargePct) !== ''
          ? Number(body.fuelSurchargePct)
          : 5.0;
      const cod =
        body.codFeeEur !== undefined && body.codFeeEur !== null && String(body.codFeeEur) !== ''
          ? Number(body.codFeeEur)
          : null;

      if (
        !Number.isFinite(p1) ||
        p1 < 0 ||
        !Number.isFinite(p2) ||
        p2 < 0 ||
        !Number.isFinite(p5) ||
        p5 < 0 ||
        !Number.isFinite(p10) ||
        p10 < 0 ||
        !Number.isFinite(fuel) ||
        fuel < 0 ||
        (cod !== null && (!Number.isFinite(cod) || cod < 0))
      ) {
        res.status(400).json({ error: 'Ceny, dobírka i palivový příplatek musí být nezáporná čísla.' });
        return;
      }

      const srcUrl = body.sourceUrl?.trim() || 'https://www.skladon.cz/cenik-fulfillmentu';
      await validateSafePublicUrl(srcUrl);

      const destCode = body.destinationCountry.trim().toUpperCase().slice(0, 4);
      const destLabel = (body.destinationLabel || destCode).trim().slice(0, 80);

      const rate: ShippingRate = {
        id: `shp_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        providerId: body.providerId,
        destinationCountry: destCode,
        destinationLabel: destLabel,
        carrier: body.carrier.trim().slice(0, 120),
        deliveryType: body.deliveryType === 'pudo' ? 'pudo' : 'home',
        priceUpTo1kgEur: Number(p1.toFixed(2)),
        priceUpTo2kgEur: Number(p2.toFixed(2)),
        priceUpTo5kgEur: Number(p5.toFixed(2)),
        priceUpTo10kgEur: Number(p10.toFixed(2)),
        codFeeEur: cod !== null ? Number(cod.toFixed(2)) : null,
        fuelSurchargePct: Number(fuel.toFixed(2)),
        transitDays: (body.transitDays || 'D+1–2').trim().slice(0, 40),
        notes: (body.notes || '').trim().slice(0, 320),
        sourceName: (body.sourceName || 'Ručně zadaný tarif dopravy').trim().slice(0, 160),
        sourceUrl: srcUrl,
        archiveId: null,
        updatedAt: new Date().toISOString(),
      };

      const saved = await store.addOrUpdateShippingRate(rate);
      const dashboard = await store.getOverview();
      res.status(201).json({ rate: saved, dashboard });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Uložení tarifu dopravy selhalo.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/shipping/research', async (req, res) => {
    try {
      const body = req.body as {
        destinationCountry?: string;
        carrier?: string;
        providerId?: string;
      };
      const result = await researchShippingRatesWithAI({
        destinationCountry:
          typeof body.destinationCountry === 'string' && body.destinationCountry.trim()
            ? body.destinationCountry.trim()
            : 'DE',
        carrier: typeof body.carrier === 'string' && body.carrier.trim() ? body.carrier.trim() : undefined,
        providerId:
          typeof body.providerId === 'string' && body.providerId.trim()
            ? body.providerId.trim()
            : undefined,
      });
      const dashboard = await store.getOverview();
      res.json({ result, dashboard });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'AI dohledání tarifů dopravy selhalo.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/archives/:id/content', async (req, res) => {
    try {
      const snap = await store.getArchiveById(req.params.id);
      if (!snap) {
        res.status(404).json({ error: 'Archivovaný záznam nebyl nalezen.' });
        return;
      }
      const rawLang = String(req.query.lang || 'original').toLowerCase();
      const requestedVariant: ArchiveVariantKey =
        rawLang === 'cs' || rawLang === 'en' ? rawLang : 'original';
      const { content, fileName, resolvedVariant } = await readArchiveVariant(
        snap,
        requestedVariant,
      );
      res.json({ snapshot: snap, content, activeVariant: resolvedVariant, fileName });
    } catch (err) {
      console.error('GET /api/archives/:id/content error:', err);
      res.status(500).json({ error: 'Nepodařilo se načíst archivovaný obsah.' });
    }
  });

  app.get('/api/archives/:id/download', async (req, res) => {
    try {
      const snap = await store.getArchiveById(req.params.id);
      if (!snap) {
        res.status(404).json({ error: 'Archivovaný soubor nebyl nalezen.' });
        return;
      }
      const rawLang = String(req.query.lang || 'original').toLowerCase();
      const requestedVariant: ArchiveVariantKey =
        rawLang === 'cs' || rawLang === 'en' ? rawLang : 'original';
      const { content, fileName, resolvedVariant } = await readArchiveVariant(
        snap,
        requestedVariant,
      );
      res.setHeader(
        'Content-Type',
        resolvedVariant === 'original'
          ? snap.contentType || 'text/plain; charset=utf-8'
          : 'text/plain; charset=utf-8',
      );
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(content);
    } catch (err) {
      console.error('GET /api/archives/:id/download error:', err);
      res.status(500).json({ error: 'Chyba při stahování archivního souboru.' });
    }
  });

  app.post('/api/archives/:id/translate', async (req, res) => {
    try {
      const snap = await store.getArchiveById(req.params.id);
      if (!snap) {
        res.status(404).json({ error: 'Archivovaný záznam nebyl nalezen.' });
        return;
      }
      const updated = await ensureSnapshotVariants(snap, undefined, { forceAi: true });
      await store.addArchive(updated);
      const dashboard = await store.getOverview();
      res.json({ snapshot: updated, dashboard });
    } catch (err) {
      console.error('POST /api/archives/:id/translate error:', err);
      const message =
        err instanceof Error ? err.message : 'Nepodařilo se vygenerovat jazykové mutace archivu.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/reports/generate', async (req, res) => {
    try {
      const body = (req.body || {}) as { lang?: string };
      const lang: AppLanguage = body.lang === 'en' ? 'en' : 'cs';
      const report = await generateWeeklyPdfReport('manual', lang);
      const dashboard = await store.getOverview();
      res.status(201).json({ report, dashboard });
    } catch (err) {
      console.error('POST /api/reports/generate error:', err);
      res.status(500).json({ error: 'Nepodařilo se vygenerovat týdenní PDF shrnutí.' });
    }
  });

  app.get('/api/reports/:id/download', async (req, res) => {
    try {
      const report = await store.getWeeklyReportById(req.params.id);
      if (!report) {
        res.status(404).json({ error: 'Týdenní PDF report nebyl nalezen.' });
        return;
      }
      const filePath = await getReportFilePath(report.fileName);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'PDF soubor na disku chybí.' });
        return;
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${report.fileName}"`);
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      console.error('GET /api/reports/:id/download error:', err);
      res.status(500).json({ error: 'Chyba při stahování PDF reportu.' });
    }
  });

  app.get('/api/schema.sql', (_req, res) => {
    const sqlPath = getSchemaSqlPath();
    res.setHeader('Content-Type', 'text/sql; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="fulfillradar_mariadb_schema.sql"');
    if (fs.existsSync(sqlPath)) {
      fs.createReadStream(sqlPath).pipe(res);
      return;
    }
    res.send(MARIADB_SCHEMA_SQL);
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    const distIndex = path.join(distDir, 'index.html');
    if (fs.existsSync(distIndex)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(distIndex);
      });
    } else {
      app.get('/', (_req, res) => {
        res.json({
          service: 'FulfillRadar EU API',
          status: 'ok',
          dashboardEndpoint: '/api/dashboard',
        });
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const sslKeyPath = process.env.SSL_KEY_PATH?.trim();
  const sslCertPath = process.env.SSL_CERT_PATH?.trim();
  const sslCaPath = process.env.SSL_CA_PATH?.trim();

  if (sslKeyPath && sslCertPath) {
    try {
      if (!fs.existsSync(sslKeyPath) || !fs.existsSync(sslCertPath)) {
        console.warn(
          '[FulfillRadar EU] SSL_KEY_PATH or SSL_CERT_PATH does not exist on disk — falling back to HTTP.',
        );
      } else {
        const key = fs.readFileSync(sslKeyPath, 'utf8');
        const cert = fs.readFileSync(sslCertPath, 'utf8');
        if (cert.includes('BEGIN CERTIFICATE REQUEST')) {
          console.warn(
            '[FulfillRadar EU] SSL_CERT_PATH points to a .csr (Certificate Signing Request) instead of a signed X.509 certificate (.crt/.pem) — falling back to HTTP.',
          );
        } else {
          const ca = sslCaPath && fs.existsSync(sslCaPath) ? fs.readFileSync(sslCaPath, 'utf8') : undefined;
          https.createServer({ key, cert, ...(ca ? { ca } : {}) }, app).listen(APP_PORT, '0.0.0.0', () => {
            console.log(`[FulfillRadar EU] HTTPS server listening on https://0.0.0.0:${APP_PORT}`);
          });
          return;
        }
      }
    } catch (err) {
      console.warn(
        '[FulfillRadar EU] Failed to initialize HTTPS with SSL_KEY_PATH/SSL_CERT_PATH — falling back to HTTP:',
        err instanceof Error ? err.message : err,
      );
    }
  }

  app.listen(APP_PORT, '0.0.0.0', () => {
    console.log(`[FulfillRadar EU] Server listening on http://0.0.0.0:${APP_PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
