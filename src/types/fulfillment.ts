export type AppLanguage = 'cs' | 'en';
export type ArchiveVariantKey = 'original' | 'cs' | 'en';

export type NewsCategory =
  | 'robotizace'
  | 'vyrocni_zpravy'
  | 'konference'
  | 'expanze';

export type ServiceType =
  | 'inbound'
  | 'storage_pallet'
  | 'storage_shelf'
  | 'pick_pack_base'
  | 'pick_pack_extra'
  | 'packaging'
  | 'shipping_eu'
  | 'returns';

export type HiddenFeeSeverity = 'high' | 'medium' | 'low';

export type SourceType =
  | 'cenik'
  | 'vyrocni_zprava'
  | 'zpravodajstvi'
  | 'recenze'
  | 'konference'
  | 'socialni_site'
  | 'kontakty';

export interface Provider {
  id: string;
  name: string;
  country: string;
  hqCity: string;
  websiteUrl: string;
  countriesServed: string[];
  warehouseCount: number;
  totalAreaSqm: number;
  minOrdersMonthly: number;
  slaSameDayCutoff: string;
  integrations: string[];
  summary: string;
  sourceUrl: string;
  sourceName: string;
  archiveId: string | null;
  updatedAt: string;
}

export interface ServicePrice {
  id: string;
  providerId: string;
  serviceType: ServiceType;
  serviceLabel: string;
  unit: string;
  priceEur: number;
  notes: string;
  sourceUrl: string;
  sourceName: string;
  archiveId: string | null;
  updatedAt: string;
}

export type ShippingDeliveryType = 'home' | 'pudo';

export interface ShippingRate {
  id: string;
  providerId: string;
  destinationCountry: string;
  destinationLabel: string;
  carrier: string;
  deliveryType: ShippingDeliveryType;
  priceUpTo1kgEur: number;
  priceUpTo2kgEur: number;
  priceUpTo5kgEur: number;
  priceUpTo10kgEur: number;
  codFeeEur: number | null;
  fuelSurchargePct: number;
  transitDays: string;
  notes: string;
  sourceName: string;
  sourceUrl: string;
  archiveId: string | null;
  updatedAt: string;
}

export interface HiddenFee {
  id: string;
  providerId: string;
  feeName: string;
  category: string;
  estimatedEur: string;
  billingTrigger: string;
  severity: HiddenFeeSeverity;
  notes: string;
  sourceUrl: string;
  sourceName: string;
  archiveId: string | null;
  updatedAt: string;
}

export interface CustomerReview {
  id: string;
  providerId: string;
  platform: string;
  rating: number;
  reviewCount: number;
  summary: string;
  pros: string;
  cons: string;
  sentiment: 'positive' | 'mixed' | 'negative';
  publishedDate: string;
  sourceUrl: string;
  archiveId: string | null;
  updatedAt: string;
}

export interface NewsItem {
  id: string;
  providerId: string | null;
  providerName: string;
  title: string;
  titleEn?: string;
  titleOriginal?: string;
  category: NewsCategory;
  language?: string;
  summary: string;
  summaryEn?: string;
  summaryOriginal?: string;
  keyFacts: string[];
  keyFactsEn?: string[];
  publishedDate: string;
  sourceName: string;
  sourceUrl: string;
  archiveId: string | null;
  updatedAt: string;
}

export interface ContactPerson {
  id: string;
  providerId: string;
  fullName: string;
  position: string;
  department: string;
  email: string;
  phone: string;
  linkedinUrl: string;
  location: string;
  sourceUrl: string;
  sourceName: string;
  archiveId: string | null;
  updatedAt: string;
}

export interface FinancialReport {
  id: string;
  providerId: string;
  fiscalYear: number;
  revenueEurM: number;
  ebitdaEurM: number | null;
  netProfitEurM: number | null;
  yoyGrowthPct: number | null;
  employees: number | null;
  annualParcelsM: number | null;
  reportTitle: string;
  sourceName: string;
  sourceUrl: string;
  archiveId: string | null;
  updatedAt: string;
}

export type ClientRelationshipStatus = 'active' | 'historical' | 'unverified';

export interface ClientReference {
  id: string;
  providerId: string;
  clientName: string;
  industry: string;
  country: string;
  sinceDate: string;
  untilDate?: string | null;
  status?: ClientRelationshipStatus;
  verificationNote?: string;
  lastVerifiedAt?: string | null;
  services: string[];
  clientRevenueEurM: number | null;
  annualParcels: number | null;
  annualUnits: number | null;
  skuCount: number | null;
  notes: string;
  sourceName: string;
  sourceUrl: string;
  archiveId: string | null;
  updatedAt: string;
}

export interface MonitoredSource {
  id: string;
  providerId: string | null;
  providerName: string;
  name: string;
  url: string;
  sourceType: SourceType;
  language?: string;
  region?: string;
  checkFrequency: 'daily' | 'weekly';
  active: boolean;
  lastCheckedAt: string | null;
  lastStatus: 'ok' | 'warning' | 'error' | 'pending';
  lastHttpCode: number | null;
  lastArchiveId: string | null;
  itemsExtracted: number;
  notes: string;
}

export type SearchQueryScope =
  | 'discover_providers'
  | 'news_fairs'
  | 'pricing_fees'
  | 'financials'
  | 'social_media'
  | 'linkedin_contacts';

export interface SearchQuerySource {
  id: string;
  query: string;
  language: string;
  region: string;
  scope: SearchQueryScope;
  autoAddProviders: boolean;
  active: boolean;
  lastRunAt: string | null;
  lastStatus: 'ok' | 'warning' | 'error' | 'pending';
  providersDiscovered: number;
  sourcesDiscovered: number;
  newsDiscovered: number;
  contactsDiscovered?: number;
  notes: string;
}

export interface ArchiveVariantMeta {
  fileName: string;
  byteSize: number;
  language?: string;
}

export interface ArchivedSnapshot {
  id: string;
  sourceUrl: string;
  title: string;
  contentType: string;
  httpStatus: number;
  sha256: string;
  byteSize: number;
  fileName: string;
  excerpt: string;
  originalLanguage?: string;
  variants?: {
    original?: ArchiveVariantMeta;
    cs?: ArchiveVariantMeta;
    en?: ArchiveVariantMeta;
  };
  fetchedAt: string;
}

export interface ChangeHistoryEntry {
  id: string;
  entityType:
    | 'provider'
    | 'price'
    | 'shipping'
    | 'hidden_fee'
    | 'review'
    | 'news'
    | 'contact'
    | 'financial'
    | 'client'
    | 'source'
    | 'report';
  entityId: string;
  providerId: string | null;
  providerName: string;
  action: 'created' | 'updated' | 'synced' | 'archived';
  fieldName: string;
  oldValue: string;
  newValue: string;
  summary: string;
  sourceUrl: string;
  archiveId: string | null;
  changedAt: string;
}

export interface WeeklyReportRecord {
  id: string;
  weekLabel: string;
  periodStart: string;
  periodEnd: string;
  fileName: string;
  byteSize: number;
  summaryHighlights: string[];
  generatedBy: 'auto_weekly' | 'manual';
  createdAt: string;
}

export interface DashboardCounts {
  providers: number;
  prices: number;
  shippingRates: number;
  hiddenFees: number;
  reviews: number;
  news: number;
  contacts: number;
  financials: number;
  clients: number;
  sources: number;
  searchQueries: number;
  archives: number;
  changeHistory: number;
  weeklyReports: number;
}

export interface OverviewPayload {
  storageEngine: 'mariadb' | 'local_json';
  mariadbConfigured: boolean;
  lastSyncAt: string | null;
  nextSyncAt: string | null;
  nextWeeklyReportAt: string | null;
  counts: DashboardCounts;
  providers: Provider[];
}

export interface PriceListItemSnapshot {
  serviceType: ServicePrice['serviceType'];
  serviceLabel: string;
  unit: string;
  priceEur: number;
  notes: string;
}

export interface PriceListDiffItem {
  serviceType: string;
  serviceLabel: string;
  unit: string;
  oldPriceEur: number | null;
  newPriceEur: number | null;
  deltaEur: number | null;
  deltaPct: number | null;
  changeType: 'increased' | 'decreased' | 'added' | 'removed';
}

export interface PriceListVersion {
  id: string;
  providerId: string;
  versionNumber: number;
  versionLabel: string;
  effectiveDate: string;
  sourceUrl: string;
  sourceName: string;
  archiveId: string | null;
  items: PriceListItemSnapshot[];
  diffsFromPrevious: PriceListDiffItem[];
  changeSummary: string;
  createdAt: string;
}

export interface ProviderDetailPayload {
  provider: Provider;
  prices: ServicePrice[];
  priceListVersions: PriceListVersion[];
  shippingRates: ShippingRate[];
  hiddenFees: HiddenFee[];
  reviews: CustomerReview[];
  news: NewsItem[];
  contacts: ContactPerson[];
  financials: FinancialReport[];
  clients: ClientReference[];
  changeHistory: ChangeHistoryEntry[];
}

export interface AuthUser {
  id: string;
  username: string;
  role: string;
}

export interface AuthTokensPayload {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  inactivityTimeoutSeconds: number;
  user: AuthUser;
}

export interface DashboardPayload {
  storageEngine: 'mariadb' | 'local_json';
  mariadbConfigured: boolean;
  lastSyncAt: string | null;
  nextSyncAt: string | null;
  nextWeeklyReportAt: string | null;
  counts?: DashboardCounts;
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
}
