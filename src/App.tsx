import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  FileDown,
  Globe,
  History,
  LogOut,
  Menu,
  Newspaper,
  RefreshCw,
  Truck,
  Users,
  X,
} from 'lucide-react';
import type {
  ClientRelationshipStatus,
  DashboardPayload,
  OverviewPayload,
  ServicePrice,
} from './types/fulfillment';
import { useI18n } from './i18n/I18nContext';
import { LoginView } from './components/LoginView';
import { ComparisonView } from './components/ComparisonView';
import { ShippingComparisonView } from './components/ShippingComparisonView';
import { FeesReviewsView } from './components/FeesReviewsView';
import { NewsView } from './components/NewsView';
import { FinanceClientsView } from './components/FinanceClientsView';
import {
  ChangeHistoryView,
  ContactsView,
  SourcesView,
  WeeklyReportsView,
} from './components/ContactsSourcesHistoryViews';
import { ArchiveDrawer } from './components/ArchiveDrawer';
import { ProviderDetailDrawer } from './components/ProviderDetailDrawer';
import {
  authFetch,
  getAuthState,
  logoutUser,
  restoreSession,
  subscribeAuthState,
  type ClientAuthState,
} from './utils/api';
import { formatDateTimeCz } from './utils/format';

type TabId =
  | 'comparison'
  | 'shipping'
  | 'fees_reviews'
  | 'news'
  | 'finance_clients'
  | 'contacts'
  | 'sources'
  | 'history'
  | 'reports';

const TAB_ENDPOINTS: Record<TabId, string> = {
  comparison: '/api/tabs/comparison',
  shipping: '/api/tabs/shipping',
  fees_reviews: '/api/tabs/fees-reviews',
  news: '/api/tabs/news',
  finance_clients: '/api/tabs/finance-clients',
  contacts: '/api/tabs/contacts',
  sources: '/api/tabs/sources',
  history: '/api/tabs/history',
  reports: '/api/tabs/reports',
};

const NAV_ITEMS: Array<{
  id: TabId;
  labelCs: string;
  labelEn: string;
  breadcrumbCs: string;
  breadcrumbEn: string;
  icon: typeof BarChart3;
}> = [
  {
    id: 'comparison',
    labelCs: 'Cenové srovnání',
    labelEn: 'Price Comparison',
    breadcrumbCs: 'Cenové srovnání',
    breadcrumbEn: 'Price Comparison',
    icon: BarChart3,
  },
  {
    id: 'shipping',
    labelCs: 'Doprava & přepravci',
    labelEn: 'Shipping & Carriers',
    breadcrumbCs: 'Doprava a přepravci',
    breadcrumbEn: 'Shipping & Carriers',
    icon: Truck,
  },
  {
    id: 'fees_reviews',
    labelCs: 'Skryté poplatky & recenze',
    labelEn: 'Hidden Fees & Reviews',
    breadcrumbCs: 'Poplatky a recenze',
    breadcrumbEn: 'Hidden Fees & Reviews',
    icon: AlertTriangle,
  },
  {
    id: 'news',
    labelCs: 'Zprávy & robotizace',
    labelEn: 'News & Robotics',
    breadcrumbCs: 'Kolektor zpráv',
    breadcrumbEn: 'News Collector',
    icon: Newspaper,
  },
  {
    id: 'finance_clients',
    labelCs: 'Finance & klienti',
    labelEn: 'Financials & Clients',
    breadcrumbCs: 'Výroční zprávy a klienti',
    breadcrumbEn: 'Annual Reports & Clients',
    icon: Building2,
  },
  {
    id: 'contacts',
    labelCs: 'Kontakty',
    labelEn: 'Contacts',
    breadcrumbCs: 'Kontaktní osoby',
    breadcrumbEn: 'Key Contacts',
    icon: Users,
  },
  {
    id: 'sources',
    labelCs: 'Sledované zdroje',
    labelEn: 'Monitored Sources',
    breadcrumbCs: 'Sledované zdroje',
    breadcrumbEn: 'Monitored Sources',
    icon: Globe,
  },
  {
    id: 'history',
    labelCs: 'Historie změn',
    labelEn: 'Change History',
    breadcrumbCs: 'Historie změn',
    breadcrumbEn: 'Change History',
    icon: History,
  },
  {
    id: 'reports',
    labelCs: 'Týdenní PDF reporty',
    labelEn: 'Weekly PDF Reports',
    breadcrumbCs: 'Týdenní PDF shrnutí',
    breadcrumbEn: 'Weekly PDF Summaries',
    icon: FileDown,
  },
];

function createEmptyDashboard(overview: OverviewPayload): DashboardPayload {
  return {
    storageEngine: overview.storageEngine,
    mariadbConfigured: overview.mariadbConfigured,
    lastSyncAt: overview.lastSyncAt,
    nextSyncAt: overview.nextSyncAt,
    nextWeeklyReportAt: overview.nextWeeklyReportAt,
    counts: overview.counts,
    providers: overview.providers,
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
  };
}

function mergeOverview(
  prev: DashboardPayload | null,
  overview: OverviewPayload,
): DashboardPayload {
  if (!prev) {
    return createEmptyDashboard(overview);
  }
  return {
    ...prev,
    storageEngine: overview.storageEngine,
    mariadbConfigured: overview.mariadbConfigured,
    lastSyncAt: overview.lastSyncAt,
    nextSyncAt: overview.nextSyncAt,
    nextWeeklyReportAt: overview.nextWeeklyReportAt,
    counts: overview.counts,
    providers: overview.providers,
  };
}

export default function App() {
  const { lang, setLang, t } = useI18n();
  const [auth, setAuth] = useState<ClientAuthState>(() => getAuthState());
  const [activeTab, setActiveTab] = useState<TabId>('comparison');
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [tabLoading, setTabLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [syncingSourceId, setSyncingSourceId] = useState<string | null>(null);
  const [runningQueryId, setRunningQueryId] = useState<string | null>(null);
  const [runningAllDiscovery, setRunningAllDiscovery] = useState(false);
  const [discoveringLinkedIn, setDiscoveringLinkedIn] = useState(false);
  const [verifyingClients, setVerifyingClients] = useState(false);
  const [discoveringClients, setDiscoveringClients] = useState(false);
  const [researchingShipping, setResearchingShipping] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);

  const [selectedArchiveId, setSelectedArchiveId] = useState<string | null>(null);
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const unsubscribe = subscribeAuthState((next) => {
      setAuth(next);
      if (!next.authenticated) {
        setData(null);
        setSelectedArchiveId(null);
        setSelectedProviderId(null);
        setMobileMenuOpen(false);
        setError(null);
        setNotice(null);
      }
    });
    void restoreSession();
    return unsubscribe;
  }, []);

  const loadOverview = useCallback(async () => {
    const res = await authFetch('/api/overview');
    const json = await res.json();
    if (!res.ok) {
      throw new Error(
        json.error || t('Nepodařilo se načíst přehled.', 'Failed to load overview.'),
      );
    }
    const overview = json as OverviewPayload;
    setData((prev) => mergeOverview(prev, overview));
    return overview;
  }, [t]);

  const loadTabData = useCallback(
    async (tab: TabId) => {
      setTabLoading(true);
      try {
        const res = await authFetch(TAB_ENDPOINTS[tab]);
        const json = await res.json();
        if (!res.ok) {
          throw new Error(
            json.error || t('Nepodařilo se načíst data záložky.', 'Failed to load tab data.'),
          );
        }
        setData((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            ...(json as Partial<DashboardPayload>),
          };
        });
      } finally {
        setTabLoading(false);
      }
    },
    [t],
  );

  const loadActiveView = useCallback(
    async (tab: TabId) => {
      setError(null);
      if (!data) setLoading(true);
      try {
        const [overviewRes, tabRes] = await Promise.all([
          authFetch('/api/overview'),
          authFetch(TAB_ENDPOINTS[tab]),
        ]);
        const [overviewJson, tabJson] = await Promise.all([
          overviewRes.json(),
          tabRes.json(),
        ]);
        if (!overviewRes.ok) {
          throw new Error(
            overviewJson.error || t('Nepodařilo se načíst přehled.', 'Failed to load overview.'),
          );
        }
        if (!tabRes.ok) {
          throw new Error(
            tabJson.error || t('Nepodařilo se načíst data záložky.', 'Failed to load tab data.'),
          );
        }
        setData((prev) => ({
          ...mergeOverview(prev, overviewJson as OverviewPayload),
          ...(tabJson as Partial<DashboardPayload>),
        }));
      } catch (err) {
        if (getAuthState().authenticated) {
          setError(
            err instanceof Error
              ? err.message
              : t('Chyba při komunikaci se serverem.', 'Server communication error.'),
          );
        }
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t],
  );

  // Initial load after login
  useEffect(() => {
    if (!auth.authenticated) return;
    void loadActiveView(activeTab);
    // Only trigger when authentication status transitions to authenticated
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.authenticated]);

  // Lazy load ONLY the newly selected tab whenever user switches tabs
  const handleSelectTab = (nextTab: TabId) => {
    setActiveTab(nextTab);
    setMobileMenuOpen(false);
    if (!auth.authenticated) return;
    setError(null);
    void loadTabData(nextTab).catch((err) => {
      if (getAuthState().authenticated) {
        setError(
          err instanceof Error
            ? err.message
            : t('Nepodařilo se načíst záložku.', 'Failed to load tab.'),
        );
      }
    });
  };

  const applyMutationOverviewAndReloadTab = useCallback(
    async (maybeOverview: OverviewPayload | undefined, tabToReload: TabId) => {
      if (maybeOverview) {
        setData((prev) => mergeOverview(prev, maybeOverview));
      } else {
        await loadOverview();
      }
      await loadTabData(tabToReload);
    },
    [loadOverview, loadTabData],
  );

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 7000);
  };

  const handleGlobalSync = async (opts?: {
    sourceId?: string;
    providerId?: string;
    customTopic?: string;
  }) => {
    if (opts?.sourceId) setSyncingSourceId(opts.sourceId);
    else setSyncing(true);
    setError(null);
    try {
      const res = await authFetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts || {}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('Synchronizace selhala.', 'Synchronization failed.'));
      await applyMutationOverviewAndReloadTab(json.dashboard as OverviewPayload | undefined, activeTab);
      if (json.result?.message) showNotice(json.result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Synchronizace selhala.', 'Synchronization failed.'));
    } finally {
      setSyncing(false);
      setSyncingSourceId(null);
    }
  };

  const handleGeneratePdf = async () => {
    setGeneratingPdf(true);
    setError(null);
    try {
      const res = await authFetch('/api/reports/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('Generování PDF selhalo.', 'PDF generation failed.'));
      setActiveTab('reports');
      await applyMutationOverviewAndReloadTab(json.dashboard as OverviewPayload | undefined, 'reports');
      showNotice(
        t(
          `Vygenerován týdenní PDF report ${json.report?.fileName || ''}.`,
          `Weekly PDF summary generated: ${json.report?.fileName || ''}.`,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Generování PDF selhalo.', 'PDF generation failed.'));
    } finally {
      setGeneratingPdf(false);
    }
  };

  const handleResearchProvider = async (payload: {
    name?: string;
    country?: string;
    websiteUrl: string;
  }) => {
    setSyncing(true);
    try {
      const res = await authFetch('/api/providers/research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('Rešerše selhala.', 'Operator research failed.'));
      await applyMutationOverviewAndReloadTab(json.dashboard as OverviewPayload | undefined, activeTab);
      showNotice(json.message || t('Operátor byl přidán.', 'Operator added.'));
    } finally {
      setSyncing(false);
    }
  };

  const handleUpdatePrice = async (
    providerId: string,
    serviceType: ServicePrice['serviceType'],
    priceEur: number,
    sourceUrl: string,
  ) => {
    const res = await authFetch('/api/prices/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId, serviceType, priceEur, sourceUrl }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || t('Úprava ceny selhala.', 'Price update failed.'));
    await applyMutationOverviewAndReloadTab(json.dashboard as OverviewPayload | undefined, activeTab);
    showNotice(
      t(
        'Cena byla upravena a změna zapsána do historie.',
        'Price updated and logged to change history.',
      ),
    );
  };

  const postAndRefresh = async (endpoint: string, payload: Record<string, unknown>, successMsg: string) => {
    const res = await authFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || t('Operace selhala.', 'Operation failed.'));
    await applyMutationOverviewAndReloadTab(json.dashboard as OverviewPayload | undefined, activeTab);
    showNotice(successMsg);
  };

  const handleRunSearchDiscovery = async (queryId?: string) => {
    if (queryId) setRunningQueryId(queryId);
    else setRunningAllDiscovery(true);
    setError(null);
    try {
      const res = await authFetch('/api/search-queries/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(queryId ? { queryId } : {}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('AI vyhledávání selhalo.', 'AI search discovery failed.'));
      await applyMutationOverviewAndReloadTab(json.dashboard as OverviewPayload | undefined, activeTab);
      if (json.result?.message) showNotice(json.result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('AI vyhledávání selhalo.', 'AI search discovery failed.'));
    } finally {
      setRunningQueryId(null);
      setRunningAllDiscovery(false);
    }
  };

  const handleToggleSearchQuery = async (
    id: string,
    patch: { active?: boolean; autoAddProviders?: boolean },
  ) => {
    setError(null);
    try {
      const res = await authFetch(`/api/search-queries/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('Úprava fráze selhala.', 'Query update failed.'));
      await applyMutationOverviewAndReloadTab(json.dashboard as OverviewPayload | undefined, activeTab);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Úprava fráze selhala.', 'Query update failed.'));
    }
  };

  const handleDiscoverLinkedIn = async (providerId?: string) => {
    setDiscoveringLinkedIn(true);
    setError(null);
    try {
      const res = await authFetch('/api/contacts/discover-linkedin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(providerId ? { providerId } : {}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('Dohledání na LinkedInu selhalo.', 'LinkedIn discovery failed.'));
      await applyMutationOverviewAndReloadTab(json.dashboard as OverviewPayload | undefined, activeTab);
      if (json.result?.message) showNotice(json.result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Dohledání na LinkedInu selhalo.', 'LinkedIn discovery failed.'));
    } finally {
      setDiscoveringLinkedIn(false);
    }
  };

  const handleVerifyClients = async (providerId?: string) => {
    setVerifyingClients(true);
    setError(null);
    try {
      const res = await authFetch('/api/clients/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(providerId ? { providerId } : {}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('AI ověření klientů selhalo.', 'AI client verification failed.'));
      await applyMutationOverviewAndReloadTab(json.dashboard as OverviewPayload | undefined, activeTab);
      if (json.result?.message) showNotice(json.result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('AI ověření klientů selhalo.', 'AI client verification failed.'));
    } finally {
      setVerifyingClients(false);
    }
  };

  const handleDiscoverClients = async (providerId?: string) => {
    setDiscoveringClients(true);
    setError(null);
    try {
      const res = await authFetch('/api/clients/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(providerId ? { providerId } : {}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('Dohledání referencí klientů selhalo.', 'Client discovery failed.'));
      await applyMutationOverviewAndReloadTab(json.dashboard as OverviewPayload | undefined, activeTab);
      if (json.result?.message) showNotice(json.result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Dohledání referencí klientů selhalo.', 'Client discovery failed.'));
    } finally {
      setDiscoveringClients(false);
    }
  };

  const handleUpdateClientStatus = async (id: string, status: ClientRelationshipStatus) => {
    setError(null);
    try {
      const res = await authFetch(`/api/clients/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status,
          untilDate: status === 'historical' ? new Date().toISOString().slice(0, 7) : null,
          verificationNote:
            status === 'historical'
              ? t('Označeno jako ukončené / vlastní sklad.', 'Marked as ended / own in-house warehouse.')
              : t('Ručně potvrzeno jako aktivní spolupráce.', 'Manually confirmed as active partnership.'),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('Aktualizace stavu klienta selhala.', 'Client status update failed.'));
      await applyMutationOverviewAndReloadTab(json.dashboard as OverviewPayload | undefined, activeTab);
      showNotice(
        t(
          'Stav klienta byl aktualizován a zaznamenán do historie změn.',
          'Client status updated and recorded in change history.',
        ),
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Aktualizace stavu klienta selhala.', 'Client status update failed.'),
      );
    }
  };

  const handleDeleteClient = async (id: string) => {
    setError(null);
    try {
      const res = await authFetch(`/api/clients/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('Odebrání klienta selhalo.', 'Failed to remove client.'));
      await applyMutationOverviewAndReloadTab(json.dashboard as OverviewPayload | undefined, activeTab);
      showNotice(
        t(
          'Klient byl odebrán a změna zaznamenána do historie.',
          'Client removed and logged to change history.',
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Odebrání klienta selhalo.', 'Failed to remove client.'));
    }
  };

  const handleResearchShipping = async (payload: {
    destinationCountry: string;
    carrier?: string;
    providerId?: string;
  }) => {
    setResearchingShipping(true);
    setError(null);
    try {
      const res = await authFetch('/api/shipping/research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('AI dohledání tarifů dopravy selhalo.', 'AI shipping research failed.'));
      await applyMutationOverviewAndReloadTab(json.dashboard as OverviewPayload | undefined, activeTab);
      if (json.result?.message) showNotice(json.result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('AI dohledání tarifů dopravy selhalo.', 'AI shipping research failed.'));
    } finally {
      setResearchingShipping(false);
    }
  };

  // Silently check persistent HttpOnly session before showing login screen
  if (auth.restoring) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4">
        <div className="flex items-center gap-2.5 text-sm text-slate-600">
          <RefreshCw className="w-4 h-4 animate-spin text-[#1D4ED8]" />
          <span>{t('Ověřuji relaci...', 'Restoring session...')}</span>
        </div>
      </div>
    );
  }

  // Gate entire application behind login screen until JWT session is active
  if (!auth.authenticated) {
    return <LoginView logoutReason={auth.logoutReason} />;
  }

  const activeNav = NAV_ITEMS.find((item) => item.id === activeTab) || NAV_ITEMS[0];

  const LanguageSwitch = () => (
    <div
      className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md shrink-0"
      role="group"
      aria-label={t('Jazyk aplikace', 'Application language')}
    >
      <button
        type="button"
        onClick={() => setLang('cs')}
        className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
          lang === 'cs' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
        }`}
      >
        CS
      </button>
      <button
        type="button"
        onClick={() => setLang('en')}
        className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
          lang === 'en' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
        }`}
      >
        EN
      </button>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-[#0F172A]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="px-6 h-16 flex items-center border-b border-slate-200">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            FulfillRadar EU
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label={t('Hlavní navigace', 'Main navigation')}>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{t(item.labelCs, item.labelEn)}</span>
              </button>
            );
          })}
        </nav>

        <div className="px-5 py-4 border-t border-slate-200 text-xs text-slate-500 space-y-2">
          <div className="space-y-0.5">
            <div>{t('Poslední sync', 'Last sync')}</div>
            <div className="font-mono tabular-nums text-slate-800">
              {formatDateTimeCz(data?.lastSyncAt, lang)}
            </div>
            <div className="pt-0.5 text-[11px] text-slate-400">
              {data?.storageEngine === 'mariadb'
                ? 'MariaDB (.env)'
                : t('Lokální úložiště · MariaDB ready', 'Local store · MariaDB ready')}
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
            <span className="font-mono text-xs text-slate-700 truncate" title={auth.user?.username}>
              {auth.user?.username}
            </span>
            <button
              type="button"
              onClick={() => void logoutUser('manual')}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t('Odhlásit', 'Sign out')}</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-white h-full border-r border-slate-200 flex flex-col">
            <div className="px-5 h-16 flex items-center justify-between border-b border-slate-200">
              <span className="text-lg font-bold tracking-tight text-slate-900">
                FulfillRadar EU
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-slate-500 hover:text-slate-900"
                aria-label={t('Zavřít menu', 'Close menu')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectTab(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md whitespace-nowrap ${
                      active
                        ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{t(item.labelCs, item.labelEn)}</span>
                  </button>
                );
              })}
            </nav>
            <div className="px-4 py-3 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-500">{t('Jazyk', 'Language')}</span>
                <LanguageSwitch />
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-slate-700 truncate">
                  {auth.user?.username}
                </span>
                <button
                  type="button"
                  onClick={() => void logoutUser('manual')}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{t('Odhlásit', 'Sign out')}</span>
                </button>
              </div>
            </div>
          </div>
          <div className="flex-1 bg-slate-950/35" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar: Breadcrumb on left, Language Switch + 2 concise actions on right */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900"
              aria-label={t('Otevřít navigaci', 'Open navigation')}
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
                FulfillRadar EU
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-slate-900 truncate">
                {t(activeNav.breadcrumbCs, activeNav.breadcrumbEn)}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <LanguageSwitch />
            <button
              type="button"
              onClick={handleGeneratePdf}
              disabled={generatingPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>
                {generatingPdf
                  ? t('Generuji PDF...', 'Generating PDF...')
                  : t('Týdenní PDF', 'Weekly PDF')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleGlobalSync()}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>
                {syncing
                  ? t('Synchronizuji...', 'Syncing...')
                  : t('Synchronizovat nyní', 'Sync now')}
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-5">
          {notice && (
            <div className="px-4 py-3 bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#1E3A8A] rounded-md flex items-center justify-between gap-3">
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-[#1D4ED8] hover:underline whitespace-nowrap cursor-pointer"
              >
                {t('Zavřít', 'Dismiss')}
              </button>
            </div>
          )}

          {error && (
            <div className="px-4 py-3 bg-red-50 border border-red-200 text-xs text-red-800 rounded-md flex items-center justify-between gap-3">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadActiveView(activeTab)}
                className="font-medium underline whitespace-nowrap cursor-pointer"
              >
                {t('Zkusit znovu', 'Retry')}
              </button>
            </div>
          )}

          {(loading || (tabLoading && !data)) && (
            <div className="space-y-4 animate-pulse">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-24 bg-white border border-slate-200 rounded-lg" />
                ))}
              </div>
              <div className="h-96 bg-white border border-slate-200 rounded-lg" />
            </div>
          )}

          {data && tabLoading && (
            <div className="h-0.5 w-full bg-slate-200 rounded-full overflow-hidden">
              <div className="h-full w-1/3 bg-[#1D4ED8] animate-pulse" />
            </div>
          )}

          {data && activeTab === 'comparison' && (
            <ComparisonView
              data={data}
              onSelectProvider={setSelectedProviderId}
              onOpenArchive={setSelectedArchiveId}
              onResearchProvider={handleResearchProvider}
              busy={syncing}
            />
          )}

          {data && activeTab === 'shipping' && (
            <ShippingComparisonView
              data={data}
              onSelectProvider={setSelectedProviderId}
              onOpenArchive={setSelectedArchiveId}
              onAddShippingRate={(p) =>
                postAndRefresh(
                  '/api/shipping',
                  p,
                  t(
                    'Tarif dopravy byl uložen a zaznamenán do historie změn.',
                    'Shipping tariff saved and recorded in change history.',
                  ),
                )
              }
              onResearchShipping={handleResearchShipping}
              researchingShipping={researchingShipping}
            />
          )}

          {data && activeTab === 'fees_reviews' && (
            <FeesReviewsView
              data={data}
              onSelectProvider={setSelectedProviderId}
              onOpenArchive={setSelectedArchiveId}
            />
          )}

          {data && activeTab === 'news' && (
            <NewsView
              data={data}
              onOpenArchive={setSelectedArchiveId}
              onSelectProvider={setSelectedProviderId}
              onRunAgentTopic={(topic) => handleGlobalSync({ customTopic: topic })}
              syncing={syncing}
            />
          )}

          {data && activeTab === 'finance_clients' && (
            <FinanceClientsView
              data={data}
              onSelectProvider={setSelectedProviderId}
              onOpenArchive={setSelectedArchiveId}
              onAddFinancial={(p) =>
                postAndRefresh(
                  '/api/financials',
                  p,
                  t('Finanční výsledek byl uložen do databáze.', 'Financial result saved to database.'),
                )
              }
              onAddClient={(p) =>
                postAndRefresh(
                  '/api/clients',
                  p,
                  t('Klient a jeho logistická čísla byly uloženy.', 'Client and logistics figures saved.'),
                )
              }
              onVerifyClients={handleVerifyClients}
              onDiscoverClients={handleDiscoverClients}
              onUpdateClientStatus={handleUpdateClientStatus}
              onDeleteClient={handleDeleteClient}
              verifyingClients={verifyingClients}
              discoveringClients={discoveringClients}
            />
          )}

          {data && activeTab === 'contacts' && (
            <ContactsView
              data={data}
              onSelectProvider={setSelectedProviderId}
              onOpenArchive={setSelectedArchiveId}
              onAddContact={(p) =>
                postAndRefresh(
                  '/api/contacts',
                  p,
                  t('Kontaktní osoba byla přidána.', 'Contact person added.'),
                )
              }
              onDiscoverLinkedIn={handleDiscoverLinkedIn}
              discoveringLinkedIn={discoveringLinkedIn}
            />
          )}

          {data && activeTab === 'sources' && (
            <SourcesView
              data={data}
              onOpenArchive={setSelectedArchiveId}
              onSyncSource={(sourceId) => handleGlobalSync({ sourceId })}
              onAddSource={(p) =>
                postAndRefresh(
                  '/api/sources',
                  p,
                  t(
                    'Nový sledovaný zdroj byl přidán a archivován (CZ + EN + originál).',
                    'New monitored source added and archived (CS + EN + original).',
                  ),
                )
              }
              onRunSearchDiscovery={handleRunSearchDiscovery}
              onAddSearchQuery={(p) =>
                postAndRefresh(
                  '/api/search-queries',
                  p,
                  t(
                    'Nová AI vyhledávací fráze byla přidána do sledovaných zdrojů.',
                    'New AI discovery search phrase added.',
                  ),
                )
              }
              onToggleSearchQuery={handleToggleSearchQuery}
              syncingSourceId={syncingSourceId}
              runningQueryId={runningQueryId}
              runningAllDiscovery={runningAllDiscovery}
            />
          )}

          {data && activeTab === 'history' && (
            <ChangeHistoryView data={data} onOpenArchive={setSelectedArchiveId} />
          )}

          {data && activeTab === 'reports' && (
            <WeeklyReportsView
              data={data}
              onGenerateReport={handleGeneratePdf}
              generating={generatingPdf}
            />
          )}
        </main>
      </div>

      {/* Operator Detail Slide-Over (Lazy DB fetch on open) */}
      <ProviderDetailDrawer
        providerId={selectedProviderId}
        onClose={() => setSelectedProviderId(null)}
        onOpenArchive={setSelectedArchiveId}
        onSyncProvider={(providerId) => handleGlobalSync({ providerId })}
        onUpdatePrice={handleUpdatePrice}
        onProviderUpdated={() => {
          void loadOverview();
          void loadTabData(activeTab);
        }}
        syncing={syncing}
      />

      {/* Archived Source Content Slide-Over (Original + CS + EN mutations) */}
      <ArchiveDrawer
        archiveId={selectedArchiveId}
        onClose={() => setSelectedArchiveId(null)}
        onArchiveUpdated={() => {
          void loadOverview();
          void loadTabData(activeTab);
        }}
      />
    </div>
  );
}
