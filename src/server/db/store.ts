import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import mysql from 'mysql2/promise';
import type {
  ArchivedSnapshot,
  ChangeHistoryEntry,
  ClientReference,
  ContactPerson,
  CustomerReview,
  DashboardCounts,
  DashboardPayload,
  FinancialReport,
  HiddenFee,
  MonitoredSource,
  NewsItem,
  OverviewPayload,
  PriceListVersion,
  Provider,
  ProviderDetailPayload,
  SearchQuerySource,
  ServicePrice,
  ShippingRate,
  WeeklyReportRecord,
} from '../../types/fulfillment.ts';
import { ensureStorageDirs, saveTextArchive } from '../services/archiver.ts';
import {
  ensureBootstrapUser,
  type AuthPersistenceAdapter,
  type StoredSessionRecord,
  type StoredUserRecord,
} from '../services/auth.ts';
import {
  buildInitialPriceListVersions,
  buildNextPriceListVersion,
} from '../services/priceListService.ts';
import { detectLanguageCode } from '../services/translator.ts';
import {
  mapArchiveRow,
  mapClientRow,
  mapContactRow,
  mapFinancialRow,
  mapHiddenFeeRow,
  mapHistoryRow,
  mapNewsRow,
  mapPriceListVersionRow,
  mapPriceRow,
  mapProviderRow,
  mapReportRow,
  mapReviewRow,
  mapSearchQueryRow,
  mapSessionRow,
  mapShippingRateRow,
  mapSourceRow,
  mapUserRow,
} from './rowMappers.ts';
import { buildSeedData } from './seedData.ts';
import { MARIADB_SCHEMA_SQL } from './schemaSql.ts';
import { SEED_ARCHIVE_EN_TEXTS, SEED_NEWS_TRANSLATIONS } from './seedTranslations.ts';

interface PersistedState {
  lastSyncAt: string | null;
  providers: Provider[];
  prices: ServicePrice[];
  shippingRates: ShippingRate[];
  hiddenFees: HiddenFee[];
  reviews: CustomerReview[];
  news: NewsItem[];
  contacts: ContactPerson[];
  financials: FinancialReport[];
  clients: ClientReference[];
  sources: MonitoredSource[];
  searchQueries: SearchQuerySource[];
  archives: ArchivedSnapshot[];
  changeHistory: ChangeHistoryEntry[];
  weeklyReports: WeeklyReportRecord[];
  priceListVersions?: PriceListVersion[];
  users?: StoredUserRecord[];
  sessions?: StoredSessionRecord[];
}

const LOCAL_DB_PATH = path.resolve(process.cwd(), '.data/store.json');

function toMysqlDatetime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 19).replace('T', ' ');
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function fromMysqlDate(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? new Date().toISOString() : val.toISOString();
  }
  const str = String(val).trim();
  if (!str) return new Date().toISOString();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)) {
    const parsed = new Date(str.replace(' ', 'T') + 'Z');
    return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
  }
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

function parseJsonArray<T>(val: unknown): T[] {
  if (Array.isArray(val)) return val as T[];
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseJsonObject<T>(val: unknown): T | undefined {
  if (val && typeof val === 'object' && !Array.isArray(val)) return val as T;
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as T;
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function applyNewsSeedTranslations(items: NewsItem[]): boolean {
  let changed = false;
  for (const n of items) {
    const patch = SEED_NEWS_TRANSLATIONS[n.id];
    if (patch) {
      if (!n.titleEn) {
        n.titleEn = patch.titleEn;
        changed = true;
      }
      if (!n.summaryEn) {
        n.summaryEn = patch.summaryEn;
        changed = true;
      }
      if (!Array.isArray(n.keyFactsEn) || n.keyFactsEn.length === 0) {
        n.keyFactsEn = patch.keyFactsEn;
        changed = true;
      }
      if (!n.titleOriginal && patch.titleOriginal) {
        n.titleOriginal = patch.titleOriginal;
        changed = true;
      }
      if (!n.summaryOriginal && patch.summaryOriginal) {
        n.summaryOriginal = patch.summaryOriginal;
        changed = true;
      }
      if (patch.originalLanguage && !n.language) {
        n.language = patch.originalLanguage;
        changed = true;
      }
    }
  }
  return changed;
}

function buildSeedEnFallback(title: string, sourceUrl: string, csText: string, origLang: string): string {
  return [
    `SOURCE: ${sourceUrl}`,
    `TITLE: ${title}`,
    `ORIGINAL LANGUAGE: ${origLang} | EDITION: English (EN)`,
    '---',
    csText,
  ].join('\n');
}

interface CacheEntry<T = unknown> {
  value: T;
  expiresAt: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes max TTL (cleared immediately on DB update)
const FINGERPRINT_THROTTLE_MS = 2000; // Check DB freshness at most once every 2s

class FulfillmentStore implements AuthPersistenceAdapter {
  private pool: mysql.Pool | null = null;
  private engine: 'mariadb' | 'local_json' = 'local_json';
  private mariadbConfigured = false;
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private nextSyncAt: string | null = null;
  private nextWeeklyReportAt: string | null = null;
  private queryCache = new Map<string, CacheEntry>();
  private lastDbFingerprint: string | null = null;
  private lastFingerprintCheckAt = 0;
  private dbStateLoadedFingerprint: string | null = null;
  private state: PersistedState = {
    lastSyncAt: null,
    providers: [],
    prices: [],
    shippingRates: [],
    hiddenFees: [],
    reviews: [],
    news: [],
    contacts: [],
    financials: [],
    clients: [],
    sources: [],
    searchQueries: [],
    archives: [],
    changeHistory: [],
    weeklyReports: [],
    users: [],
    sessions: [],
  };

  setScheduleMetadata(nextSyncAt: string | null, nextWeeklyReportAt: string | null) {
    this.nextSyncAt = nextSyncAt;
    this.nextWeeklyReportAt = nextWeeklyReportAt;
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = this.doInit();
    await this.initPromise;
  }

  private async doInit(): Promise<void> {
    await ensureStorageDirs();
    await fs.mkdir(path.dirname(LOCAL_DB_PATH), { recursive: true });

    const host = (process.env.DB_HOST || process.env.MARIADB_HOST || '').trim();
    const user = (process.env.DB_USER || process.env.MARIADB_USER || '').trim();
    const database = (process.env.DB_NAME || process.env.MARIADB_DATABASE || '').trim();
    const rawPort =
      process.env.DB_PORT ||
      process.env.MARIADB_PORT ||
      (process.env.DB_HOST && process.env.PORT ? process.env.PORT : '3306');
    const parsedPort = Number(rawPort);
    const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3306;
    const password = process.env.DB_PASSWORD ?? process.env.MARIADB_PASSWORD ?? '';
    const useSsl = process.env.DB_SSL === 'true' || process.env.MARIADB_SSL === 'true';
    this.mariadbConfigured = Boolean(host && user && database);

    if (this.mariadbConfigured && host && user && database) {
      try {
        this.pool = mysql.createPool({
          host,
          port,
          user,
          password,
          database,
          timezone: 'Z',
          waitForConnections: true,
          connectionLimit: 10,
          connectTimeout: 5000,
          ssl: useSsl ? {} : undefined,
        });
        await this.pool.query('SELECT 1');
        await this.ensureMariaDbTables();
        this.engine = 'mariadb';
        const existingCount = await this.countMariaDbProviders();
        if (existingCount === 0) {
          await this.seedInitialData();
          await this.syncStateToMariaDb();
          await this.bumpDbDataVersion();
        }
        // Automatically hydrate any newly added default country discovery queries & baseline price list versions in MariaDB
        await this.ensureDefaultDiscoveryQueriesInMariaDb();
        await this.ensurePriceListVersionsInMariaDb();
        // Keep MariaDB as single source of truth; do not preload all tables into RAM on boot
        this.clearInMemoryState();
        this.initialized = true;
        await ensureBootstrapUser(this);
        await this.ensureCacheFresh(true);
        console.log('[FulfillRadar] Connected to MariaDB (DB-first mode with automatic cache invalidation).');
        return;
      } catch (err) {
        console.warn(
          '[FulfillRadar] MariaDB connection unavailable, falling back to local persistent store:',
          err instanceof Error ? err.message : err,
        );
        if (this.pool) {
          await this.pool.end().catch(() => {});
          this.pool = null;
        }
      }
    }

    this.engine = 'local_json';
    const loaded = await this.loadLocalState();
    if (!loaded) {
      await this.seedInitialData();
      this.ensurePriceListVersionsInLocalState();
      await this.saveLocalState();
    } else {
      const hydrated = await this.hydrateMissingSeedRecords();
      const archivesUpdated = await this.ensureSeedArchiveFilesExist();
      const versionsUpdated = this.ensurePriceListVersionsInLocalState();
      if (hydrated || archivesUpdated || versionsUpdated) {
        await this.saveLocalState();
      }
    }
    this.initialized = true;
    await ensureBootstrapUser(this);
  }

  private clearInMemoryState(): void {
    this.state = {
      lastSyncAt: null,
      providers: [],
      prices: [],
      shippingRates: [],
      hiddenFees: [],
      reviews: [],
      news: [],
      contacts: [],
      financials: [],
      clients: [],
      sources: [],
      searchQueries: [],
      archives: [],
      changeHistory: [],
      weeklyReports: [],
      users: [],
      sessions: [],
    };
    this.dbStateLoadedFingerprint = null;
  }

  private async computeMariaDbFingerprint(): Promise<string> {
    if (!this.pool) return 'local';
    const [rows] = await this.pool.query(`
      SELECT CONCAT_WS('|',
        COALESCE((SELECT meta_value FROM app_meta WHERE meta_key = 'data_version'), '0'),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(updated_at), '')) FROM providers),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(updated_at), '')) FROM service_prices),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(updated_at), '')) FROM shipping_rates),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(updated_at), '')) FROM hidden_fees),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(updated_at), '')) FROM reviews),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(updated_at), '')) FROM news_items),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(updated_at), '')) FROM contacts),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(updated_at), '')) FROM financials),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(updated_at), '')) FROM clients),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(last_checked_at), '')) FROM monitored_sources),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(last_run_at), '')) FROM search_queries),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(fetched_at), '')) FROM archives),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(changed_at), '')) FROM change_history),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(created_at), '')) FROM weekly_reports),
        (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(created_at), '')) FROM price_list_versions)
      ) AS fp
    `);
    const row = (rows as Array<{ fp?: string }>)[0];
    return String(row?.fp || '0');
  }

  private async bumpDbDataVersion(): Promise<void> {
    if (!this.pool) return;
    const ver = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    await this.pool.execute(
      `INSERT INTO app_meta (meta_key, meta_value, updated_at)
       VALUES ('data_version', ?, ?)
       ON DUPLICATE KEY UPDATE meta_value = VALUES(meta_value), updated_at = VALUES(updated_at)`,
      [ver, toMysqlDatetime(new Date().toISOString())],
    );
  }

  async invalidateCache(bumpVersion = true): Promise<void> {
    this.queryCache.clear();
    this.lastFingerprintCheckAt = 0;
    this.dbStateLoadedFingerprint = null;
    if (bumpVersion && this.pool) {
      await this.bumpDbDataVersion().catch((err) => {
        console.warn('[Cache] Failed to bump data_version in MariaDB:', err);
      });
    }
    if (this.pool) {
      this.lastDbFingerprint = null;
    }
  }

  private async ensureCacheFresh(force = false): Promise<void> {
    if (this.engine === 'mariadb' && this.pool) {
      const now = Date.now();
      if (!force && this.lastDbFingerprint && now - this.lastFingerprintCheckAt < FINGERPRINT_THROTTLE_MS) {
        return;
      }
      this.lastFingerprintCheckAt = now;
      const fp = await this.computeMariaDbFingerprint();
      if (this.lastDbFingerprint !== null && fp !== this.lastDbFingerprint) {
        // External or internal DB change detected — purge cache and reload fresh data from MariaDB
        this.queryCache.clear();
        this.dbStateLoadedFingerprint = null;
      }
      this.lastDbFingerprint = fp;
      return;
    }

    // Local JSON fallback: check file mtime for external changes
    const now = Date.now();
    if (!force && this.lastDbFingerprint && now - this.lastFingerprintCheckAt < FINGERPRINT_THROTTLE_MS) {
      return;
    }
    this.lastFingerprintCheckAt = now;
    try {
      const st = await fs.stat(LOCAL_DB_PATH);
      const fp = `${st.mtimeMs}:${st.size}`;
      if (this.lastDbFingerprint !== null && fp !== this.lastDbFingerprint) {
        this.queryCache.clear();
        await this.loadLocalState();
      }
      this.lastDbFingerprint = fp;
    } catch {
      // Ignore if file doesn't exist yet
    }
  }

  private async cachedQuery<T>(key: string, loader: () => Promise<T>): Promise<T> {
    await this.init();
    await this.ensureCacheFresh();
    const hit = this.queryCache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.value as T;
    }
    const fresh = await loader();
    this.queryCache.set(key, {
      value: fresh,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
    return fresh;
  }

  private async ensureDbStateSyncedForMutation(): Promise<void> {
    await this.init();
    if (this.engine !== 'mariadb' || !this.pool) return;
    await this.ensureCacheFresh(true);
    if (this.dbStateLoadedFingerprint !== this.lastDbFingerprint) {
      await this.loadStateFromMariaDb();
      this.dbStateLoadedFingerprint = this.lastDbFingerprint;
    }
  }

  private async hydrateMissingSeedRecords(): Promise<boolean> {
    const seed = buildSeedData();
    let changed = false;

    const mergeById = <T extends { id: string }>(target: T[], incoming: T[]) => {
      const ids = new Set(target.map((x) => x.id));
      for (const item of incoming) {
        if (!ids.has(item.id)) {
          target.push(item);
          ids.add(item.id);
          changed = true;
        }
      }
    };

    if (!Array.isArray(this.state.searchQueries)) {
      this.state.searchQueries = [];
      changed = true;
    }
    if (!Array.isArray(this.state.shippingRates)) {
      this.state.shippingRates = [];
      changed = true;
    }

    mergeById(this.state.providers, seed.providers);
    mergeById(this.state.prices, seed.prices);
    mergeById(this.state.shippingRates, seed.shippingRates);
    mergeById(this.state.hiddenFees, seed.hiddenFees);
    mergeById(this.state.reviews, seed.reviews);
    mergeById(this.state.news, seed.news);
    mergeById(this.state.contacts, seed.contacts);
    mergeById(this.state.financials, seed.financials);
    mergeById(this.state.clients, seed.clients);
    mergeById(this.state.sources, seed.sources);
    mergeById(this.state.searchQueries, seed.searchQueries);

    // Remove obsolete inaccurate seed client entries (brands operating their own in-house warehouses)
    const deprecatedSeedClientIds = new Set(['cli_3', 'cli_4', 'cli_6', 'cli_7']);
    const beforeClientLen = this.state.clients.length;
    this.state.clients = this.state.clients.filter((c) => !deprecatedSeedClientIds.has(c.id));
    if (this.state.clients.length !== beforeClientLen) {
      changed = true;
    }

    // Backfill status and verification metadata on existing clients
    for (const cl of this.state.clients) {
      const ref = seed.clients.find((x) => x.id === cl.id);
      if (!cl.status) {
        cl.status = ref?.status || 'active';
        cl.untilDate = ref?.untilDate ?? null;
        cl.verificationNote = ref?.verificationNote || 'Přiřazeno z veřejné reference operátora.';
        cl.lastVerifiedAt = ref?.lastVerifiedAt || cl.updatedAt;
        changed = true;
      }
    }

    // Backfill language/region on existing sources/news
    for (const s of this.state.sources) {
      if (!s.language) {
        const ref = seed.sources.find((x) => x.id === s.id);
        s.language = ref?.language || (s.url.includes('.cz') ? 'CS' : 'EN');
        s.region = ref?.region || 'EU';
        changed = true;
      }
    }
    for (const n of this.state.news) {
      if (!n.language) {
        const ref = seed.news.find((x) => x.id === n.id);
        n.language = ref?.language || (n.sourceUrl.includes('.cz') ? 'CS' : 'EN');
        changed = true;
      }
    }
    if (applyNewsSeedTranslations(this.state.news)) {
      changed = true;
    }

    return changed;
  }

  private async ensureMariaDbTables(): Promise<void> {
    if (!this.pool) return;
    const schemaPath = path.resolve(process.cwd(), 'src/server/db/schema.sql');
    let sqlText = MARIADB_SCHEMA_SQL;
    try {
      sqlText = await fs.readFile(schemaPath, 'utf8');
    } catch {
      // Standalone bundled server.mjs deployment without src/ directory — use embedded schema
    }
    const cleanedSql = sqlText
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');
    const statements = cleanedSql
      .split(/;\s*(?:\n|$)/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const stmt of statements) {
      await this.pool.query(stmt);
    }

    // Idempotent column migrations for existing production MariaDB tables
    const migrations = [
      "ALTER TABLE archives ADD COLUMN IF NOT EXISTS original_language VARCHAR(16) NOT NULL DEFAULT 'EN'",
      'ALTER TABLE archives ADD COLUMN IF NOT EXISTS variants_json JSON NULL',
      'ALTER TABLE news_items ADD COLUMN IF NOT EXISTS title_en VARCHAR(500) NULL',
      'ALTER TABLE news_items ADD COLUMN IF NOT EXISTS title_original VARCHAR(500) NULL',
      "ALTER TABLE news_items ADD COLUMN IF NOT EXISTS language VARCHAR(16) NOT NULL DEFAULT 'EN'",
      'ALTER TABLE news_items ADD COLUMN IF NOT EXISTS summary_en TEXT NULL',
      'ALTER TABLE news_items ADD COLUMN IF NOT EXISTS summary_original TEXT NULL',
      'ALTER TABLE news_items ADD COLUMN IF NOT EXISTS key_facts_en_json JSON NULL',
      'ALTER TABLE clients ADD COLUMN IF NOT EXISTS until_date VARCHAR(32) NULL',
      "ALTER TABLE clients ADD COLUMN IF NOT EXISTS status VARCHAR(24) NOT NULL DEFAULT 'active'",
      "ALTER TABLE clients ADD COLUMN IF NOT EXISTS verification_note TEXT NOT NULL DEFAULT ''",
      'ALTER TABLE clients ADD COLUMN IF NOT EXISTS last_verified_at DATETIME NULL',
      "ALTER TABLE monitored_sources ADD COLUMN IF NOT EXISTS language VARCHAR(16) NOT NULL DEFAULT 'EN'",
      "ALTER TABLE monitored_sources ADD COLUMN IF NOT EXISTS region VARCHAR(64) NOT NULL DEFAULT 'EU'",
      'ALTER TABLE search_queries ADD COLUMN IF NOT EXISTS contacts_discovered INT NOT NULL DEFAULT 0',
    ];
    for (const ddl of migrations) {
      try {
        await this.pool.query(ddl);
      } catch {
        // Ignore if column already exists on engines without ADD COLUMN IF NOT EXISTS
      }
    }
  }

  private async countMariaDbProviders(): Promise<number> {
    if (!this.pool) return 0;
    const [rows] = await this.pool.query('SELECT COUNT(*) AS cnt FROM providers');
    const arr = rows as Array<{ cnt: number }>;
    return Number(arr[0]?.cnt ?? 0);
  }

  private async ensureSeedArchiveFilesExist(): Promise<boolean> {
    const seed = buildSeedData();
    let changed = false;
    for (const [id, entry] of Object.entries(seed.archiveTexts)) {
      const idx = this.state.archives.findIndex((a) => a.id === id);
      const existing = idx >= 0 ? this.state.archives[idx] : undefined;
      const enMeta = SEED_ARCHIVE_EN_TEXTS[id];
      const origLang =
        enMeta?.originalLanguage || detectLanguageCode(entry.content, entry.sourceUrl);
      const enContent =
        enMeta?.enContent || buildSeedEnFallback(entry.title, entry.sourceUrl, entry.content, origLang);

      if (!existing || !existing.variants?.cs || !existing.variants?.en) {
        const snap = await saveTextArchive({
          id,
          sourceUrl: entry.sourceUrl,
          title: entry.title,
          content: origLang === 'EN' && enMeta?.enContent ? enMeta.enContent : entry.content,
          fetchedAt: existing?.fetchedAt || entry.fetchedAt,
          originalLanguage: origLang,
          csContent: entry.content,
          enContent,
        });
        if (idx >= 0) {
          this.state.archives[idx] = snap;
        } else {
          this.state.archives.push(snap);
        }
        changed = true;
      }
    }

    // Backfill minimal original variant metadata on any custom archives missing `variants`
    for (const snap of this.state.archives) {
      if (!snap.variants?.original) {
        const origLang = snap.originalLanguage || detectLanguageCode(snap.excerpt, snap.sourceUrl);
        snap.originalLanguage = origLang;
        snap.variants = {
          ...(snap.variants || {}),
          original: {
            fileName: snap.fileName,
            byteSize: snap.byteSize,
            language: origLang,
          },
        };
        changed = true;
      }
    }

    return changed;
  }

  private async seedInitialData(): Promise<void> {
    const seed = buildSeedData();
    applyNewsSeedTranslations(seed.news);
    const archives: ArchivedSnapshot[] = [];
    for (const [id, entry] of Object.entries(seed.archiveTexts)) {
      const enMeta = SEED_ARCHIVE_EN_TEXTS[id];
      const origLang =
        enMeta?.originalLanguage || detectLanguageCode(entry.content, entry.sourceUrl);
      const enContent =
        enMeta?.enContent || buildSeedEnFallback(entry.title, entry.sourceUrl, entry.content, origLang);
      const snap = await saveTextArchive({
        id,
        sourceUrl: entry.sourceUrl,
        title: entry.title,
        content: origLang === 'EN' && enMeta?.enContent ? enMeta.enContent : entry.content,
        fetchedAt: entry.fetchedAt,
        originalLanguage: origLang,
        csContent: entry.content,
        enContent,
      });
      archives.push(snap);
    }

    this.state = {
      lastSyncAt: '2026-12-16T06:00:00.000Z',
      providers: seed.providers,
      prices: seed.prices,
      shippingRates: seed.shippingRates,
      hiddenFees: seed.hiddenFees,
      reviews: seed.reviews,
      news: seed.news,
      contacts: seed.contacts,
      financials: seed.financials,
      clients: seed.clients,
      sources: seed.sources,
      searchQueries: seed.searchQueries,
      archives,
      changeHistory: seed.changeHistory,
      weeklyReports: [],
    };
  }

  private async loadLocalState(): Promise<boolean> {
    try {
      const raw = await fs.readFile(LOCAL_DB_PATH, 'utf8');
      const parsed = JSON.parse(raw) as PersistedState;
      if (Array.isArray(parsed.providers) && parsed.providers.length > 0) {
        this.state = parsed;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  private async saveLocalState(): Promise<void> {
    await fs.writeFile(LOCAL_DB_PATH, JSON.stringify(this.state, null, 2), 'utf8');
  }

  private async loadStateFromMariaDb(): Promise<void> {
    if (!this.pool) return;
    const [providers] = await this.pool.query('SELECT * FROM providers ORDER BY name ASC');
    const [prices] = await this.pool.query('SELECT * FROM service_prices');
    const [shippingRates] = await this.pool.query('SELECT * FROM shipping_rates ORDER BY destination_country ASC, price_up_to_2kg_eur ASC');
    const [hiddenFees] = await this.pool.query('SELECT * FROM hidden_fees');
    const [reviews] = await this.pool.query('SELECT * FROM reviews');
    const [news] = await this.pool.query('SELECT * FROM news_items ORDER BY published_date DESC');
    const [contacts] = await this.pool.query('SELECT * FROM contacts ORDER BY full_name ASC');
    const [financials] = await this.pool.query('SELECT * FROM financials ORDER BY fiscal_year DESC');
    const [clients] = await this.pool.query('SELECT * FROM clients ORDER BY annual_parcels DESC');
    const [sources] = await this.pool.query('SELECT * FROM monitored_sources ORDER BY name ASC');
    const [searchQueries] = await this.pool.query('SELECT * FROM search_queries ORDER BY id ASC');
    const [archives] = await this.pool.query('SELECT * FROM archives ORDER BY fetched_at DESC');
    const [history] = await this.pool.query('SELECT * FROM change_history ORDER BY changed_at DESC LIMIT 500');
    const [reports] = await this.pool.query('SELECT * FROM weekly_reports ORDER BY created_at DESC');

    this.state = {
      lastSyncAt:
        (sources as Array<Record<string, unknown>>)
          .map((s) => (s.last_checked_at ? fromMysqlDate(s.last_checked_at) : null))
          .filter(Boolean)
          .sort()
          .pop() || null,
      providers: (providers as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        name: String(r.name),
        country: String(r.country),
        hqCity: String(r.hq_city),
        websiteUrl: String(r.website_url),
        countriesServed: parseJsonArray<string>(r.countries_served_json),
        warehouseCount: Number(r.warehouse_count),
        totalAreaSqm: Number(r.total_area_sqm),
        minOrdersMonthly: Number(r.min_orders_monthly),
        slaSameDayCutoff: String(r.sla_same_day_cutoff),
        integrations: parseJsonArray<string>(r.integrations_json),
        summary: String(r.summary),
        sourceUrl: String(r.source_url),
        sourceName: String(r.source_name),
        archiveId: r.archive_id ? String(r.archive_id) : null,
        updatedAt: fromMysqlDate(r.updated_at),
      })),
      prices: (prices as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        providerId: String(r.provider_id),
        serviceType: String(r.service_type) as ServicePrice['serviceType'],
        serviceLabel: String(r.service_label),
        unit: String(r.unit),
        priceEur: Number(r.price_eur),
        notes: String(r.notes),
        sourceUrl: String(r.source_url),
        sourceName: String(r.source_name),
        archiveId: r.archive_id ? String(r.archive_id) : null,
        updatedAt: fromMysqlDate(r.updated_at),
      })),
      shippingRates: (shippingRates as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        providerId: String(r.provider_id),
        destinationCountry: String(r.destination_country),
        destinationLabel: String(r.destination_label),
        carrier: String(r.carrier),
        deliveryType: (String(r.delivery_type) === 'pudo' ? 'pudo' : 'home') as ShippingRate['deliveryType'],
        priceUpTo1kgEur: Number(r.price_up_to_1kg_eur),
        priceUpTo2kgEur: Number(r.price_up_to_2kg_eur),
        priceUpTo5kgEur: Number(r.price_up_to_5kg_eur),
        priceUpTo10kgEur: Number(r.price_up_to_10kg_eur),
        codFeeEur: r.cod_fee_eur !== null ? Number(r.cod_fee_eur) : null,
        fuelSurchargePct: Number(r.fuel_surcharge_pct),
        transitDays: String(r.transit_days),
        notes: String(r.notes || ''),
        sourceName: String(r.source_name),
        sourceUrl: String(r.source_url),
        archiveId: r.archive_id ? String(r.archive_id) : null,
        updatedAt: fromMysqlDate(r.updated_at),
      })),
      hiddenFees: (hiddenFees as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        providerId: String(r.provider_id),
        feeName: String(r.fee_name),
        category: String(r.category),
        estimatedEur: String(r.estimated_eur),
        billingTrigger: String(r.billing_trigger),
        severity: String(r.severity) as HiddenFee['severity'],
        notes: String(r.notes),
        sourceUrl: String(r.source_url),
        sourceName: String(r.source_name),
        archiveId: r.archive_id ? String(r.archive_id) : null,
        updatedAt: fromMysqlDate(r.updated_at),
      })),
      reviews: (reviews as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        providerId: String(r.provider_id),
        platform: String(r.platform),
        rating: Number(r.rating),
        reviewCount: Number(r.review_count),
        summary: String(r.summary),
        pros: String(r.pros),
        cons: String(r.cons),
        sentiment: String(r.sentiment) as CustomerReview['sentiment'],
        publishedDate: String(r.published_date),
        sourceUrl: String(r.source_url),
        archiveId: r.archive_id ? String(r.archive_id) : null,
        updatedAt: fromMysqlDate(r.updated_at),
      })),
      news: (news as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        providerId: r.provider_id ? String(r.provider_id) : null,
        providerName: String(r.provider_name),
        title: String(r.title),
        titleEn: r.title_en ? String(r.title_en) : undefined,
        titleOriginal: r.title_original ? String(r.title_original) : undefined,
        category: String(r.category) as NewsItem['category'],
        language: r.language ? String(r.language) : 'EN',
        summary: String(r.summary),
        summaryEn: r.summary_en ? String(r.summary_en) : undefined,
        summaryOriginal: r.summary_original ? String(r.summary_original) : undefined,
        keyFacts: parseJsonArray<string>(r.key_facts_json),
        keyFactsEn: r.key_facts_en_json ? parseJsonArray<string>(r.key_facts_en_json) : undefined,
        publishedDate: String(r.published_date),
        sourceName: String(r.source_name),
        sourceUrl: String(r.source_url),
        archiveId: r.archive_id ? String(r.archive_id) : null,
        updatedAt: fromMysqlDate(r.updated_at),
      })),
      contacts: (contacts as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        providerId: String(r.provider_id),
        fullName: String(r.full_name),
        position: String(r.position),
        department: String(r.department),
        email: String(r.email),
        phone: String(r.phone),
        linkedinUrl: String(r.linkedin_url),
        location: String(r.location),
        sourceUrl: String(r.source_url),
        sourceName: String(r.source_name),
        archiveId: r.archive_id ? String(r.archive_id) : null,
        updatedAt: fromMysqlDate(r.updated_at),
      })),
      financials: (financials as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        providerId: String(r.provider_id),
        fiscalYear: Number(r.fiscal_year),
        revenueEurM: Number(r.revenue_eur_m),
        ebitdaEurM: r.ebitda_eur_m !== null ? Number(r.ebitda_eur_m) : null,
        netProfitEurM: r.net_profit_eur_m !== null ? Number(r.net_profit_eur_m) : null,
        yoyGrowthPct: r.yoy_growth_pct !== null ? Number(r.yoy_growth_pct) : null,
        employees: r.employees !== null ? Number(r.employees) : null,
        annualParcelsM: r.annual_parcels_m !== null ? Number(r.annual_parcels_m) : null,
        reportTitle: String(r.report_title),
        sourceName: String(r.source_name),
        sourceUrl: String(r.source_url),
        archiveId: r.archive_id ? String(r.archive_id) : null,
        updatedAt: fromMysqlDate(r.updated_at),
      })),
      clients: (clients as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        providerId: String(r.provider_id),
        clientName: String(r.client_name),
        industry: String(r.industry),
        country: String(r.country),
        sinceDate: String(r.since_date),
        untilDate: r.until_date ? String(r.until_date) : null,
        status: (r.status ? String(r.status) : 'active') as ClientReference['status'],
        verificationNote: r.verification_note ? String(r.verification_note) : '',
        lastVerifiedAt: r.last_verified_at ? fromMysqlDate(r.last_verified_at) : null,
        services: parseJsonArray<string>(r.services_json),
        clientRevenueEurM: r.client_revenue_eur_m !== null ? Number(r.client_revenue_eur_m) : null,
        annualParcels: r.annual_parcels !== null ? Number(r.annual_parcels) : null,
        annualUnits: r.annual_units !== null ? Number(r.annual_units) : null,
        skuCount: r.sku_count !== null ? Number(r.sku_count) : null,
        notes: String(r.notes),
        sourceName: String(r.source_name),
        sourceUrl: String(r.source_url),
        archiveId: r.archive_id ? String(r.archive_id) : null,
        updatedAt: fromMysqlDate(r.updated_at),
      })),
      sources: (sources as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        providerId: r.provider_id ? String(r.provider_id) : null,
        providerName: String(r.provider_name),
        name: String(r.name),
        url: String(r.url),
        sourceType: String(r.source_type) as MonitoredSource['sourceType'],
        language: r.language ? String(r.language) : 'EN',
        region: r.region ? String(r.region) : 'EU',
        checkFrequency: String(r.check_frequency) as MonitoredSource['checkFrequency'],
        active: Boolean(r.active),
        lastCheckedAt: r.last_checked_at ? fromMysqlDate(r.last_checked_at) : null,
        lastStatus: String(r.last_status) as MonitoredSource['lastStatus'],
        lastHttpCode: r.last_http_code !== null ? Number(r.last_http_code) : null,
        lastArchiveId: r.last_archive_id ? String(r.last_archive_id) : null,
        itemsExtracted: Number(r.items_extracted),
        notes: String(r.notes),
      })),
      searchQueries: (searchQueries as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        query: String(r.query),
        language: String(r.language),
        region: String(r.region),
        scope: String(r.scope) as SearchQuerySource['scope'],
        autoAddProviders: Boolean(r.auto_add_providers),
        active: Boolean(r.active),
        lastRunAt: r.last_run_at ? fromMysqlDate(r.last_run_at) : null,
        lastStatus: String(r.last_status) as SearchQuerySource['lastStatus'],
        providersDiscovered: Number(r.providers_discovered),
        sourcesDiscovered: Number(r.sources_discovered),
        newsDiscovered: Number(r.news_discovered),
        contactsDiscovered: Number(r.contacts_discovered ?? 0),
        notes: String(r.notes),
      })),
      archives: (archives as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        sourceUrl: String(r.source_url),
        title: String(r.title),
        contentType: String(r.content_type),
        httpStatus: Number(r.http_status),
        sha256: String(r.sha256),
        byteSize: Number(r.byte_size),
        fileName: String(r.file_name),
        excerpt: String(r.excerpt),
        originalLanguage: r.original_language ? String(r.original_language) : undefined,
        variants: parseJsonObject<ArchivedSnapshot['variants']>(r.variants_json),
        fetchedAt: fromMysqlDate(r.fetched_at),
      })),
      changeHistory: (history as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        entityType: String(r.entity_type) as ChangeHistoryEntry['entityType'],
        entityId: String(r.entity_id),
        providerId: r.provider_id ? String(r.provider_id) : null,
        providerName: String(r.provider_name),
        action: String(r.action) as ChangeHistoryEntry['action'],
        fieldName: String(r.field_name),
        oldValue: String(r.old_value),
        newValue: String(r.new_value),
        summary: String(r.summary),
        sourceUrl: String(r.source_url),
        archiveId: r.archive_id ? String(r.archive_id) : null,
        changedAt: fromMysqlDate(r.changed_at),
      })),
      weeklyReports: (reports as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        weekLabel: String(r.week_label),
        periodStart: String(r.period_start),
        periodEnd: String(r.period_end),
        fileName: String(r.file_name),
        byteSize: Number(r.byte_size),
        summaryHighlights: parseJsonArray<string>(r.summary_highlights_json),
        generatedBy: String(r.generated_by) as WeeklyReportRecord['generatedBy'],
        createdAt: fromMysqlDate(r.created_at),
      })),
    };
  }

  private async syncStateToMariaDb(): Promise<void> {
    if (!this.pool) return;
    for (const a of this.state.archives) await this.upsertArchiveSql(a);
    for (const p of this.state.providers) await this.upsertProviderSql(p);
    for (const pr of this.state.prices) await this.upsertPriceSql(pr);
    for (const sr of this.state.shippingRates) await this.upsertShippingRateSql(sr);
    for (const hf of this.state.hiddenFees) await this.upsertHiddenFeeSql(hf);
    for (const rv of this.state.reviews) await this.upsertReviewSql(rv);
    for (const nw of this.state.news) await this.upsertNewsSql(nw);
    for (const c of this.state.contacts) await this.upsertContactSql(c);
    for (const f of this.state.financials) await this.upsertFinancialSql(f);
    for (const cl of this.state.clients) await this.upsertClientSql(cl);
    for (const s of this.state.sources) await this.upsertSourceSql(s);
    for (const sq of this.state.searchQueries) await this.upsertSearchQuerySql(sq);
    for (const ch of this.state.changeHistory) await this.upsertHistorySql(ch);
    for (const wr of this.state.weeklyReports) await this.upsertReportSql(wr);
  }

  private async upsertArchiveSql(a: ArchivedSnapshot): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO archives (id, source_url, title, content_type, http_status, sha256, byte_size, file_name, excerpt, original_language, variants_json, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE title=VALUES(title), http_status=VALUES(http_status), sha256=VALUES(sha256), byte_size=VALUES(byte_size), excerpt=VALUES(excerpt), original_language=VALUES(original_language), variants_json=VALUES(variants_json), fetched_at=VALUES(fetched_at)`,
      [
        a.id,
        a.sourceUrl,
        a.title,
        a.contentType,
        a.httpStatus,
        a.sha256,
        a.byteSize,
        a.fileName,
        a.excerpt,
        a.originalLanguage || 'EN',
        a.variants ? JSON.stringify(a.variants) : null,
        toMysqlDatetime(a.fetchedAt),
      ],
    );
  }

  private async upsertProviderSql(p: Provider): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO providers (id, name, country, hq_city, website_url, countries_served_json, warehouse_count, total_area_sqm, min_orders_monthly, sla_same_day_cutoff, integrations_json, summary, source_url, source_name, archive_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name=VALUES(name), country=VALUES(country), hq_city=VALUES(hq_city), website_url=VALUES(website_url), countries_served_json=VALUES(countries_served_json), warehouse_count=VALUES(warehouse_count), total_area_sqm=VALUES(total_area_sqm), min_orders_monthly=VALUES(min_orders_monthly), sla_same_day_cutoff=VALUES(sla_same_day_cutoff), integrations_json=VALUES(integrations_json), summary=VALUES(summary), source_url=VALUES(source_url), source_name=VALUES(source_name), archive_id=VALUES(archive_id), updated_at=VALUES(updated_at)`,
      [p.id, p.name, p.country, p.hqCity, p.websiteUrl, JSON.stringify(p.countriesServed), p.warehouseCount, p.totalAreaSqm, p.minOrdersMonthly, p.slaSameDayCutoff, JSON.stringify(p.integrations), p.summary, p.sourceUrl, p.sourceName, p.archiveId, toMysqlDatetime(p.updatedAt)],
    );
  }

  private async upsertPriceSql(pr: ServicePrice): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO service_prices (id, provider_id, service_type, service_label, unit, price_eur, notes, source_url, source_name, archive_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE price_eur=VALUES(price_eur), notes=VALUES(notes), source_url=VALUES(source_url), source_name=VALUES(source_name), archive_id=VALUES(archive_id), updated_at=VALUES(updated_at)`,
      [pr.id, pr.providerId, pr.serviceType, pr.serviceLabel, pr.unit, pr.priceEur, pr.notes, pr.sourceUrl, pr.sourceName, pr.archiveId, toMysqlDatetime(pr.updatedAt)],
    );
  }

  private async upsertShippingRateSql(sr: ShippingRate): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO shipping_rates (id, provider_id, destination_country, destination_label, carrier, delivery_type, price_up_to_1kg_eur, price_up_to_2kg_eur, price_up_to_5kg_eur, price_up_to_10kg_eur, cod_fee_eur, fuel_surcharge_pct, transit_days, notes, source_name, source_url, archive_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE price_up_to_1kg_eur=VALUES(price_up_to_1kg_eur), price_up_to_2kg_eur=VALUES(price_up_to_2kg_eur), price_up_to_5kg_eur=VALUES(price_up_to_5kg_eur), price_up_to_10kg_eur=VALUES(price_up_to_10kg_eur), cod_fee_eur=VALUES(cod_fee_eur), fuel_surcharge_pct=VALUES(fuel_surcharge_pct), transit_days=VALUES(transit_days), notes=VALUES(notes), source_name=VALUES(source_name), source_url=VALUES(source_url), archive_id=VALUES(archive_id), updated_at=VALUES(updated_at)`,
      [
        sr.id,
        sr.providerId,
        sr.destinationCountry,
        sr.destinationLabel,
        sr.carrier,
        sr.deliveryType,
        sr.priceUpTo1kgEur,
        sr.priceUpTo2kgEur,
        sr.priceUpTo5kgEur,
        sr.priceUpTo10kgEur,
        sr.codFeeEur,
        sr.fuelSurchargePct,
        sr.transitDays,
        sr.notes,
        sr.sourceName,
        sr.sourceUrl,
        sr.archiveId,
        toMysqlDatetime(sr.updatedAt),
      ],
    );
  }

  private async upsertHiddenFeeSql(hf: HiddenFee): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO hidden_fees (id, provider_id, fee_name, category, estimated_eur, billing_trigger, severity, notes, source_url, source_name, archive_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE fee_name=VALUES(fee_name), estimated_eur=VALUES(estimated_eur), billing_trigger=VALUES(billing_trigger), severity=VALUES(severity), notes=VALUES(notes), source_url=VALUES(source_url), archive_id=VALUES(archive_id), updated_at=VALUES(updated_at)`,
      [hf.id, hf.providerId, hf.feeName, hf.category, hf.estimatedEur, hf.billingTrigger, hf.severity, hf.notes, hf.sourceUrl, hf.sourceName, hf.archiveId, toMysqlDatetime(hf.updatedAt)],
    );
  }

  private async upsertReviewSql(rv: CustomerReview): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO reviews (id, provider_id, platform, rating, review_count, summary, pros, cons, sentiment, published_date, source_url, archive_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE rating=VALUES(rating), review_count=VALUES(review_count), summary=VALUES(summary), pros=VALUES(pros), cons=VALUES(cons), sentiment=VALUES(sentiment), archive_id=VALUES(archive_id), updated_at=VALUES(updated_at)`,
      [rv.id, rv.providerId, rv.platform, rv.rating, rv.reviewCount, rv.summary, rv.pros, rv.cons, rv.sentiment, rv.publishedDate, rv.sourceUrl, rv.archiveId, toMysqlDatetime(rv.updatedAt)],
    );
  }

  private async upsertNewsSql(nw: NewsItem): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO news_items (id, provider_id, provider_name, title, title_en, title_original, category, language, summary, summary_en, summary_original, key_facts_json, key_facts_en_json, published_date, source_name, source_url, archive_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE title=VALUES(title), title_en=VALUES(title_en), title_original=VALUES(title_original), category=VALUES(category), language=VALUES(language), summary=VALUES(summary), summary_en=VALUES(summary_en), summary_original=VALUES(summary_original), key_facts_json=VALUES(key_facts_json), key_facts_en_json=VALUES(key_facts_en_json), archive_id=VALUES(archive_id), updated_at=VALUES(updated_at)`,
      [
        nw.id,
        nw.providerId,
        nw.providerName,
        nw.title,
        nw.titleEn ?? null,
        nw.titleOriginal ?? null,
        nw.category,
        nw.language || 'EN',
        nw.summary,
        nw.summaryEn ?? null,
        nw.summaryOriginal ?? null,
        JSON.stringify(nw.keyFacts),
        nw.keyFactsEn ? JSON.stringify(nw.keyFactsEn) : null,
        nw.publishedDate,
        nw.sourceName,
        nw.sourceUrl,
        nw.archiveId,
        toMysqlDatetime(nw.updatedAt),
      ],
    );
  }

  private async upsertContactSql(c: ContactPerson): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO contacts (id, provider_id, full_name, position, department, email, phone, linkedin_url, location, source_url, source_name, archive_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE position=VALUES(position), department=VALUES(department), email=VALUES(email), phone=VALUES(phone), linkedin_url=VALUES(linkedin_url), location=VALUES(location), archive_id=VALUES(archive_id), updated_at=VALUES(updated_at)`,
      [c.id, c.providerId, c.fullName, c.position, c.department, c.email, c.phone, c.linkedinUrl, c.location, c.sourceUrl, c.sourceName, c.archiveId, toMysqlDatetime(c.updatedAt)],
    );
  }

  private async upsertFinancialSql(f: FinancialReport): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO financials (id, provider_id, fiscal_year, revenue_eur_m, ebitda_eur_m, net_profit_eur_m, yoy_growth_pct, employees, annual_parcels_m, report_title, source_name, source_url, archive_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE revenue_eur_m=VALUES(revenue_eur_m), ebitda_eur_m=VALUES(ebitda_eur_m), net_profit_eur_m=VALUES(net_profit_eur_m), yoy_growth_pct=VALUES(yoy_growth_pct), employees=VALUES(employees), annual_parcels_m=VALUES(annual_parcels_m), archive_id=VALUES(archive_id), updated_at=VALUES(updated_at)`,
      [f.id, f.providerId, f.fiscalYear, f.revenueEurM, f.ebitdaEurM, f.netProfitEurM, f.yoyGrowthPct, f.employees, f.annualParcelsM, f.reportTitle, f.sourceName, f.sourceUrl, f.archiveId, toMysqlDatetime(f.updatedAt)],
    );
  }

  private async upsertClientSql(cl: ClientReference): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO clients (id, provider_id, client_name, industry, country, since_date, until_date, status, verification_note, last_verified_at, services_json, client_revenue_eur_m, annual_parcels, annual_units, sku_count, notes, source_name, source_url, archive_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE until_date=VALUES(until_date), status=VALUES(status), verification_note=VALUES(verification_note), last_verified_at=VALUES(last_verified_at), services_json=VALUES(services_json), client_revenue_eur_m=VALUES(client_revenue_eur_m), annual_parcels=VALUES(annual_parcels), annual_units=VALUES(annual_units), sku_count=VALUES(sku_count), notes=VALUES(notes), archive_id=VALUES(archive_id), updated_at=VALUES(updated_at)`,
      [cl.id, cl.providerId, cl.clientName, cl.industry, cl.country, cl.sinceDate, cl.untilDate ?? null, cl.status || 'active', cl.verificationNote || '', toMysqlDatetime(cl.lastVerifiedAt ?? null), JSON.stringify(cl.services), cl.clientRevenueEurM, cl.annualParcels, cl.annualUnits, cl.skuCount, cl.notes, cl.sourceName, cl.sourceUrl, cl.archiveId, toMysqlDatetime(cl.updatedAt)],
    );
  }

  private async upsertSourceSql(s: MonitoredSource): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO monitored_sources (id, provider_id, provider_name, name, url, source_type, language, region, check_frequency, active, last_checked_at, last_status, last_http_code, last_archive_id, items_extracted, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE active=VALUES(active), language=VALUES(language), region=VALUES(region), last_checked_at=VALUES(last_checked_at), last_status=VALUES(last_status), last_http_code=VALUES(last_http_code), last_archive_id=VALUES(last_archive_id), items_extracted=VALUES(items_extracted), notes=VALUES(notes)`,
      [s.id, s.providerId, s.providerName, s.name, s.url, s.sourceType, s.language || 'EN', s.region || 'EU', s.checkFrequency, s.active ? 1 : 0, toMysqlDatetime(s.lastCheckedAt), s.lastStatus, s.lastHttpCode, s.lastArchiveId, s.itemsExtracted, s.notes],
    );
  }

  private async upsertSearchQuerySql(sq: SearchQuerySource): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO search_queries (id, query, language, region, scope, auto_add_providers, active, last_run_at, last_status, providers_discovered, sources_discovered, news_discovered, contacts_discovered, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE query=VALUES(query), auto_add_providers=VALUES(auto_add_providers), active=VALUES(active), last_run_at=VALUES(last_run_at), last_status=VALUES(last_status), providers_discovered=VALUES(providers_discovered), sources_discovered=VALUES(sources_discovered), news_discovered=VALUES(news_discovered), contacts_discovered=VALUES(contacts_discovered), notes=VALUES(notes)`,
      [sq.id, sq.query, sq.language, sq.region, sq.scope, sq.autoAddProviders ? 1 : 0, sq.active ? 1 : 0, toMysqlDatetime(sq.lastRunAt), sq.lastStatus, sq.providersDiscovered, sq.sourcesDiscovered, sq.newsDiscovered, sq.contactsDiscovered ?? 0, sq.notes],
    );
  }

  private async upsertHistorySql(ch: ChangeHistoryEntry): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO change_history (id, entity_type, entity_id, provider_id, provider_name, action, field_name, old_value, new_value, summary, source_url, archive_id, changed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE summary=VALUES(summary)`,
      [ch.id, ch.entityType, ch.entityId, ch.providerId, ch.providerName, ch.action, ch.fieldName, ch.oldValue, ch.newValue, ch.summary, ch.sourceUrl, ch.archiveId, toMysqlDatetime(ch.changedAt)],
    );
  }

  private async upsertReportSql(wr: WeeklyReportRecord): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO weekly_reports (id, week_label, period_start, period_end, file_name, byte_size, summary_highlights_json, generated_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE byte_size=VALUES(byte_size)`,
      [wr.id, wr.weekLabel, wr.periodStart, wr.periodEnd, wr.fileName, wr.byteSize, JSON.stringify(wr.summaryHighlights), wr.generatedBy, toMysqlDatetime(wr.createdAt)],
    );
  }

  private async upsertPriceListVersionSql(v: PriceListVersion): Promise<void> {
    if (!this.pool) return;
    await this.pool.execute(
      `INSERT INTO price_list_versions (id, provider_id, version_number, version_label, effective_date, source_url, source_name, archive_id, items_json, diffs_json, change_summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE version_label=VALUES(version_label), effective_date=VALUES(effective_date), source_url=VALUES(source_url), source_name=VALUES(source_name), archive_id=VALUES(archive_id), items_json=VALUES(items_json), diffs_json=VALUES(diffs_json), change_summary=VALUES(change_summary)`,
      [
        v.id,
        v.providerId,
        v.versionNumber,
        v.versionLabel,
        v.effectiveDate,
        v.sourceUrl,
        v.sourceName,
        v.archiveId,
        JSON.stringify(v.items),
        JSON.stringify(v.diffsFromPrevious),
        v.changeSummary,
        toMysqlDatetime(v.createdAt),
      ],
    );
  }

  private async ensureDefaultDiscoveryQueriesInMariaDb(): Promise<void> {
    if (!this.pool) return;
    const seed = buildSeedData();
    const [rows] = await this.pool.query('SELECT id FROM search_queries');
    const existingIds = new Set((rows as Array<{ id: string }>).map((r) => String(r.id)));
    let added = 0;
    for (const sq of seed.searchQueries) {
      if (!existingIds.has(sq.id)) {
        await this.upsertSearchQuerySql(sq);
        added += 1;
      }
    }
    if (added > 0) {
      await this.bumpDbDataVersion();
    }
  }

  private async ensurePriceListVersionsInMariaDb(): Promise<void> {
    if (!this.pool) return;
    const [[provRows], [priceRows], [histRows], [existingRows]] = await Promise.all([
      this.pool.query('SELECT * FROM providers'),
      this.pool.query('SELECT * FROM service_prices'),
      this.pool.query("SELECT * FROM change_history WHERE entity_type = 'price'"),
      this.pool.query('SELECT DISTINCT provider_id FROM price_list_versions'),
    ]);
    const hasVersions = new Set(
      (existingRows as Array<{ provider_id: string }>).map((r) => String(r.provider_id)),
    );
    const providers = (provRows as Array<Record<string, unknown>>).map(mapProviderRow);
    const allPrices = (priceRows as Array<Record<string, unknown>>).map(mapPriceRow);
    const priceHistory = (histRows as Array<Record<string, unknown>>).map(mapHistoryRow);

    let inserted = 0;
    for (const prov of providers) {
      if (hasVersions.has(prov.id)) continue;
      const pPrices = allPrices.filter((p) => p.providerId === prov.id);
      const versions = buildInitialPriceListVersions(prov, pPrices, priceHistory);
      for (const ver of versions) {
        await this.upsertPriceListVersionSql(ver);
        inserted += 1;
      }
    }
    if (inserted > 0) {
      await this.bumpDbDataVersion();
    }
  }

  private ensurePriceListVersionsInLocalState(): boolean {
    if (!this.state.priceListVersions) {
      this.state.priceListVersions = [];
    }
    let changed = false;
    for (const prov of this.state.providers) {
      const hasAny = this.state.priceListVersions.some((v) => v.providerId === prov.id);
      if (hasAny) continue;
      const pPrices = this.state.prices.filter((p) => p.providerId === prov.id);
      const versions = buildInitialPriceListVersions(prov, pPrices, this.state.changeHistory);
      if (versions.length > 0) {
        this.state.priceListVersions.push(...versions);
        changed = true;
      }
    }
    return changed;
  }

  private async persistLocalIfNeeded(): Promise<void> {
    if (this.engine === 'local_json') {
      await this.saveLocalState();
    }
    await this.invalidateCache(true);
  }

  private async getLastSyncAtFromDb(): Promise<string | null> {
    if (this.pool) {
      const [rows] = await this.pool.query(
        'SELECT MAX(last_checked_at) AS last_sync FROM monitored_sources',
      );
      const val = (rows as Array<{ last_sync?: unknown }>)[0]?.last_sync;
      return val ? fromMysqlDate(val) : null;
    }
    return this.state.lastSyncAt;
  }

  async getOverview(): Promise<OverviewPayload> {
    return this.cachedQuery('overview', async () => {
      if (this.pool) {
        const [
          [provRows],
          [countRows],
          lastSyncAt,
        ] = await Promise.all([
          this.pool.query('SELECT * FROM providers ORDER BY name ASC'),
          this.pool.query(`
            SELECT
              (SELECT COUNT(*) FROM providers) AS providers,
              (SELECT COUNT(*) FROM service_prices) AS prices,
              (SELECT COUNT(*) FROM shipping_rates) AS shippingRates,
              (SELECT COUNT(*) FROM hidden_fees) AS hiddenFees,
              (SELECT COUNT(*) FROM reviews) AS reviews,
              (SELECT COUNT(*) FROM news_items) AS news,
              (SELECT COUNT(*) FROM contacts) AS contacts,
              (SELECT COUNT(*) FROM financials) AS financials,
              (SELECT COUNT(*) FROM clients) AS clients,
              (SELECT COUNT(*) FROM monitored_sources) AS sources,
              (SELECT COUNT(*) FROM search_queries) AS searchQueries,
              (SELECT COUNT(*) FROM archives) AS archives,
              (SELECT COUNT(*) FROM change_history) AS changeHistory,
              (SELECT COUNT(*) FROM weekly_reports) AS weeklyReports
          `),
          this.getLastSyncAtFromDb(),
        ]);
        const c = (countRows as Array<Record<string, unknown>>)[0] || {};
        const counts: DashboardCounts = {
          providers: Number(c.providers || 0),
          prices: Number(c.prices || 0),
          shippingRates: Number(c.shippingRates || 0),
          hiddenFees: Number(c.hiddenFees || 0),
          reviews: Number(c.reviews || 0),
          news: Number(c.news || 0),
          contacts: Number(c.contacts || 0),
          financials: Number(c.financials || 0),
          clients: Number(c.clients || 0),
          sources: Number(c.sources || 0),
          searchQueries: Number(c.searchQueries || 0),
          archives: Number(c.archives || 0),
          changeHistory: Number(c.changeHistory || 0),
          weeklyReports: Number(c.weeklyReports || 0),
        };
        return {
          storageEngine: this.engine,
          mariadbConfigured: this.mariadbConfigured,
          lastSyncAt,
          nextSyncAt: this.nextSyncAt,
          nextWeeklyReportAt: this.nextWeeklyReportAt,
          counts,
          providers: (provRows as Array<Record<string, unknown>>).map(mapProviderRow),
        };
      }

      const counts: DashboardCounts = {
        providers: this.state.providers.length,
        prices: this.state.prices.length,
        shippingRates: this.state.shippingRates.length,
        hiddenFees: this.state.hiddenFees.length,
        reviews: this.state.reviews.length,
        news: this.state.news.length,
        contacts: this.state.contacts.length,
        financials: this.state.financials.length,
        clients: this.state.clients.length,
        sources: this.state.sources.length,
        searchQueries: this.state.searchQueries.length,
        archives: this.state.archives.length,
        changeHistory: this.state.changeHistory.length,
        weeklyReports: this.state.weeklyReports.length,
      };
      return {
        storageEngine: this.engine,
        mariadbConfigured: this.mariadbConfigured,
        lastSyncAt: this.state.lastSyncAt,
        nextSyncAt: this.nextSyncAt,
        nextWeeklyReportAt: this.nextWeeklyReportAt,
        counts,
        providers: this.state.providers,
      };
    });
  }

  async getComparisonData(): Promise<{
    providers: Provider[];
    prices: ServicePrice[];
    hiddenFees: HiddenFee[];
    reviews: CustomerReview[];
  }> {
    return this.cachedQuery('tab:comparison', async () => {
      if (this.pool) {
        const [[providers], [prices], [hiddenFees], [reviews]] = await Promise.all([
          this.pool.query('SELECT * FROM providers ORDER BY name ASC'),
          this.pool.query('SELECT * FROM service_prices'),
          this.pool.query('SELECT * FROM hidden_fees'),
          this.pool.query('SELECT * FROM reviews'),
        ]);
        return {
          providers: (providers as Array<Record<string, unknown>>).map(mapProviderRow),
          prices: (prices as Array<Record<string, unknown>>).map(mapPriceRow),
          hiddenFees: (hiddenFees as Array<Record<string, unknown>>).map(mapHiddenFeeRow),
          reviews: (reviews as Array<Record<string, unknown>>).map(mapReviewRow),
        };
      }
      return {
        providers: this.state.providers,
        prices: this.state.prices,
        hiddenFees: this.state.hiddenFees,
        reviews: this.state.reviews,
      };
    });
  }

  async getShippingData(filters?: {
    country?: string;
    carrier?: string;
    deliveryType?: string;
  }): Promise<{ shippingRates: ShippingRate[] }> {
    const country = filters?.country?.trim().toUpperCase() || '';
    const carrier = filters?.carrier?.trim() || '';
    const deliveryType = filters?.deliveryType?.trim() || '';
    const key = `tab:shipping:${country}:${carrier}:${deliveryType}`;
    return this.cachedQuery(key, async () => {
      if (this.pool) {
        const clauses: string[] = [];
        const params: unknown[] = [];
        if (country && country !== 'ALL') {
          clauses.push('destination_country = ?');
          params.push(country);
        }
        if (carrier && carrier !== 'ALL') {
          clauses.push('carrier = ?');
          params.push(carrier);
        }
        if (deliveryType === 'home' || deliveryType === 'pudo') {
          clauses.push('delivery_type = ?');
          params.push(deliveryType);
        }
        const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
        const [rows] = await this.pool.query(
          `SELECT * FROM shipping_rates ${where} ORDER BY destination_country ASC, price_up_to_2kg_eur ASC`,
          params,
        );
        return {
          shippingRates: (rows as Array<Record<string, unknown>>).map(mapShippingRateRow),
        };
      }
      const list = this.state.shippingRates.filter((r) => {
        if (country && country !== 'ALL' && r.destinationCountry.toUpperCase() !== country) return false;
        if (carrier && carrier !== 'ALL' && r.carrier !== carrier) return false;
        if ((deliveryType === 'home' || deliveryType === 'pudo') && r.deliveryType !== deliveryType) return false;
        return true;
      });
      return { shippingRates: list };
    });
  }

  async getFeesReviewsData(providerId?: string): Promise<{
    hiddenFees: HiddenFee[];
    reviews: CustomerReview[];
  }> {
    const pid = providerId?.trim() || '';
    return this.cachedQuery(`tab:fees-reviews:${pid}`, async () => {
      if (this.pool) {
        if (pid) {
          const [[fees], [reviews]] = await Promise.all([
            this.pool.query('SELECT * FROM hidden_fees WHERE provider_id = ?', [pid]),
            this.pool.query('SELECT * FROM reviews WHERE provider_id = ?', [pid]),
          ]);
          return {
            hiddenFees: (fees as Array<Record<string, unknown>>).map(mapHiddenFeeRow),
            reviews: (reviews as Array<Record<string, unknown>>).map(mapReviewRow),
          };
        }
        const [[fees], [reviews]] = await Promise.all([
          this.pool.query('SELECT * FROM hidden_fees'),
          this.pool.query('SELECT * FROM reviews'),
        ]);
        return {
          hiddenFees: (fees as Array<Record<string, unknown>>).map(mapHiddenFeeRow),
          reviews: (reviews as Array<Record<string, unknown>>).map(mapReviewRow),
        };
      }
      return {
        hiddenFees: pid ? this.state.hiddenFees.filter((f) => f.providerId === pid) : this.state.hiddenFees,
        reviews: pid ? this.state.reviews.filter((r) => r.providerId === pid) : this.state.reviews,
      };
    });
  }

  async getNewsData(filters?: {
    category?: string;
    providerId?: string;
    q?: string;
    limit?: number;
  }): Promise<{ news: NewsItem[]; archives: ArchivedSnapshot[] }> {
    const category = filters?.category?.trim() || '';
    const providerId = filters?.providerId?.trim() || '';
    const q = filters?.q?.trim().toLowerCase() || '';
    const limit = Math.min(200, Math.max(10, Number(filters?.limit || 100)));
    const key = `tab:news:${category}:${providerId}:${q}:${limit}`;
    return this.cachedQuery(key, async () => {
      if (this.pool) {
        const clauses: string[] = [];
        const params: unknown[] = [];
        if (category && category !== 'all') {
          clauses.push('category = ?');
          params.push(category);
        }
        if (providerId && providerId !== 'all') {
          clauses.push('provider_id = ?');
          params.push(providerId);
        }
        if (q) {
          clauses.push(
            '(LOWER(title) LIKE ? OR LOWER(COALESCE(title_en, "")) LIKE ? OR LOWER(summary) LIKE ? OR LOWER(provider_name) LIKE ?)',
          );
          const like = `%${q}%`;
          params.push(like, like, like, like);
        }
        const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
        params.push(limit);
        const [newsRows] = await this.pool.query(
          `SELECT * FROM news_items ${where} ORDER BY published_date DESC LIMIT ?`,
          params,
        );
        const news = (newsRows as Array<Record<string, unknown>>).map(mapNewsRow);
        const archIds = Array.from(
          new Set(news.map((n) => n.archiveId).filter((x): x is string => Boolean(x))),
        );
        let archives: ArchivedSnapshot[] = [];
        if (archIds.length > 0) {
          const placeholders = archIds.map(() => '?').join(',');
          const [archRows] = await this.pool.query(
            `SELECT * FROM archives WHERE id IN (${placeholders})`,
            archIds,
          );
          archives = (archRows as Array<Record<string, unknown>>).map(mapArchiveRow);
        }
        return { news, archives };
      }

      const news = [...this.state.news]
        .sort((a, b) => b.publishedDate.localeCompare(a.publishedDate))
        .filter((n) => {
          if (category && category !== 'all' && n.category !== category) return false;
          if (providerId && providerId !== 'all' && n.providerId !== providerId) return false;
          if (q) {
            const hay = `${n.title} ${n.titleEn || ''} ${n.summary} ${n.summaryEn || ''} ${n.providerName}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .slice(0, limit);
      const archSet = new Set(news.map((n) => n.archiveId).filter(Boolean));
      const archives = this.state.archives.filter((a) => archSet.has(a.id));
      return { news, archives };
    });
  }

  async getFinanceClientsData(providerId?: string): Promise<{
    financials: FinancialReport[];
    clients: ClientReference[];
  }> {
    const pid = providerId?.trim() || '';
    return this.cachedQuery(`tab:finance-clients:${pid}`, async () => {
      if (this.pool) {
        if (pid) {
          const [[financials], [clients]] = await Promise.all([
            this.pool.query(
              'SELECT * FROM financials WHERE provider_id = ? ORDER BY fiscal_year DESC',
              [pid],
            ),
            this.pool.query(
              'SELECT * FROM clients WHERE provider_id = ? ORDER BY annual_parcels DESC',
              [pid],
            ),
          ]);
          return {
            financials: (financials as Array<Record<string, unknown>>).map(mapFinancialRow),
            clients: (clients as Array<Record<string, unknown>>).map(mapClientRow),
          };
        }
        const [[financials], [clients]] = await Promise.all([
          this.pool.query('SELECT * FROM financials ORDER BY fiscal_year DESC'),
          this.pool.query('SELECT * FROM clients ORDER BY annual_parcels DESC'),
        ]);
        return {
          financials: (financials as Array<Record<string, unknown>>).map(mapFinancialRow),
          clients: (clients as Array<Record<string, unknown>>).map(mapClientRow),
        };
      }
      return {
        financials: [...this.state.financials]
          .filter((f) => !pid || f.providerId === pid)
          .sort((a, b) => b.fiscalYear - a.fiscalYear),
        clients: this.state.clients.filter((c) => !pid || c.providerId === pid),
      };
    });
  }

  async getContactsData(providerId?: string): Promise<{ contacts: ContactPerson[] }> {
    const pid = providerId?.trim() || '';
    return this.cachedQuery(`tab:contacts:${pid}`, async () => {
      if (this.pool) {
        const [rows] = pid
          ? await this.pool.query(
              'SELECT * FROM contacts WHERE provider_id = ? ORDER BY full_name ASC',
              [pid],
            )
          : await this.pool.query('SELECT * FROM contacts ORDER BY full_name ASC');
        return {
          contacts: (rows as Array<Record<string, unknown>>).map(mapContactRow),
        };
      }
      return {
        contacts: this.state.contacts.filter((c) => !pid || c.providerId === pid),
      };
    });
  }

  async getSourcesData(): Promise<{
    sources: MonitoredSource[];
    searchQueries: SearchQuerySource[];
    archives: ArchivedSnapshot[];
  }> {
    return this.cachedQuery('tab:sources', async () => {
      if (this.pool) {
        const [[sources], [searchQueries], [archives]] = await Promise.all([
          this.pool.query('SELECT * FROM monitored_sources ORDER BY name ASC'),
          this.pool.query('SELECT * FROM search_queries ORDER BY id ASC'),
          this.pool.query('SELECT * FROM archives ORDER BY fetched_at DESC LIMIT 200'),
        ]);
        return {
          sources: (sources as Array<Record<string, unknown>>).map(mapSourceRow),
          searchQueries: (searchQueries as Array<Record<string, unknown>>).map(mapSearchQueryRow),
          archives: (archives as Array<Record<string, unknown>>).map(mapArchiveRow),
        };
      }
      return {
        sources: this.state.sources,
        searchQueries: this.state.searchQueries,
        archives: [...this.state.archives]
          .sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt))
          .slice(0, 200),
      };
    });
  }

  async getHistoryData(filters?: {
    entityType?: string;
    providerId?: string;
    q?: string;
    limit?: number;
  }): Promise<{ changeHistory: ChangeHistoryEntry[] }> {
    const entityType = filters?.entityType?.trim() || '';
    const providerId = filters?.providerId?.trim() || '';
    const q = filters?.q?.trim().toLowerCase() || '';
    const limit = Math.min(300, Math.max(20, Number(filters?.limit || 150)));
    const key = `tab:history:${entityType}:${providerId}:${q}:${limit}`;
    return this.cachedQuery(key, async () => {
      if (this.pool) {
        const clauses: string[] = [];
        const params: unknown[] = [];
        if (entityType && entityType !== 'all') {
          clauses.push('entity_type = ?');
          params.push(entityType);
        }
        if (providerId && providerId !== 'all') {
          clauses.push('provider_id = ?');
          params.push(providerId);
        }
        if (q) {
          clauses.push(
            '(LOWER(summary) LIKE ? OR LOWER(provider_name) LIKE ? OR LOWER(field_name) LIKE ? OR LOWER(new_value) LIKE ?)',
          );
          const like = `%${q}%`;
          params.push(like, like, like, like);
        }
        const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
        params.push(limit);
        const [rows] = await this.pool.query(
          `SELECT * FROM change_history ${where} ORDER BY changed_at DESC LIMIT ?`,
          params,
        );
        return {
          changeHistory: (rows as Array<Record<string, unknown>>).map(mapHistoryRow),
        };
      }
      const list = [...this.state.changeHistory]
        .sort((a, b) => b.changedAt.localeCompare(a.changedAt))
        .filter((h) => {
          if (entityType && entityType !== 'all' && h.entityType !== entityType) return false;
          if (providerId && providerId !== 'all' && h.providerId !== providerId) return false;
          if (q) {
            const hay = `${h.summary} ${h.providerName} ${h.fieldName} ${h.oldValue} ${h.newValue}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .slice(0, limit);
      return { changeHistory: list };
    });
  }

  async getReportsData(): Promise<{ weeklyReports: WeeklyReportRecord[] }> {
    return this.cachedQuery('tab:reports', async () => {
      if (this.pool) {
        const [rows] = await this.pool.query(
          'SELECT * FROM weekly_reports ORDER BY created_at DESC LIMIT 100',
        );
        return {
          weeklyReports: (rows as Array<Record<string, unknown>>).map(mapReportRow),
        };
      }
      return {
        weeklyReports: [...this.state.weeklyReports]
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 100),
      };
    });
  }

  async getProviderDetail(providerId: string): Promise<ProviderDetailPayload | null> {
    return this.cachedQuery(`detail:provider:${providerId}`, async () => {
      if (this.pool) {
        const [provRows] = await this.pool.query('SELECT * FROM providers WHERE id = ? LIMIT 1', [
          providerId,
        ]);
        const rawProv = (provRows as Array<Record<string, unknown>>)[0];
        if (!rawProv) return null;

        const [
          [prices],
          [priceListVersions],
          [shippingRates],
          [hiddenFees],
          [reviews],
          [news],
          [contacts],
          [financials],
          [clients],
          [history],
        ] = await Promise.all([
          this.pool.query('SELECT * FROM service_prices WHERE provider_id = ?', [providerId]),
          this.pool.query(
            'SELECT * FROM price_list_versions WHERE provider_id = ? ORDER BY version_number DESC',
            [providerId],
          ),
          this.pool.query(
            'SELECT * FROM shipping_rates WHERE provider_id = ? ORDER BY destination_country ASC, price_up_to_2kg_eur ASC',
            [providerId],
          ),
          this.pool.query('SELECT * FROM hidden_fees WHERE provider_id = ?', [providerId]),
          this.pool.query('SELECT * FROM reviews WHERE provider_id = ?', [providerId]),
          this.pool.query(
            'SELECT * FROM news_items WHERE provider_id = ? ORDER BY published_date DESC LIMIT 20',
            [providerId],
          ),
          this.pool.query(
            'SELECT * FROM contacts WHERE provider_id = ? ORDER BY full_name ASC',
            [providerId],
          ),
          this.pool.query(
            'SELECT * FROM financials WHERE provider_id = ? ORDER BY fiscal_year DESC',
            [providerId],
          ),
          this.pool.query(
            'SELECT * FROM clients WHERE provider_id = ? ORDER BY annual_parcels DESC',
            [providerId],
          ),
          this.pool.query(
            'SELECT * FROM change_history WHERE provider_id = ? ORDER BY changed_at DESC LIMIT 30',
            [providerId],
          ),
        ]);

        return {
          provider: mapProviderRow(rawProv),
          prices: (prices as Array<Record<string, unknown>>).map(mapPriceRow),
          priceListVersions: (priceListVersions as Array<Record<string, unknown>>).map(
            mapPriceListVersionRow,
          ),
          shippingRates: (shippingRates as Array<Record<string, unknown>>).map(mapShippingRateRow),
          hiddenFees: (hiddenFees as Array<Record<string, unknown>>).map(mapHiddenFeeRow),
          reviews: (reviews as Array<Record<string, unknown>>).map(mapReviewRow),
          news: (news as Array<Record<string, unknown>>).map(mapNewsRow),
          contacts: (contacts as Array<Record<string, unknown>>).map(mapContactRow),
          financials: (financials as Array<Record<string, unknown>>).map(mapFinancialRow),
          clients: (clients as Array<Record<string, unknown>>).map(mapClientRow),
          changeHistory: (history as Array<Record<string, unknown>>).map(mapHistoryRow),
        };
      }

      const provider = this.state.providers.find((p) => p.id === providerId);
      if (!provider) return null;
      return {
        provider,
        prices: this.state.prices.filter((p) => p.providerId === providerId),
        priceListVersions: (this.state.priceListVersions || [])
          .filter((v) => v.providerId === providerId)
          .sort((a, b) => b.versionNumber - a.versionNumber),
        shippingRates: this.state.shippingRates.filter((r) => r.providerId === providerId),
        hiddenFees: this.state.hiddenFees.filter((f) => f.providerId === providerId),
        reviews: this.state.reviews.filter((r) => r.providerId === providerId),
        news: this.state.news
          .filter((n) => n.providerId === providerId)
          .sort((a, b) => b.publishedDate.localeCompare(a.publishedDate))
          .slice(0, 20),
        contacts: this.state.contacts.filter((c) => c.providerId === providerId),
        financials: this.state.financials
          .filter((f) => f.providerId === providerId)
          .sort((a, b) => b.fiscalYear - a.fiscalYear),
        clients: this.state.clients.filter((c) => c.providerId === providerId),
        changeHistory: this.state.changeHistory
          .filter((h) => h.providerId === providerId)
          .sort((a, b) => b.changedAt.localeCompare(a.changedAt))
          .slice(0, 30),
      };
    });
  }

  async getProviderPriceListVersions(providerId: string): Promise<PriceListVersion[]> {
    return this.cachedQuery(`plv:list:${providerId}`, async () => {
      if (this.pool) {
        const [rows] = await this.pool.query(
          'SELECT * FROM price_list_versions WHERE provider_id = ? ORDER BY version_number DESC',
          [providerId],
        );
        return (rows as Array<Record<string, unknown>>).map(mapPriceListVersionRow);
      }
      return (this.state.priceListVersions || [])
        .filter((v) => v.providerId === providerId)
        .sort((a, b) => b.versionNumber - a.versionNumber);
    });
  }

  async getPriceListVersionForDownload(
    providerId: string,
    versionIdOrLatest: string,
  ): Promise<{ provider: Provider; version: PriceListVersion } | null> {
    const detail = await this.getProviderDetail(providerId);
    if (!detail) return null;
    const version =
      versionIdOrLatest === 'latest'
        ? detail.priceListVersions[0]
        : detail.priceListVersions.find((v) => v.id === versionIdOrLatest);
    if (!version) return null;
    return { provider: detail.provider, version };
  }

  async createPriceListVersionSnapshot(params: {
    providerId: string;
    sourceUrl?: string;
    sourceName?: string;
    archiveId?: string | null;
    note?: string;
  }): Promise<PriceListVersion | null> {
    await this.ensureDbStateSyncedForMutation();
    const provider = this.state.providers.find((p) => p.id === params.providerId);
    if (!provider) return null;
    const currentPrices = this.state.prices.filter((p) => p.providerId === params.providerId);
    if (currentPrices.length === 0) return null;

    const existingVersions = await this.getProviderPriceListVersions(params.providerId);
    const latestPrev = existingVersions[0];
    const nextVer = buildNextPriceListVersion({
      providerId: params.providerId,
      previousVersion: latestPrev,
      currentPrices,
      sourceUrl: params.sourceUrl || currentPrices[0]?.sourceUrl || provider.sourceUrl,
      sourceName: params.sourceName || currentPrices[0]?.sourceName || provider.sourceName,
      archiveId: params.archiveId ?? currentPrices[0]?.archiveId ?? provider.archiveId,
      note: params.note,
    });
    if (!this.state.priceListVersions) this.state.priceListVersions = [];
    this.state.priceListVersions.unshift(nextVer);
    await this.upsertPriceListVersionSql(nextVer);
    await this.persistLocalIfNeeded();
    return nextVer;
  }

  async getDashboard(): Promise<DashboardPayload> {
    return this.cachedQuery('full_dashboard', async () => {
      if (this.engine === 'mariadb' && this.pool) {
        await this.loadStateFromMariaDb();
        this.dbStateLoadedFingerprint = this.lastDbFingerprint;
      }
      return {
        storageEngine: this.engine,
        mariadbConfigured: this.mariadbConfigured,
        lastSyncAt: this.state.lastSyncAt,
        nextSyncAt: this.nextSyncAt,
        nextWeeklyReportAt: this.nextWeeklyReportAt,
        providers: this.state.providers,
        prices: this.state.prices,
        shippingRates: this.state.shippingRates,
        hiddenFees: this.state.hiddenFees,
        reviews: this.state.reviews,
        news: [...this.state.news].sort((a, b) => b.publishedDate.localeCompare(a.publishedDate)),
        contacts: this.state.contacts,
        financials: [...this.state.financials].sort((a, b) => b.fiscalYear - a.fiscalYear),
        clients: this.state.clients,
        sources: this.state.sources,
        searchQueries: this.state.searchQueries,
        archives: [...this.state.archives].sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt)),
        changeHistory: [...this.state.changeHistory].sort((a, b) => b.changedAt.localeCompare(a.changedAt)),
        weeklyReports: [...this.state.weeklyReports].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      };
    });
  }

  async addArchive(snapshot: ArchivedSnapshot): Promise<void> {
    await this.ensureDbStateSyncedForMutation();
    const idx = this.state.archives.findIndex((a) => a.id === snapshot.id);
    if (idx >= 0) this.state.archives[idx] = snapshot;
    else this.state.archives.unshift(snapshot);
    await this.upsertArchiveSql(snapshot);
    await this.persistLocalIfNeeded();
  }

  async getArchiveById(id: string): Promise<ArchivedSnapshot | undefined> {
    return this.cachedQuery(`archive:${id}`, async () => {
      if (this.pool) {
        const [rows] = await this.pool.query('SELECT * FROM archives WHERE id = ? LIMIT 1', [id]);
        const row = (rows as Array<Record<string, unknown>>)[0];
        return row ? mapArchiveRow(row) : undefined;
      }
      return this.state.archives.find((a) => a.id === id);
    });
  }

  async recordChange(entry: Omit<ChangeHistoryEntry, 'id' | 'changedAt'>): Promise<ChangeHistoryEntry> {
    await this.ensureDbStateSyncedForMutation();
    const full: ChangeHistoryEntry = {
      ...entry,
      id: `chg_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
      changedAt: new Date().toISOString(),
    };
    this.state.changeHistory.unshift(full);
    if (this.state.changeHistory.length > 600) {
      this.state.changeHistory = this.state.changeHistory.slice(0, 600);
    }
    await this.upsertHistorySql(full);
    await this.persistLocalIfNeeded();
    return full;
  }

  async addNewsItem(item: NewsItem): Promise<NewsItem> {
    await this.ensureDbStateSyncedForMutation();
    const exists = this.state.news.find(
      (n) => n.title.toLowerCase() === item.title.toLowerCase() || n.sourceUrl === item.sourceUrl,
    );
    if (exists) {
      exists.summary = item.summary;
      if (item.titleEn) exists.titleEn = item.titleEn;
      if (item.titleOriginal) exists.titleOriginal = item.titleOriginal;
      if (item.summaryEn) exists.summaryEn = item.summaryEn;
      if (item.summaryOriginal) exists.summaryOriginal = item.summaryOriginal;
      if (item.keyFactsEn && item.keyFactsEn.length > 0) exists.keyFactsEn = item.keyFactsEn;
      exists.category = item.category;
      exists.keyFacts = item.keyFacts;
      exists.archiveId = item.archiveId || exists.archiveId;
      exists.updatedAt = item.updatedAt;
      await this.upsertNewsSql(exists);
      await this.persistLocalIfNeeded();
      return exists;
    }
    this.state.news.unshift(item);
    await this.upsertNewsSql(item);
    await this.recordChange({
      entityType: 'news',
      entityId: item.id,
      providerId: item.providerId,
      providerName: item.providerName,
      action: 'created',
      fieldName: item.category,
      oldValue: '—',
      newValue: item.title,
      summary: `Nová zpráva (${item.category}): ${item.title}`,
      sourceUrl: item.sourceUrl,
      archiveId: item.archiveId,
    });
    return item;
  }

  async addHiddenFee(fee: HiddenFee, providerName: string): Promise<HiddenFee> {
    await this.ensureDbStateSyncedForMutation();
    const existing = this.state.hiddenFees.find(
      (f) => f.providerId === fee.providerId && f.feeName.toLowerCase() === fee.feeName.toLowerCase(),
    );
    if (existing) {
      const oldVal = existing.estimatedEur;
      existing.estimatedEur = fee.estimatedEur;
      existing.billingTrigger = fee.billingTrigger;
      existing.severity = fee.severity;
      existing.notes = fee.notes;
      existing.sourceUrl = fee.sourceUrl;
      existing.archiveId = fee.archiveId || existing.archiveId;
      existing.updatedAt = fee.updatedAt;
      await this.upsertHiddenFeeSql(existing);
      if (oldVal !== fee.estimatedEur) {
        await this.recordChange({
          entityType: 'hidden_fee',
          entityId: existing.id,
          providerId: existing.providerId,
          providerName,
          action: 'updated',
          fieldName: existing.feeName,
          oldValue: oldVal,
          newValue: fee.estimatedEur,
          summary: `Změna skrytého poplatku „${existing.feeName}“ u ${providerName}.`,
          sourceUrl: existing.sourceUrl,
          archiveId: existing.archiveId,
        });
      }
      await this.persistLocalIfNeeded();
      return existing;
    }
    this.state.hiddenFees.push(fee);
    await this.upsertHiddenFeeSql(fee);
    await this.recordChange({
      entityType: 'hidden_fee',
      entityId: fee.id,
      providerId: fee.providerId,
      providerName,
      action: 'created',
      fieldName: fee.feeName,
      oldValue: '—',
      newValue: fee.estimatedEur,
      summary: `Nově zjištěný skrytý poplatek „${fee.feeName}“ u ${providerName}.`,
      sourceUrl: fee.sourceUrl,
      archiveId: fee.archiveId,
    });
    return fee;
  }

  async updatePrice(
    providerId: string,
    serviceType: ServicePrice['serviceType'],
    priceEur: number,
    sourceUrl: string,
    sourceName: string,
    archiveId: string | null,
  ): Promise<ServicePrice | null> {
    await this.ensureDbStateSyncedForMutation();
    const existing = this.state.prices.find(
      (p) => p.providerId === providerId && p.serviceType === serviceType,
    );
    const providerName =
      this.state.providers.find((p) => p.id === providerId)?.name || providerId;
    if (!existing) return null;
    const oldVal = `${existing.priceEur.toFixed(2)} ${existing.unit}`;
    const newVal = `${priceEur.toFixed(2)} ${existing.unit}`;
    existing.priceEur = priceEur;
    existing.sourceUrl = sourceUrl;
    existing.sourceName = sourceName;
    existing.archiveId = archiveId || existing.archiveId;
    existing.updatedAt = new Date().toISOString();
    await this.upsertPriceSql(existing);
    if (oldVal !== newVal) {
      await this.recordChange({
        entityType: 'price',
        entityId: existing.id,
        providerId,
        providerName,
        action: 'updated',
        fieldName: existing.serviceLabel,
        oldValue: oldVal,
        newValue: newVal,
        summary: `Aktualizována cena služby ${existing.serviceLabel} u ${providerName}.`,
        sourceUrl,
        archiveId: existing.archiveId,
      });
      await this.createPriceListVersionSnapshot({
        providerId,
        sourceUrl,
        sourceName,
        archiveId: existing.archiveId,
      });
    }
    await this.persistLocalIfNeeded();
    return existing;
  }

  async addOrUpdateShippingRate(rate: ShippingRate): Promise<ShippingRate> {
    await this.ensureDbStateSyncedForMutation();
    const providerName =
      this.state.providers.find((p) => p.id === rate.providerId)?.name || rate.providerId;
    const normCarrier = rate.carrier.trim().toLowerCase();
    const existing = this.state.shippingRates.find(
      (r) =>
        r.providerId === rate.providerId &&
        r.destinationCountry.toUpperCase() === rate.destinationCountry.toUpperCase() &&
        r.carrier.trim().toLowerCase() === normCarrier &&
        r.deliveryType === rate.deliveryType,
    );

    if (existing) {
      const oldVal = `${existing.priceUpTo2kgEur.toFixed(2)} EUR (2 kg, palivo ${existing.fuelSurchargePct.toFixed(1)} %)`;
      const newVal = `${rate.priceUpTo2kgEur.toFixed(2)} EUR (2 kg, palivo ${rate.fuelSurchargePct.toFixed(1)} %)`;
      existing.destinationLabel = rate.destinationLabel;
      existing.priceUpTo1kgEur = rate.priceUpTo1kgEur;
      existing.priceUpTo2kgEur = rate.priceUpTo2kgEur;
      existing.priceUpTo5kgEur = rate.priceUpTo5kgEur;
      existing.priceUpTo10kgEur = rate.priceUpTo10kgEur;
      existing.codFeeEur = rate.codFeeEur;
      existing.fuelSurchargePct = rate.fuelSurchargePct;
      existing.transitDays = rate.transitDays;
      existing.notes = rate.notes;
      existing.sourceName = rate.sourceName;
      existing.sourceUrl = rate.sourceUrl;
      existing.archiveId = rate.archiveId || existing.archiveId;
      existing.updatedAt = rate.updatedAt;
      await this.upsertShippingRateSql(existing);
      if (oldVal !== newVal) {
        await this.recordChange({
          entityType: 'shipping',
          entityId: existing.id,
          providerId: existing.providerId,
          providerName,
          action: 'updated',
          fieldName: `${existing.destinationCountry} · ${existing.carrier} (${existing.deliveryType === 'pudo' ? 'PUDO/Box' : 'Adresa'})`,
          oldValue: oldVal,
          newValue: newVal,
          summary: `Aktualizován tarif dopravy do ${existing.destinationLabel} přes ${existing.carrier} u ${providerName}.`,
          sourceUrl: existing.sourceUrl,
          archiveId: existing.archiveId,
        });
      }
      await this.persistLocalIfNeeded();
      return existing;
    }

    this.state.shippingRates.push(rate);
    await this.upsertShippingRateSql(rate);
    await this.recordChange({
      entityType: 'shipping',
      entityId: rate.id,
      providerId: rate.providerId,
      providerName,
      action: 'created',
      fieldName: `${rate.destinationCountry} · ${rate.carrier}`,
      oldValue: '—',
      newValue: `${rate.priceUpTo2kgEur.toFixed(2)} EUR (do 2 kg, ${rate.deliveryType === 'pudo' ? 'PUDO/Box' : 'Adresa'})`,
      summary: `Přidán tarif dopravy do ${rate.destinationLabel} (${rate.carrier}) pro ${providerName}.`,
      sourceUrl: rate.sourceUrl,
      archiveId: rate.archiveId,
    });
    await this.persistLocalIfNeeded();
    return rate;
  }

  async addContact(contact: ContactPerson): Promise<ContactPerson> {
    await this.ensureDbStateSyncedForMutation();
    const providerName =
      this.state.providers.find((p) => p.id === contact.providerId)?.name || 'Neznámý operátor';
    this.state.contacts.push(contact);
    await this.upsertContactSql(contact);
    await this.recordChange({
      entityType: 'contact',
      entityId: contact.id,
      providerId: contact.providerId,
      providerName,
      action: 'created',
      fieldName: contact.position,
      oldValue: '—',
      newValue: `${contact.fullName} (${contact.position})`,
      summary: `Přidán kontakt ${contact.fullName} — ${contact.position} (${providerName}).`,
      sourceUrl: contact.sourceUrl,
      archiveId: contact.archiveId,
    });
    return contact;
  }

  async addClient(client: ClientReference): Promise<ClientReference> {
    await this.ensureDbStateSyncedForMutation();
    const providerName =
      this.state.providers.find((p) => p.id === client.providerId)?.name || 'Neznámý operátor';
    this.state.clients.push(client);
    await this.upsertClientSql(client);
    await this.recordChange({
      entityType: 'client',
      entityId: client.id,
      providerId: client.providerId,
      providerName,
      action: 'created',
      fieldName: 'Klient',
      oldValue: '—',
      newValue: `${client.clientName} (od ${client.sinceDate})`,
      summary: `Zaznamenán klient ${client.clientName} pro ${providerName}.`,
      sourceUrl: client.sourceUrl,
      archiveId: client.archiveId,
    });
    return client;
  }

  async updateClient(
    id: string,
    patch: Partial<
      Pick<
        ClientReference,
        'status' | 'untilDate' | 'verificationNote' | 'lastVerifiedAt' | 'sourceUrl' | 'sourceName' | 'archiveId'
      >
    >,
  ): Promise<ClientReference | null> {
    await this.ensureDbStateSyncedForMutation();
    const cl = this.state.clients.find((x) => x.id === id);
    if (!cl) return null;
    const oldStatus = cl.status || 'active';
    const providerName =
      this.state.providers.find((p) => p.id === cl.providerId)?.name || 'Neznámý operátor';
    Object.assign(cl, patch, { updatedAt: new Date().toISOString() });
    await this.upsertClientSql(cl);
    if (patch.status && patch.status !== oldStatus) {
      await this.recordChange({
        entityType: 'client',
        entityId: cl.id,
        providerId: cl.providerId,
        providerName,
        action: 'updated',
        fieldName: `Stav klienta ${cl.clientName}`,
        oldValue: oldStatus,
        newValue: `${patch.status}${cl.untilDate ? ` (do ${cl.untilDate})` : ''}`,
        summary: `Aktualizován stav klienta ${cl.clientName} u ${providerName}: ${cl.verificationNote || patch.status}`,
        sourceUrl: cl.sourceUrl,
        archiveId: cl.archiveId,
      });
    }
    await this.persistLocalIfNeeded();
    return cl;
  }

  async deleteClient(id: string, reason = 'Odstraněno uživatelem / neaktuální přiřazení'): Promise<boolean> {
    await this.ensureDbStateSyncedForMutation();
    const idx = this.state.clients.findIndex((x) => x.id === id);
    if (idx < 0) return false;
    const [removed] = this.state.clients.splice(idx, 1);
    const providerName =
      this.state.providers.find((p) => p.id === removed.providerId)?.name || 'Neznámý operátor';
    if (this.pool) {
      await this.pool.execute('DELETE FROM clients WHERE id = ?', [id]);
    }
    await this.recordChange({
      entityType: 'client',
      entityId: removed.id,
      providerId: removed.providerId,
      providerName,
      action: 'updated',
      fieldName: 'Odebrání klienta',
      oldValue: `${removed.clientName} (${providerName})`,
      newValue: 'Odebráno',
      summary: `Klient ${removed.clientName} odebrán od ${providerName}: ${reason}`,
      sourceUrl: removed.sourceUrl,
      archiveId: removed.archiveId,
    });
    await this.persistLocalIfNeeded();
    return true;
  }

  async hasClientForProvider(providerId: string, clientName: string): Promise<boolean> {
    await this.ensureDbStateSyncedForMutation();
    const norm = clientName.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    return this.state.clients.some(
      (c) =>
        c.providerId === providerId &&
        c.clientName.trim().toLowerCase().replace(/[^a-z0-9]/g, '') === norm,
    );
  }

  async addFinancial(report: FinancialReport): Promise<FinancialReport> {
    await this.ensureDbStateSyncedForMutation();
    const providerName =
      this.state.providers.find((p) => p.id === report.providerId)?.name || 'Neznámý operátor';
    const existing = this.state.financials.find(
      (f) => f.providerId === report.providerId && f.fiscalYear === report.fiscalYear,
    );
    if (existing) {
      const oldRev = `${existing.revenueEurM.toFixed(2)} mil. EUR`;
      Object.assign(existing, report, { id: existing.id });
      await this.upsertFinancialSql(existing);
      await this.recordChange({
        entityType: 'financial',
        entityId: existing.id,
        providerId: report.providerId,
        providerName,
        action: 'updated',
        fieldName: `Obrat ${report.fiscalYear}`,
        oldValue: oldRev,
        newValue: `${report.revenueEurM.toFixed(2)} mil. EUR`,
        summary: `Aktualizována výroční zpráva ${report.fiscalYear} pro ${providerName}.`,
        sourceUrl: report.sourceUrl,
        archiveId: report.archiveId,
      });
      await this.persistLocalIfNeeded();
      return existing;
    }
    this.state.financials.unshift(report);
    await this.upsertFinancialSql(report);
    await this.recordChange({
      entityType: 'financial',
      entityId: report.id,
      providerId: report.providerId,
      providerName,
      action: 'created',
      fieldName: `Výroční zpráva ${report.fiscalYear}`,
      oldValue: '—',
      newValue: `Obrat ${report.revenueEurM.toFixed(2)} mil. EUR`,
      summary: `Uloženy finanční výsledky ${report.fiscalYear} pro ${providerName}.`,
      sourceUrl: report.sourceUrl,
      archiveId: report.archiveId,
    });
    return report;
  }

  async addReview(review: CustomerReview, providerName?: string): Promise<CustomerReview> {
    await this.ensureDbStateSyncedForMutation();
    const provName =
      providerName ||
      this.state.providers.find((p) => p.id === review.providerId)?.name ||
      review.providerId;
    const existing = this.state.reviews.find(
      (r) =>
        r.providerId === review.providerId &&
        r.platform.toLowerCase() === review.platform.toLowerCase(),
    );
    if (existing) {
      const oldRating = existing.rating;
      Object.assign(existing, {
        rating: review.rating,
        reviewCount: review.reviewCount,
        summary: review.summary,
        pros: review.pros,
        cons: review.cons,
        sentiment: review.sentiment,
        publishedDate: review.publishedDate,
        sourceUrl: review.sourceUrl,
        archiveId: review.archiveId ?? existing.archiveId,
        updatedAt: review.updatedAt,
      });
      await this.upsertReviewSql(existing);
      if (oldRating !== review.rating) {
        await this.recordChange({
          entityType: 'review',
          entityId: existing.id,
          providerId: review.providerId,
          providerName: provName,
          action: 'updated',
          fieldName: `Hodnocení (${review.platform})`,
          oldValue: `${oldRating.toFixed(1)} / 5`,
          newValue: `${review.rating.toFixed(1)} / 5`,
          summary: `Aktualizováno hodnocení ${provName} na ${review.platform} (${review.rating.toFixed(1)}/5).`,
          sourceUrl: review.sourceUrl,
          archiveId: review.archiveId,
        });
      }
      await this.persistLocalIfNeeded();
      return existing;
    }
    this.state.reviews.unshift(review);
    await this.upsertReviewSql(review);
    await this.recordChange({
      entityType: 'review',
      entityId: review.id,
      providerId: review.providerId,
      providerName: provName,
      action: 'created',
      fieldName: `Recenze (${review.platform})`,
      oldValue: '—',
      newValue: `${review.rating.toFixed(1)} / 5 (${review.reviewCount})`,
      summary: `Přidány zákaznické recenze ${provName} z platformy ${review.platform}.`,
      sourceUrl: review.sourceUrl,
      archiveId: review.archiveId,
    });
    return review;
  }

  async addProviderWithPrices(provider: Provider, prices: ServicePrice[]): Promise<Provider> {
    await this.ensureDbStateSyncedForMutation();
    this.state.providers.push(provider);
    await this.upsertProviderSql(provider);
    for (const p of prices) {
      this.state.prices.push(p);
      await this.upsertPriceSql(p);
    }
    await this.recordChange({
      entityType: 'provider',
      entityId: provider.id,
      providerId: provider.id,
      providerName: provider.name,
      action: 'created',
      fieldName: 'Nový operátor',
      oldValue: '—',
      newValue: `${provider.name} (${provider.country})`,
      summary: `Přidán nový fulfillment operátor ${provider.name} včetně ceníku.`,
      sourceUrl: provider.sourceUrl,
      archiveId: provider.archiveId,
    });
    await this.createPriceListVersionSnapshot({
      providerId: provider.id,
      sourceUrl: provider.sourceUrl,
      sourceName: provider.sourceName,
      archiveId: provider.archiveId,
      note: 'Výchozí verze ceníku při zařazení operátora.',
    });
    return provider;
  }

  async updateProvider(
    providerId: string,
    patch: {
      name?: string;
      websiteUrl?: string;
      hqCity?: string;
      country?: string;
    },
  ): Promise<{ provider: Provider; previousName: string } | null> {
    await this.ensureDbStateSyncedForMutation();
    const provider = this.state.providers.find((p) => p.id === providerId);
    if (!provider) return null;

    const previousName = provider.name;
    const now = new Date().toISOString();
    let changed = false;

    const nextName = patch.name?.trim().slice(0, 120);
    if (nextName && nextName !== provider.name) {
      provider.name = nextName;
      changed = true;
    }
    if (patch.websiteUrl?.trim() && patch.websiteUrl.trim() !== provider.websiteUrl) {
      provider.websiteUrl = patch.websiteUrl.trim();
      changed = true;
    }
    if (patch.hqCity?.trim() && patch.hqCity.trim() !== provider.hqCity) {
      provider.hqCity = patch.hqCity.trim().slice(0, 100);
      changed = true;
    }
    if (patch.country?.trim() && patch.country.trim() !== provider.country) {
      provider.country = patch.country.trim().slice(0, 80);
      changed = true;
    }

    if (!changed) {
      return { provider, previousName };
    }

    provider.updatedAt = now;
    await this.upsertProviderSql(provider);

    if (nextName && nextName !== previousName) {
      for (const s of this.state.sources) {
        if (s.providerId === providerId) {
          s.providerName = nextName;
        }
      }
      for (const n of this.state.news) {
        if (n.providerId === providerId) {
          n.providerName = nextName;
        }
      }
      if (this.pool) {
        await this.pool.query(
          'UPDATE monitored_sources SET provider_name = ? WHERE provider_id = ?',
          [nextName, providerId],
        );
        await this.pool.query(
          'UPDATE news_items SET provider_name = ? WHERE provider_id = ?',
          [nextName, providerId],
        );
        this.invalidateCache();
      }
      await this.recordChange({
        entityType: 'provider',
        entityId: provider.id,
        providerId: provider.id,
        providerName: nextName,
        action: 'updated',
        fieldName: 'name',
        oldValue: previousName,
        newValue: nextName,
        summary: `Název operátora upraven z „${previousName}“ na „${nextName}“.`,
        sourceUrl: provider.websiteUrl,
        archiveId: provider.archiveId,
      });
    } else {
      await this.persistLocalIfNeeded();
    }

    return { provider, previousName };
  }

  async addMonitoredSource(source: MonitoredSource): Promise<MonitoredSource> {
    await this.ensureDbStateSyncedForMutation();
    this.state.sources.unshift(source);
    await this.upsertSourceSql(source);
    await this.recordChange({
      entityType: 'source',
      entityId: source.id,
      providerId: source.providerId,
      providerName: source.providerName,
      action: 'created',
      fieldName: source.sourceType,
      oldValue: '—',
      newValue: source.url,
      summary: `Přidán sledovaný zdroj „${source.name}“.`,
      sourceUrl: source.url,
      archiveId: source.lastArchiveId,
    });
    return source;
  }

  async updateSourceCheck(
    sourceId: string,
    patch: Partial<Pick<MonitoredSource, 'lastCheckedAt' | 'lastStatus' | 'lastHttpCode' | 'lastArchiveId' | 'itemsExtracted'>>,
  ): Promise<MonitoredSource | null> {
    await this.ensureDbStateSyncedForMutation();
    const src = this.state.sources.find((s) => s.id === sourceId);
    if (!src) return null;
    Object.assign(src, patch);
    if (patch.lastCheckedAt) {
      this.state.lastSyncAt = patch.lastCheckedAt;
    }
    await this.upsertSourceSql(src);
    await this.persistLocalIfNeeded();
    return src;
  }

  async addSearchQuery(sq: SearchQuerySource): Promise<SearchQuerySource> {
    await this.ensureDbStateSyncedForMutation();
    this.state.searchQueries.unshift(sq);
    await this.upsertSearchQuerySql(sq);
    await this.recordChange({
      entityType: 'source',
      entityId: sq.id,
      providerId: null,
      providerName: 'AI vyhledávání',
      action: 'created',
      fieldName: 'Vyhledávací fráze',
      oldValue: '—',
      newValue: `${sq.query} (${sq.language})`,
      summary: `Přidána AI vyhledávací fráze „${sq.query}“${sq.autoAddProviders ? ' s automatickým doplňováním operátorů' : ''}.`,
      sourceUrl: 'https://www.google.com',
      archiveId: null,
    });
    return sq;
  }

  async updateSearchQuery(
    id: string,
    patch: Partial<
      Pick<
        SearchQuerySource,
        | 'active'
        | 'autoAddProviders'
        | 'lastRunAt'
        | 'lastStatus'
        | 'providersDiscovered'
        | 'sourcesDiscovered'
        | 'newsDiscovered'
        | 'contactsDiscovered'
      >
    >,
  ): Promise<SearchQuerySource | null> {
    await this.ensureDbStateSyncedForMutation();
    const sq = this.state.searchQueries.find((x) => x.id === id);
    if (!sq) return null;
    Object.assign(sq, patch);
    await this.upsertSearchQuerySql(sq);
    await this.persistLocalIfNeeded();
    return sq;
  }

  async hasContactPerson(providerId: string, fullName: string, linkedinUrl?: string): Promise<boolean> {
    await this.ensureDbStateSyncedForMutation();
    const normName = fullName.trim().toLowerCase();
    const normLi = (linkedinUrl || '').replace(/\/$/, '').toLowerCase();
    return this.state.contacts.some(
      (c) =>
        (c.providerId === providerId && c.fullName.trim().toLowerCase() === normName) ||
        (normLi.includes('linkedin.com/in/') &&
          c.linkedinUrl.replace(/\/$/, '').toLowerCase() === normLi),
    );
  }

  async findProviderByNameOrHost(name: string, websiteUrl: string): Promise<Provider | undefined> {
    await this.ensureDbStateSyncedForMutation();
    const normName = name.toLowerCase().replace(/[^a-z0-9]/g, '');
    let host = '';
    try {
      host = new URL(websiteUrl).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      host = '';
    }
    return this.state.providers.find((p) => {
      const pNorm = p.name.toLowerCase().replace(/[^a-z0-9]/g, '');
      let pHost = '';
      try {
        pHost = new URL(p.websiteUrl).hostname.replace(/^www\./, '').toLowerCase();
      } catch {
        pHost = '';
      }
      return (
        (normName && (pNorm === normName || pNorm.includes(normName) || normName.includes(pNorm))) ||
        (host && pHost && host === pHost)
      );
    });
  }

  async hasSourceUrl(url: string): Promise<boolean> {
    await this.ensureDbStateSyncedForMutation();
    const clean = url.replace(/\/$/, '').toLowerCase();
    return this.state.sources.some((s) => s.url.replace(/\/$/, '').toLowerCase() === clean);
  }

  async addWeeklyReport(report: WeeklyReportRecord): Promise<WeeklyReportRecord> {
    await this.ensureDbStateSyncedForMutation();
    this.state.weeklyReports.unshift(report);
    await this.upsertReportSql(report);
    await this.recordChange({
      entityType: 'report',
      entityId: report.id,
      providerId: null,
      providerName: 'Celý trh EU',
      action: 'created',
      fieldName: 'Týdenní PDF shrnutí',
      oldValue: '—',
      newValue: `${report.weekLabel} (${report.fileName})`,
      summary: `Vygenerován týdenní PDF report za období ${report.periodStart} – ${report.periodEnd}.`,
      sourceUrl: `/api/reports/${report.id}/download`,
      archiveId: null,
    });
    return report;
  }

  async getWeeklyReportById(id: string): Promise<WeeklyReportRecord | undefined> {
    return this.cachedQuery(`report:${id}`, async () => {
      if (this.pool) {
        const [rows] = await this.pool.query('SELECT * FROM weekly_reports WHERE id = ? LIMIT 1', [
          id,
        ]);
        const row = (rows as Array<Record<string, unknown>>)[0];
        return row ? mapReportRow(row) : undefined;
      }
      return this.state.weeklyReports.find((r) => r.id === id);
    });
  }

  /* ==================== AUTH USERS & SESSIONS (DB-FIRST) ==================== */

  async findUserByUsername(username: string): Promise<StoredUserRecord | null> {
    await this.init();
    const norm = username.trim().toLowerCase();
    if (this.pool) {
      const [rows] = await this.pool.query(
        'SELECT * FROM app_users WHERE LOWER(username) = ? LIMIT 1',
        [norm],
      );
      const row = (rows as Array<Record<string, unknown>>)[0];
      return row ? mapUserRow(row) : null;
    }
    const users = this.state.users || [];
    return users.find((u) => u.username.trim().toLowerCase() === norm) || null;
  }

  async findUserById(id: string): Promise<StoredUserRecord | null> {
    await this.init();
    if (this.pool) {
      const [rows] = await this.pool.query('SELECT * FROM app_users WHERE id = ? LIMIT 1', [id]);
      const row = (rows as Array<Record<string, unknown>>)[0];
      return row ? mapUserRow(row) : null;
    }
    const users = this.state.users || [];
    return users.find((u) => u.id === id) || null;
  }

  async upsertUser(user: StoredUserRecord): Promise<void> {
    await this.init();
    if (this.pool) {
      await this.pool.execute(
        `INSERT INTO app_users (id, username, password_hash, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           username = VALUES(username),
           password_hash = VALUES(password_hash),
           role = VALUES(role),
           updated_at = VALUES(updated_at)`,
        [
          user.id,
          user.username,
          user.passwordHash,
          user.role,
          toMysqlDatetime(user.createdAt),
          toMysqlDatetime(user.updatedAt),
        ],
      );
      return;
    }
    if (!Array.isArray(this.state.users)) this.state.users = [];
    const idx = this.state.users.findIndex(
      (u) => u.id === user.id || u.username.toLowerCase() === user.username.toLowerCase(),
    );
    if (idx >= 0) this.state.users[idx] = user;
    else this.state.users.push(user);
    await this.saveLocalState();
  }

  async countUsers(): Promise<number> {
    await this.init();
    if (this.pool) {
      const [rows] = await this.pool.query('SELECT COUNT(*) AS cnt FROM app_users');
      return Number((rows as Array<{ cnt?: number }>)[0]?.cnt || 0);
    }
    return (this.state.users || []).length;
  }

  async createSession(session: StoredSessionRecord): Promise<void> {
    await this.init();
    if (this.pool) {
      await this.pool.execute(
        `INSERT INTO auth_sessions (id, user_id, refresh_token_hash, last_activity_at, expires_at, revoked, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          session.id,
          session.userId,
          session.refreshTokenHash,
          toMysqlDatetime(session.lastActivityAt),
          toMysqlDatetime(session.expiresAt),
          session.revoked ? 1 : 0,
          toMysqlDatetime(session.createdAt),
        ],
      );
      return;
    }
    if (!Array.isArray(this.state.sessions)) this.state.sessions = [];
    this.state.sessions.push(session);
    // Keep local session list tidy
    if (this.state.sessions.length > 50) {
      this.state.sessions = this.state.sessions.slice(-50);
    }
    await this.saveLocalState();
  }

  async findSessionById(id: string): Promise<StoredSessionRecord | null> {
    await this.init();
    if (this.pool) {
      const [rows] = await this.pool.query('SELECT * FROM auth_sessions WHERE id = ? LIMIT 1', [
        id,
      ]);
      const row = (rows as Array<Record<string, unknown>>)[0];
      return row ? mapSessionRow(row) : null;
    }
    const sessions = this.state.sessions || [];
    return sessions.find((s) => s.id === id) || null;
  }

  async findSessionByRefreshHash(refreshTokenHash: string): Promise<StoredSessionRecord | null> {
    await this.init();
    if (this.pool) {
      const [rows] = await this.pool.query(
        'SELECT * FROM auth_sessions WHERE refresh_token_hash = ? LIMIT 1',
        [refreshTokenHash],
      );
      const row = (rows as Array<Record<string, unknown>>)[0];
      return row ? mapSessionRow(row) : null;
    }
    const sessions = this.state.sessions || [];
    return sessions.find((s) => s.refreshTokenHash === refreshTokenHash) || null;
  }

  async updateSessionActivity(
    id: string,
    lastActivityAt: string,
    expiresAt: string,
  ): Promise<void> {
    await this.init();
    if (this.pool) {
      await this.pool.execute(
        'UPDATE auth_sessions SET last_activity_at = ?, expires_at = ? WHERE id = ?',
        [toMysqlDatetime(lastActivityAt), toMysqlDatetime(expiresAt), id],
      );
      return;
    }
    const sess = (this.state.sessions || []).find((s) => s.id === id);
    if (sess) {
      sess.lastActivityAt = lastActivityAt;
      sess.expiresAt = expiresAt;
      await this.saveLocalState();
    }
  }

  async rotateSessionToken(
    id: string,
    newRefreshTokenHash: string,
    lastActivityAt: string,
    expiresAt: string,
  ): Promise<void> {
    await this.init();
    if (this.pool) {
      await this.pool.execute(
        `UPDATE auth_sessions
         SET refresh_token_hash = ?, last_activity_at = ?, expires_at = ?
         WHERE id = ?`,
        [
          newRefreshTokenHash,
          toMysqlDatetime(lastActivityAt),
          toMysqlDatetime(expiresAt),
          id,
        ],
      );
      return;
    }
    const sess = (this.state.sessions || []).find((s) => s.id === id);
    if (sess) {
      sess.refreshTokenHash = newRefreshTokenHash;
      sess.lastActivityAt = lastActivityAt;
      sess.expiresAt = expiresAt;
      await this.saveLocalState();
    }
  }

  async revokeSession(id: string): Promise<void> {
    await this.init();
    if (this.pool) {
      await this.pool.execute('UPDATE auth_sessions SET revoked = 1 WHERE id = ?', [id]);
      return;
    }
    const sess = (this.state.sessions || []).find((s) => s.id === id);
    if (sess) {
      sess.revoked = true;
      await this.saveLocalState();
    }
  }

  async revokeAllUserSessions(userId: string): Promise<void> {
    await this.init();
    if (this.pool) {
      await this.pool.execute('UPDATE auth_sessions SET revoked = 1 WHERE user_id = ?', [userId]);
      return;
    }
    for (const s of this.state.sessions || []) {
      if (s.userId === userId) s.revoked = true;
    }
    await this.saveLocalState();
  }
}

export const store = new FulfillmentStore();
