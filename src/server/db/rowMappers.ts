import type {
  ArchivedSnapshot,
  ChangeHistoryEntry,
  ClientReference,
  ContactPerson,
  CustomerReview,
  FinancialReport,
  HiddenFee,
  MonitoredSource,
  NewsItem,
  PriceListDiffItem,
  PriceListItemSnapshot,
  PriceListVersion,
  Provider,
  SearchQuerySource,
  ServicePrice,
  ShippingRate,
  WeeklyReportRecord,
} from '../../types/fulfillment.ts';
import type { StoredSessionRecord, StoredUserRecord } from '../services/auth.ts';

export function fromMysqlDate(val: unknown): string {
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

export function parseJsonArray<T>(val: unknown): T[] {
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

export function parseJsonObject<T>(val: unknown): T | undefined {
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

export function mapProviderRow(r: Record<string, unknown>): Provider {
  return {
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
  };
}

export function mapPriceRow(r: Record<string, unknown>): ServicePrice {
  return {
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
  };
}

export function mapShippingRateRow(r: Record<string, unknown>): ShippingRate {
  return {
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
    codFeeEur: r.cod_fee_eur !== null && r.cod_fee_eur !== undefined ? Number(r.cod_fee_eur) : null,
    fuelSurchargePct: Number(r.fuel_surcharge_pct),
    transitDays: String(r.transit_days),
    notes: String(r.notes || ''),
    sourceName: String(r.source_name),
    sourceUrl: String(r.source_url),
    archiveId: r.archive_id ? String(r.archive_id) : null,
    updatedAt: fromMysqlDate(r.updated_at),
  };
}

export function mapHiddenFeeRow(r: Record<string, unknown>): HiddenFee {
  return {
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
  };
}

export function mapReviewRow(r: Record<string, unknown>): CustomerReview {
  return {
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
  };
}

export function mapNewsRow(r: Record<string, unknown>): NewsItem {
  return {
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
  };
}

export function mapContactRow(r: Record<string, unknown>): ContactPerson {
  return {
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
  };
}

export function mapFinancialRow(r: Record<string, unknown>): FinancialReport {
  return {
    id: String(r.id),
    providerId: String(r.provider_id),
    fiscalYear: Number(r.fiscal_year),
    revenueEurM: Number(r.revenue_eur_m),
    ebitdaEurM: r.ebitda_eur_m !== null && r.ebitda_eur_m !== undefined ? Number(r.ebitda_eur_m) : null,
    netProfitEurM:
      r.net_profit_eur_m !== null && r.net_profit_eur_m !== undefined ? Number(r.net_profit_eur_m) : null,
    yoyGrowthPct:
      r.yoy_growth_pct !== null && r.yoy_growth_pct !== undefined ? Number(r.yoy_growth_pct) : null,
    employees: r.employees !== null && r.employees !== undefined ? Number(r.employees) : null,
    annualParcelsM:
      r.annual_parcels_m !== null && r.annual_parcels_m !== undefined ? Number(r.annual_parcels_m) : null,
    reportTitle: String(r.report_title),
    sourceName: String(r.source_name),
    sourceUrl: String(r.source_url),
    archiveId: r.archive_id ? String(r.archive_id) : null,
    updatedAt: fromMysqlDate(r.updated_at),
  };
}

export function mapClientRow(r: Record<string, unknown>): ClientReference {
  return {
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
    clientRevenueEurM:
      r.client_revenue_eur_m !== null && r.client_revenue_eur_m !== undefined
        ? Number(r.client_revenue_eur_m)
        : null,
    annualParcels:
      r.annual_parcels !== null && r.annual_parcels !== undefined ? Number(r.annual_parcels) : null,
    annualUnits:
      r.annual_units !== null && r.annual_units !== undefined ? Number(r.annual_units) : null,
    skuCount: r.sku_count !== null && r.sku_count !== undefined ? Number(r.sku_count) : null,
    notes: String(r.notes),
    sourceName: String(r.source_name),
    sourceUrl: String(r.source_url),
    archiveId: r.archive_id ? String(r.archive_id) : null,
    updatedAt: fromMysqlDate(r.updated_at),
  };
}

export function mapSourceRow(r: Record<string, unknown>): MonitoredSource {
  return {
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
    lastHttpCode: r.last_http_code !== null && r.last_http_code !== undefined ? Number(r.last_http_code) : null,
    lastArchiveId: r.last_archive_id ? String(r.last_archive_id) : null,
    itemsExtracted: Number(r.items_extracted),
    notes: String(r.notes),
  };
}

export function mapSearchQueryRow(r: Record<string, unknown>): SearchQuerySource {
  return {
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
  };
}

export function mapArchiveRow(r: Record<string, unknown>): ArchivedSnapshot {
  return {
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
  };
}

export function mapHistoryRow(r: Record<string, unknown>): ChangeHistoryEntry {
  return {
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
  };
}

export function mapReportRow(r: Record<string, unknown>): WeeklyReportRecord {
  return {
    id: String(r.id),
    weekLabel: String(r.week_label),
    periodStart: String(r.period_start),
    periodEnd: String(r.period_end),
    fileName: String(r.file_name),
    byteSize: Number(r.byte_size),
    summaryHighlights: parseJsonArray<string>(r.summary_highlights_json),
    generatedBy: String(r.generated_by) as WeeklyReportRecord['generatedBy'],
    createdAt: fromMysqlDate(r.created_at),
  };
}

export function mapUserRow(r: Record<string, unknown>): StoredUserRecord {
  return {
    id: String(r.id),
    username: String(r.username),
    passwordHash: String(r.password_hash),
    role: String(r.role || 'admin'),
    createdAt: fromMysqlDate(r.created_at),
    updatedAt: fromMysqlDate(r.updated_at),
  };
}

export function mapSessionRow(r: Record<string, unknown>): StoredSessionRecord {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    refreshTokenHash: String(r.refresh_token_hash),
    lastActivityAt: fromMysqlDate(r.last_activity_at),
    expiresAt: fromMysqlDate(r.expires_at),
    revoked: Boolean(r.revoked),
    createdAt: fromMysqlDate(r.created_at),
  };
}

export function mapPriceListVersionRow(r: Record<string, unknown>): PriceListVersion {
  return {
    id: String(r.id),
    providerId: String(r.provider_id),
    versionNumber: Number(r.version_number),
    versionLabel: String(r.version_label),
    effectiveDate: String(r.effective_date),
    sourceUrl: String(r.source_url),
    sourceName: String(r.source_name),
    archiveId: r.archive_id ? String(r.archive_id) : null,
    items: parseJsonArray<PriceListItemSnapshot>(r.items_json),
    diffsFromPrevious: parseJsonArray<PriceListDiffItem>(r.diffs_json),
    changeSummary: String(r.change_summary || ''),
    createdAt: fromMysqlDate(r.created_at),
  };
}
