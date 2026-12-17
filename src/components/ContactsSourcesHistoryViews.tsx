import { useMemo, useState } from 'react';
import {
  Archive,
  Download,
  ExternalLink,
  FileDown,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type {
  ChangeHistoryEntry,
  DashboardPayload,
  SearchQueryScope,
  SourceType,
} from '../types/fulfillment';
import { useI18n } from '../i18n/I18nContext';
import {
  entityTypeLabel,
  formatBytes,
  formatDateCz,
  formatDateTimeCz,
  isSafeHttpUrl,
  sourceTypeLabel,
} from '../utils/format';
import { downloadAuthenticatedFile } from '../utils/api';
import { SourceProvenance } from './SourceProvenance';

/* ==================== CONTACTS VIEW ==================== */

export function ContactsView({
  data,
  onSelectProvider,
  onOpenArchive,
  onAddContact,
  onDiscoverLinkedIn,
  discoveringLinkedIn,
}: {
  data: DashboardPayload;
  onSelectProvider: (providerId: string) => void;
  onOpenArchive: (archiveId: string) => void;
  onAddContact: (payload: Record<string, unknown>) => Promise<void>;
  onDiscoverLinkedIn: (providerId?: string) => Promise<void>;
  discoveringLinkedIn: boolean;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState('all');
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState({
    providerId: data.providers[0]?.id || '',
    fullName: '',
    position: '',
    department: 'Sales & Acquisition',
    email: '',
    phone: '',
    linkedinUrl: '',
    location: 'Prague, CZ',
    sourceUrl: 'https://www.linkedin.com',
  });

  const providerMap = useMemo(
    () => new Map(data.providers.map((p) => [p.id, p])),
    [data.providers],
  );

  const filtered = useMemo(() => {
    return data.contacts.filter((c) => {
      if (providerFilter !== 'all' && c.providerId !== providerFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const prov = providerMap.get(c.providerId)?.name.toLowerCase() || '';
        return (
          c.fullName.toLowerCase().includes(q) ||
          c.position.toLowerCase().includes(q) ||
          c.department.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q) ||
          prov.includes(q)
        );
      }
      return true;
    });
  }, [data.contacts, providerFilter, search, providerMap]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      await onAddContact(form);
      setShowForm(false);
      setForm((f) => ({
        ...f,
        fullName: '',
        position: '',
        email: '',
        phone: '',
        linkedinUrl: '',
      }));
    } catch (e2) {
      setErr(
        e2 instanceof Error ? e2.message : t('Uložení kontaktu selhalo.', 'Failed to save contact.'),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-lg">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            {t('Kontaktní osoby u fulfillment operátorů', 'Key Contacts at Fulfillment Operators')}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {t(
              'Klíčoví manažeři, vedení a obchodní zástupci včetně pozice, e-mailu, telefonu a zdroje',
              'Executives, operations leaders, and commercial managers with roles, email, phone, and LinkedIn provenance',
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Hledat jméno, pozici, firmu...', 'Search name, role, company...')}
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-md w-56"
            />
          </div>
          <select
            value={providerFilter}
            onChange={(e) => setProviderFilter(e.target.value)}
            className="px-3 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="all">{t('Všichni operátoři', 'All operators')}</option>
            {data.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onDiscoverLinkedIn(providerFilter !== 'all' ? providerFilter : undefined)}
            disabled={discoveringLinkedIn}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${discoveringLinkedIn ? 'animate-spin' : ''}`} />
            <span>
              {discoveringLinkedIn
                ? t('Hledám na LinkedInu...', 'Searching LinkedIn...')
                : t('Dohledat na LinkedInu', 'Discover on LinkedIn')}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{t('Přidat kontakt', 'Add contact')}</span>
          </button>
        </div>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="px-5 py-4 bg-slate-50 border-b border-slate-200 grid grid-cols-2 md:grid-cols-4 gap-3 text-xs"
        >
          <select
            value={form.providerId}
            onChange={(e) => setForm({ ...form, providerId: e.target.value })}
            className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
          >
            {data.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder={t('Jméno a příjmení', 'Full name')}
            value={form.fullName}
            onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            required
          />
          <input
            type="text"
            placeholder={t('Pozice (např. Commercial Director)', 'Role (e.g. Commercial Director)')}
            value={form.position}
            onChange={(e) => setForm({ ...form, position: e.target.value })}
            className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            required
          />
          <input
            type="text"
            placeholder={t('Oddělení', 'Department')}
            value={form.department}
            onChange={(e) => setForm({ ...form, department: e.target.value })}
            className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
          />
          <input
            type="email"
            placeholder={t('E-mail', 'Email')}
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
          />
          <input
            type="text"
            placeholder={t('Telefon', 'Phone')}
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
          />
          <input
            type="url"
            placeholder={t('Zdrojová URL', 'Source URL')}
            value={form.sourceUrl}
            onChange={(e) => setForm({ ...form, sourceUrl: e.target.value })}
            className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
            required
          />
          <button
            type="submit"
            disabled={saving}
            className="px-3 py-1.5 bg-[#1D4ED8] text-white font-medium rounded-md hover:bg-[#1E40AF] cursor-pointer"
          >
            {saving ? t('Ukládám...', 'Saving...') : t('Uložit kontakt', 'Save contact')}
          </button>
          {err && <div className="col-span-full text-[#B91C1C]">{err}</div>}
        </form>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/70">
              <th className="py-3 pl-5 pr-3">{t('Osoba & pozice', 'Person & Role')}</th>
              <th className="py-3 px-3">{t('Společnost', 'Company')}</th>
              <th className="py-3 px-3">{t('Oddělení & lokalita', 'Department & Location')}</th>
              <th className="py-3 px-3">{t('Kontakt (e-mail / telefon)', 'Contact (email / phone)')}</th>
              <th className="py-3 pl-3 pr-5">{t('Zdroj & aktualizace', 'Source & Updated')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((c) => {
              const prov = providerMap.get(c.providerId);
              return (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td className="py-3 pl-5 pr-3 align-top">
                    <div className="font-semibold text-slate-900">{c.fullName}</div>
                    <div className="text-[11px] text-slate-600">{c.position}</div>
                  </td>
                  <td className="py-3 px-3 align-top whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onSelectProvider(c.providerId)}
                      className="font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {prov?.name || c.providerId}
                    </button>
                  </td>
                  <td className="py-3 px-3 align-top text-slate-600">
                    <div>{c.department}</div>
                    <div className="text-[11px] text-slate-500">{c.location}</div>
                  </td>
                  <td className="py-3 px-3 align-top font-mono text-slate-800 whitespace-nowrap">
                    <div>{c.email || '—'}</div>
                    <div className="text-[11px] text-slate-500">
                      {c.phone || '—'}
                      {isSafeHttpUrl(c.linkedinUrl) && (
                        <>
                          {' · '}
                          <a
                            href={c.linkedinUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#1D4ED8] hover:underline font-sans"
                          >
                            LinkedIn
                          </a>
                        </>
                      )}
                    </div>
                  </td>
                  <td className="py-3 pl-3 pr-5 align-top">
                    <SourceProvenance
                      sourceUrl={c.sourceUrl}
                      sourceName={c.sourceName}
                      archiveId={c.archiveId}
                      updatedAt={c.updatedAt}
                      onOpenArchive={onOpenArchive}
                      compact
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ==================== MONITORED SOURCES & AI SEARCH DISCOVERY VIEW ==================== */

export function SourcesView({
  data,
  onOpenArchive,
  onSyncSource,
  onAddSource,
  onRunSearchDiscovery,
  onAddSearchQuery,
  onToggleSearchQuery,
  syncingSourceId,
  runningQueryId,
  runningAllDiscovery,
}: {
  data: DashboardPayload;
  onOpenArchive: (archiveId: string) => void;
  onSyncSource: (sourceId: string) => Promise<void>;
  onAddSource: (payload: Record<string, unknown>) => Promise<void>;
  onRunSearchDiscovery: (queryId?: string) => Promise<void>;
  onAddSearchQuery: (payload: Record<string, unknown>) => Promise<void>;
  onToggleSearchQuery: (
    id: string,
    patch: { active?: boolean; autoAddProviders?: boolean },
  ) => Promise<void>;
  syncingSourceId: string | null;
  runningQueryId: string | null;
  runningAllDiscovery: boolean;
}) {
  const { lang, t } = useI18n();
  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sourceTypeFilter, setSourceTypeFilter] = useState<'all' | SourceType>('all');
  const [sourceSearch, setSourceSearch] = useState('');
  const [form, setForm] = useState({
    name: '',
    url: '',
    providerId: '',
    sourceType: 'zpravodajstvi' as SourceType,
    language: 'EN',
    region: 'Europe / Global',
    checkFrequency: 'daily' as 'daily' | 'weekly',
    notes: '',
  });

  const [showAddQuery, setShowAddQuery] = useState(false);
  const [savingQuery, setSavingQuery] = useState(false);
  const [queryErr, setQueryErr] = useState<string | null>(null);
  const [queryForm, setQueryForm] = useState({
    query: '',
    language: 'EN',
    region: 'Europe',
    scope: 'discover_providers' as SearchQueryScope,
    autoAddProviders: true,
    notes: '',
  });

  const scopeLabels: Record<SearchQueryScope, string> = {
    discover_providers: t('Objevování operátorů', 'Operator discovery'),
    news_fairs: t('Světové veletrhy & zprávy', 'Global trade fairs & news'),
    pricing_fees: t('Ceníky & skryté poplatky', 'Pricing & hidden fees'),
    financials: t('Výroční zprávy & finance', 'Annual reports & financials'),
    social_media: t('Sociální sítě (FB / LI / YT / X)', 'Social media (FB / LI / YT / X)'),
    linkedin_contacts: t('Kontakty z LinkedInu', 'LinkedIn contacts'),
  };

  const sourceFilters: Array<{ id: 'all' | SourceType; label: string }> = [
    { id: 'all', label: t('Všechny zdroje', 'All sources') },
    { id: 'socialni_site', label: t('Sociální sítě', 'Social media') },
    { id: 'konference', label: t('Veletrhy & konference', 'Trade fairs & expos') },
    { id: 'zpravodajstvi', label: t('Světová & EU média', 'Global & EU media') },
    { id: 'cenik', label: t('Ceníky & SLA', 'Pricing & SLA') },
    { id: 'vyrocni_zprava', label: t('Výroční zprávy', 'Annual reports') },
    { id: 'recenze', label: t('Recenze', 'Reviews') },
  ];

  const sourceCounts = useMemo(() => {
    const map: Record<string, number> = { all: data.sources.length };
    for (const s of data.sources) {
      map[s.sourceType] = (map[s.sourceType] || 0) + 1;
    }
    return map;
  }, [data.sources]);

  const archiveMap = useMemo(
    () => new Map(data.archives.map((a) => [a.id, a])),
    [data.archives],
  );

  const filteredSources = useMemo(() => {
    return data.sources.filter((s) => {
      if (sourceTypeFilter !== 'all' && s.sourceType !== sourceTypeFilter) return false;
      if (sourceSearch.trim()) {
        const q = sourceSearch.toLowerCase();
        return (
          s.name.toLowerCase().includes(q) ||
          s.url.toLowerCase().includes(q) ||
          s.providerName.toLowerCase().includes(q) ||
          (s.language || '').toLowerCase().includes(q) ||
          (s.region || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data.sources, sourceTypeFilter, sourceSearch]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      await onAddSource({
        ...form,
        providerId: form.providerId || null,
      });
      setShowAdd(false);
      setForm({
        name: '',
        url: '',
        providerId: '',
        sourceType: 'zpravodajstvi',
        language: 'EN',
        region: 'Europe / Global',
        checkFrequency: 'daily',
        notes: '',
      });
    } catch (e2) {
      setErr(
        e2 instanceof Error ? e2.message : t('Nepodařilo se přidat zdroj.', 'Failed to add source.'),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCreateQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingQuery(true);
    setQueryErr(null);
    try {
      await onAddSearchQuery(queryForm);
      setShowAddQuery(false);
      setQueryForm({
        query: '',
        language: 'EN',
        region: 'Europe',
        scope: 'discover_providers',
        autoAddProviders: true,
        notes: '',
      });
    } catch (e2) {
      setQueryErr(
        e2 instanceof Error
          ? e2.message
          : t('Nepodařilo se přidat vyhledávací frázi.', 'Failed to add search phrase.'),
      );
    } finally {
      setSavingQuery(false);
    }
  };

  const searchQueries = data.searchQueries || [];

  return (
    <div className="space-y-6">
      {/* AI Search-Phrase Discovery & Auto-Onboarding Section */}
      <section className="bg-white border border-slate-200 rounded-lg">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {t(
                'AI vyhledávací fráze (objevování nových firem a světových zdrojů)',
                'AI Search Phrases (Auto-Discovering Operators & Global Sources)',
              )}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t(
                'Agent pravidelně prohledává Google v EN, DE, FR, NL, PL i CS, prověřuje nalezené URL, archivuje obsah ve všech jazykových mutacích (CZ + EN + originál) a automaticky doplňuje nové evropské operátory',
                'Agent queries Google across EN, DE, FR, NL, PL & CS, verifies URLs, archives snapshots in Original + CS + EN editions, and automatically onboards new European 3PL operators',
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAddQuery((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              {showAddQuery ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{t('Přidat frázi', 'Add phrase')}</span>
            </button>
            <button
              type="button"
              onClick={() => onRunSearchDiscovery()}
              disabled={runningAllDiscovery || runningQueryId !== null}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${runningAllDiscovery ? 'animate-spin' : ''}`} />
              <span>
                {runningAllDiscovery
                  ? t('AI prohledává web...', 'Running discovery...')
                  : t('Spustit AI objevování', 'Run AI discovery')}
              </span>
            </button>
          </div>
        </div>

        {showAddQuery && (
          <form
            onSubmit={handleCreateQuery}
            className="px-5 py-4 bg-slate-50 border-b border-slate-200 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs"
          >
            <input
              type="text"
              placeholder={t(
                'Vyhledávací fráze (např. "3PL e-commerce fulfillment Spain Italy pricing")',
                'Search phrase (e.g. "3PL e-commerce fulfillment Spain Italy pricing")',
              )}
              value={queryForm.query}
              onChange={(e) => setQueryForm({ ...queryForm, query: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md md:col-span-2"
              required
            />
            <select
              value={queryForm.language}
              onChange={(e) => setQueryForm({ ...queryForm, language: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            >
              <option value="EN">EN ({t('Mezinárodní', 'International')})</option>
              <option value="DE">DE (DACH)</option>
              <option value="FR">FR ({t('Francie / Benelux', 'France / Benelux')})</option>
              <option value="NL">NL (Benelux)</option>
              <option value="PL">PL ({t('Polsko / CEE', 'Poland / CEE')})</option>
              <option value="CS">CS (CZ / SK)</option>
              <option value="Global">Global ({t('vícejazyčně', 'multilingual')})</option>
            </select>
            <select
              value={queryForm.scope}
              onChange={(e) =>
                setQueryForm({ ...queryForm, scope: e.target.value as SearchQueryScope })
              }
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            >
              <option value="discover_providers">{scopeLabels.discover_providers}</option>
              <option value="linkedin_contacts">{scopeLabels.linkedin_contacts}</option>
              <option value="social_media">{scopeLabels.social_media}</option>
              <option value="news_fairs">{scopeLabels.news_fairs}</option>
              <option value="pricing_fees">{scopeLabels.pricing_fees}</option>
              <option value="financials">{scopeLabels.financials}</option>
            </select>
            <input
              type="text"
              placeholder={t('Region (např. Španělsko & Itálie, Celý svět)', 'Region (e.g. Spain & Italy, Global)')}
              value={queryForm.region}
              onChange={(e) => setQueryForm({ ...queryForm, region: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            />
            <input
              type="text"
              placeholder={t('Poznámka k extrakci a ověření zdrojů', 'Notes for extraction & verification')}
              value={queryForm.notes}
              onChange={(e) => setQueryForm({ ...queryForm, notes: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md md:col-span-2"
            />
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={queryForm.autoAddProviders}
                  onChange={(e) =>
                    setQueryForm({ ...queryForm, autoAddProviders: e.target.checked })
                  }
                  className="rounded border-slate-300"
                />
                <span>{t('Auto-doplnit firmy', 'Auto-add operators')}</span>
              </label>
              <button
                type="submit"
                disabled={savingQuery}
                className="px-3 py-1.5 bg-[#1D4ED8] text-white font-medium rounded-md hover:bg-[#1E40AF] whitespace-nowrap cursor-pointer"
              >
                {savingQuery ? t('Ukládám...', 'Saving...') : t('Uložit frázi', 'Save phrase')}
              </button>
            </div>
            {queryErr && <div className="col-span-full text-[#B91C1C]">{queryErr}</div>}
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/70">
                <th className="py-3 pl-5 pr-3">{t('Vyhledávací fráze & účel', 'Search Phrase & Purpose')}</th>
                <th className="py-3 px-3 whitespace-nowrap">{t('Jazyk · Region', 'Language · Region')}</th>
                <th className="py-3 px-3 whitespace-nowrap">{t('Zaměření', 'Scope')}</th>
                <th className="py-3 px-3 whitespace-nowrap">{t('Auto-doplňování firem', 'Auto-Onboard')}</th>
                <th className="py-3 px-3 whitespace-nowrap">{t('Naposledy spuštěno', 'Last Run')}</th>
                <th className="py-3 px-3 whitespace-nowrap">{t('Nalezeno & ověřeno', 'Discovered')}</th>
                <th className="py-3 pl-3 pr-5 text-right whitespace-nowrap">{t('Akce', 'Action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {searchQueries.map((sq) => {
                const isRunning = runningQueryId === sq.id;
                return (
                  <tr key={sq.id} className="hover:bg-slate-50">
                    <td className="py-3 pl-5 pr-3 align-top max-w-md">
                      <div className="font-mono text-[12px] font-medium text-slate-900">
                        {sq.query}
                      </div>
                      {sq.notes && (
                        <div className="text-[11px] text-slate-500 mt-0.5">{sq.notes}</div>
                      )}
                    </td>
                    <td className="py-3 px-3 align-top whitespace-nowrap">
                      <span className="font-mono font-semibold text-slate-800">{sq.language}</span>
                      <span className="text-slate-300 mx-1.5" aria-hidden="true">·</span>
                      <span className="text-slate-600">{sq.region}</span>
                    </td>
                    <td className="py-3 px-3 align-top whitespace-nowrap text-slate-700">
                      {scopeLabels[sq.scope] || sq.scope}
                    </td>
                    <td className="py-3 px-3 align-top whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          onToggleSearchQuery(sq.id, {
                            autoAddProviders: !sq.autoAddProviders,
                          })
                        }
                        className={`font-medium hover:underline cursor-pointer ${
                          sq.autoAddProviders ? 'text-[#15803D]' : 'text-slate-500'
                        }`}
                      >
                        {sq.autoAddProviders
                          ? t('Zapnuto (auto-přidat)', 'Enabled (auto-add)')
                          : t('Pouze monitoring', 'Monitor only')}
                      </button>
                    </td>
                    <td className="py-3 px-3 align-top font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatDateTimeCz(sq.lastRunAt, lang)}
                    </td>
                    <td className="py-3 px-3 align-top font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      <span>
                        {sq.providersDiscovered} {t('firem', 'ops')}
                      </span>
                      <span className="text-slate-300 mx-1.5" aria-hidden="true">·</span>
                      <span>
                        {sq.contactsDiscovered ?? 0} {t('kontaktů', 'contacts')}
                      </span>
                      <span className="text-slate-300 mx-1.5" aria-hidden="true">·</span>
                      <span>
                        {sq.sourcesDiscovered} {t('zdrojů', 'sources')}
                      </span>
                      <span className="text-slate-300 mx-1.5" aria-hidden="true">·</span>
                      <span>
                        {sq.newsDiscovered} {t('zpráv', 'news')}
                      </span>
                    </td>
                    <td className="py-3 pl-3 pr-5 align-top text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={isRunning || runningAllDiscovery}
                        onClick={() => onRunSearchDiscovery(sq.id)}
                        className="inline-flex items-center gap-1 text-[#1D4ED8] hover:underline font-medium disabled:opacity-50 cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isRunning ? 'animate-spin' : ''}`} />
                        <span>{isRunning ? t('Hledám...', 'Running...') : t('Spustit', 'Run')}</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Monitored Global Trade Fairs, Media & Registries */}
      <section className="bg-white border border-slate-200 rounded-lg">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {t(
                `Sledované světové veletrhy, mezinárodní média a webové zdroje (${data.sources.length})`,
                `Monitored Global Trade Fairs, Media & Web Sources (${data.sources.length})`,
              )}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t(
                'Každý stažený zdroj se ukládá v originále, češtině i angličtině · Další automatický běh:',
                'Every fetched source is archived in Original, Czech & English editions · Next scheduled sync:',
              )}{' '}
              <span className="font-mono tabular-nums">{formatDateTimeCz(data.nextSyncAt, lang)}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showAdd ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{t('Přidat zdroj', 'Add source')}</span>
          </button>
        </div>

        {/* Filter & search bar */}
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/40 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {sourceFilters.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setSourceTypeFilter(f.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceTypeFilter === f.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f.label}{' '}
                <span className="font-mono tabular-nums text-slate-400 ml-0.5">
                  {sourceCounts[f.id] || 0}
                </span>
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={sourceSearch}
              onChange={(e) => setSourceSearch(e.target.value)}
              placeholder={t(
                'Hledat veletrh, médium, jazyk, zemi...',
                'Search fair, media, language, region...',
              )}
              className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md w-64 focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>
        </div>

        {showAdd && (
          <form
            onSubmit={handleCreate}
            className="px-5 py-4 bg-slate-50 border-b border-slate-200 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs"
          >
            <input
              type="text"
              placeholder={t('Název zdroje (např. LogiMAT, Supply Chain Dive)', 'Source name (e.g. LogiMAT, Supply Chain Dive)')}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
              required
            />
            <input
              type="url"
              placeholder="https://..."
              value={form.url}
              onChange={(e) => setForm({ ...form, url: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
              required
            />
            <select
              value={form.providerId}
              onChange={(e) => setForm({ ...form, providerId: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            >
              <option value="">{t('Celý trh / Globální zdroj', 'Market-wide / Global source')}</option>
              {data.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={form.sourceType}
              onChange={(e) => setForm({ ...form, sourceType: e.target.value as SourceType })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            >
              <option value="socialni_site">{sourceTypeLabel('socialni_site', lang)}</option>
              <option value="konference">{sourceTypeLabel('konference', lang)}</option>
              <option value="zpravodajstvi">{sourceTypeLabel('zpravodajstvi', lang)}</option>
              <option value="cenik">{sourceTypeLabel('cenik', lang)}</option>
              <option value="vyrocni_zprava">{sourceTypeLabel('vyrocni_zprava', lang)}</option>
              <option value="recenze">{sourceTypeLabel('recenze', lang)}</option>
              <option value="kontakty">{sourceTypeLabel('kontakty', lang)}</option>
            </select>
            <input
              type="text"
              placeholder={t('Jazyk (např. EN, DE / EN, FR)', 'Language (e.g. EN, DE / EN, FR)')}
              value={form.language}
              onChange={(e) => setForm({ ...form, language: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            />
            <input
              type="text"
              placeholder={t('Region (např. Německo / Evropa, USA / Global)', 'Region (e.g. Germany / Europe, Global)')}
              value={form.region}
              onChange={(e) => setForm({ ...form, region: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            />
            <input
              type="text"
              placeholder={t('Poznámka k extrakci dat', 'Extraction notes')}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            />
            <button
              type="submit"
              disabled={saving}
              className="px-3 py-1.5 bg-[#1D4ED8] text-white font-medium rounded-md hover:bg-[#1E40AF] cursor-pointer"
            >
              {saving
                ? t('Stahuji a překládám...', 'Fetching & archiving...')
                : t('Přidat a ihned stáhnout', 'Add & fetch now')}
            </button>
            {err && <div className="col-span-full text-[#B91C1C]">{err}</div>}
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/70">
                <th className="py-3 pl-5 pr-3">{t('Zdroj & URL', 'Source & URL')}</th>
                <th className="py-3 px-3 whitespace-nowrap">{t('Operátor / Typ', 'Operator / Type')}</th>
                <th className="py-3 px-3 whitespace-nowrap">{t('Jazyk · Region', 'Language · Region')}</th>
                <th className="py-3 px-3 whitespace-nowrap">{t('Naposledy prověřeno', 'Last Checked')}</th>
                <th className="py-3 px-3 whitespace-nowrap">{t('Stav / HTTP', 'Status / HTTP')}</th>
                <th className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                  {t('Archiv & akce', 'Archive & Actions')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredSources.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    {t('Žádné zdroje neodpovídají zvolenému filtru.', 'No sources match the active filter.')}
                  </td>
                </tr>
              )}
              {filteredSources.map((src) => {
                const isSyncing = syncingSourceId === src.id;
                const snap = src.lastArchiveId ? archiveMap.get(src.lastArchiveId) : undefined;
                const storedLangs = [
                  snap?.variants?.cs ? 'CS' : null,
                  snap?.variants?.en ? 'EN' : null,
                  snap?.variants?.original?.language || null,
                ]
                  .filter(Boolean)
                  .filter((v, i, arr) => arr.indexOf(v) === i);

                const statusColor =
                  src.lastStatus === 'ok'
                    ? 'text-[#15803D]'
                    : src.lastStatus === 'warning'
                      ? 'text-[#B45309]'
                      : src.lastStatus === 'error'
                        ? 'text-[#B91C1C]'
                        : 'text-slate-500';
                const statusText =
                  src.lastStatus === 'ok'
                    ? t('Ověřeno', 'Verified')
                    : src.lastStatus === 'warning'
                      ? t('Záloha z indexu', 'Index fallback')
                      : src.lastStatus === 'error'
                        ? t('Chyba stažení', 'Fetch error')
                        : t('Čeká na běh', 'Pending');

                return (
                  <tr key={src.id} className="hover:bg-slate-50">
                    <td className="py-3 pl-5 pr-3 align-top max-w-md">
                      <div className="font-semibold text-slate-900">{src.name}</div>
                      {isSafeHttpUrl(src.url) && (
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 hover:text-[#1D4ED8] truncate max-w-sm mt-0.5"
                        >
                          <span className="truncate">{src.url}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      )}
                    </td>
                    <td className="py-3 px-3 align-top whitespace-nowrap">
                      <div className="font-medium text-slate-800">{src.providerName}</div>
                      <div className="text-[11px] text-slate-500">
                        {sourceTypeLabel(src.sourceType, lang)} ·{' '}
                        {src.checkFrequency === 'daily'
                          ? t('Denně', 'Daily')
                          : t('Týdně', 'Weekly')}
                      </div>
                    </td>
                    <td className="py-3 px-3 align-top whitespace-nowrap">
                      <div className="font-mono text-slate-800">{src.language || 'EN / EU'}</div>
                      <div className="text-[11px] text-slate-500">{src.region || 'Europe'}</div>
                    </td>
                    <td className="py-3 px-3 align-top font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatDateTimeCz(src.lastCheckedAt, lang)}
                    </td>
                    <td className="py-3 px-3 align-top whitespace-nowrap">
                      <div>
                        <span className={`font-medium ${statusColor}`}>{statusText}</span>
                        {src.lastHttpCode ? (
                          <span className="text-slate-400 font-mono tabular-nums ml-1.5">
                            HTTP {src.lastHttpCode}
                          </span>
                        ) : null}
                      </div>
                      {storedLangs.length > 0 && (
                        <div className="text-[10px] font-mono text-[#0F766E] mt-0.5">
                          {t('Mutace', 'Editions')}: {storedLangs.join(' / ')}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pl-3 pr-5 align-top text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        {src.lastArchiveId && (
                          <button
                            type="button"
                            onClick={() => onOpenArchive(src.lastArchiveId!)}
                            className="inline-flex items-center gap-1 text-[#1D4ED8] hover:underline font-medium cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" />
                            <span>{t('Kopie', 'Snapshot')}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isSyncing}
                          onClick={() => onSyncSource(src.id)}
                          className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-950 font-medium disabled:opacity-50 cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                          <span>{t('Prověřit', 'Check')}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* MariaDB .env configuration export */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-slate-900">
            {t('Napojení na MariaDB přes konfigurační soubor .env', 'MariaDB Connection via .env Configuration')}
          </h3>
          <p className="text-xs text-slate-600 max-w-2xl">
            {t('Aktivní úložiště:', 'Active engine:')}{' '}
            <span className="font-mono font-medium text-slate-900">
              {data.storageEngine === 'mariadb'
                ? t('MariaDB (připojeno přes .env)', 'MariaDB (connected via .env)')
                : t(
                    'Lokální úložiště (.data/store.json — připraveno pro MariaDB)',
                    'Local store (.data/store.json — MariaDB ready)',
                  )}
            </span>
            .{' '}
            {t(
              'Po vyplnění proměnných DB_HOST, DB_USER, DB_PASSWORD, DB_NAME a PORT v souboru .env server automaticky vytvoří tabulky a přepne ukládání do MariaDB.',
              'Once DB_HOST, DB_USER, DB_PASSWORD, DB_NAME, and PORT are configured in .env, the server creates all tables and switches persistence to MariaDB automatically.',
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            downloadAuthenticatedFile('/api/schema.sql', 'fulfillradar_mariadb_schema.sql').catch(
              () => {},
            );
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{t('Stáhnout MariaDB schema.sql', 'Download MariaDB schema.sql')}</span>
        </button>
      </section>
    </div>
  );
}

/* ==================== CHANGE HISTORY VIEW ==================== */

export function ChangeHistoryView({
  data,
  onOpenArchive,
}: {
  data: DashboardPayload;
  onOpenArchive: (archiveId: string) => void;
}) {
  const { lang, t } = useI18n();
  const [query, setQuery] = useState('');
  const [entityFilter, setEntityFilter] = useState<'all' | ChangeHistoryEntry['entityType']>('all');
  const [providerFilter, setProviderFilter] = useState('all');

  const filtered = useMemo(() => {
    return data.changeHistory.filter((ch) => {
      if (entityFilter !== 'all' && ch.entityType !== entityFilter) return false;
      if (providerFilter !== 'all' && ch.providerId !== providerFilter) return false;
      if (query.trim()) {
        const q = query.toLowerCase();
        return (
          ch.summary.toLowerCase().includes(q) ||
          ch.providerName.toLowerCase().includes(q) ||
          ch.fieldName.toLowerCase().includes(q) ||
          ch.oldValue.toLowerCase().includes(q) ||
          ch.newValue.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data.changeHistory, entityFilter, providerFilter, query]);

  return (
    <section className="bg-white border border-slate-200 rounded-lg">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            {t('Historie změn a auditní záznam', 'Change History & Audit Log')}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {t(
              'Fulltextové vyhledávání ve změnách ceníků, dopravy, skrytých poplatků, výročních zpráv, klientů a synchronizací',
              'Full-text search across service price updates, shipping tariffs, hidden fees, annual reports, clients, and source syncs',
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t(
                'Hledat v historii změn (např. Pick, ASN, obrat)...',
                'Search change log (e.g. Pick, ASN, revenue)...',
              )}
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-md w-72 focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <select
            value={entityFilter}
            onChange={(e) =>
              setEntityFilter(e.target.value as 'all' | ChangeHistoryEntry['entityType'])
            }
            className="px-3 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="all">{t('Všechny typy změn', 'All change types')}</option>
            <option value="price">{entityTypeLabel('price', lang)}</option>
            <option value="shipping">{entityTypeLabel('shipping', lang)}</option>
            <option value="hidden_fee">{entityTypeLabel('hidden_fee', lang)}</option>
            <option value="news">{entityTypeLabel('news', lang)}</option>
            <option value="financial">{entityTypeLabel('financial', lang)}</option>
            <option value="client">{entityTypeLabel('client', lang)}</option>
            <option value="contact">{entityTypeLabel('contact', lang)}</option>
            <option value="source">{entityTypeLabel('source', lang)}</option>
            <option value="report">{entityTypeLabel('report', lang)}</option>
          </select>

          <select
            value={providerFilter}
            onChange={(e) => setProviderFilter(e.target.value)}
            className="px-3 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="all">{t('Všichni operátoři', 'All operators')}</option>
            {data.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/70">
              <th className="py-3 pl-5 pr-3 whitespace-nowrap">{t('Datum a čas', 'Timestamp')}</th>
              <th className="py-3 px-3 whitespace-nowrap">{t('Operátor · Typ', 'Operator · Type')}</th>
              <th className="py-3 px-3">{t('Popis změny', 'Change Summary')}</th>
              <th className="py-3 px-3">{t('Původní → Nová hodnota', 'Old → New Value')}</th>
              <th className="py-3 pl-3 pr-5">{t('Zdroj & archiv', 'Source & Archive')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.length === 0 && (
              <tr>
                <td colSpan={5} className="py-10 text-center text-slate-500">
                  {t(
                    'Nebyly nalezeny žádné záznamy odpovídající zadanému dotazu.',
                    'No history entries match your search query.',
                  )}
                </td>
              </tr>
            )}
            {filtered.map((ch) => (
              <tr key={ch.id} className="hover:bg-slate-50">
                <td className="py-3 pl-5 pr-3 align-top font-mono tabular-nums text-slate-600 whitespace-nowrap">
                  {formatDateTimeCz(ch.changedAt, lang)}
                </td>
                <td className="py-3 px-3 align-top whitespace-nowrap">
                  <div className="font-semibold text-slate-900">{ch.providerName}</div>
                  <div className="text-[11px] text-slate-500">
                    {entityTypeLabel(ch.entityType, lang)}
                  </div>
                </td>
                <td className="py-3 px-3 align-top text-slate-800 max-w-md">{ch.summary}</td>
                <td className="py-3 px-3 align-top font-mono text-[11px] max-w-xs">
                  <span className="text-slate-400 line-through mr-1.5">{ch.oldValue}</span>
                  <span className="text-slate-900 font-medium">→ {ch.newValue}</span>
                </td>
                <td className="py-3 pl-3 pr-5 align-top">
                  <SourceProvenance
                    sourceUrl={ch.sourceUrl}
                    archiveId={ch.archiveId}
                    updatedAt={ch.changedAt}
                    onOpenArchive={onOpenArchive}
                    compact
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ==================== WEEKLY PDF REPORTS VIEW ==================== */

export function WeeklyReportsView({
  data,
  onGenerateReport,
  generating,
}: {
  data: DashboardPayload;
  onGenerateReport: () => Promise<void>;
  generating: boolean;
}) {
  const { lang, t } = useI18n();

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            {t('Automatické týdenní PDF shrnutí aktualizací', 'Automated Weekly PDF Updates Summary')}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {t(
              'Obsahuje úvodní srovnávací tabulku a kompletní přehled všech aktualizací za posledních 7 dní (změny cen, dopravy, poplatků, zpráv, klientů, financí i zdrojů) · Další automatické generování:',
              'Opens with the European comparison matrix and focuses on every update from the last 7 days (pricing, shipping, hidden fees, news, clients, financials & source checks) · Next scheduled run:',
            )}{' '}
            <span className="font-mono tabular-nums">
              {formatDateTimeCz(data.nextWeeklyReportAt, lang)}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={onGenerateReport}
          disabled={generating}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FileDown className="w-4 h-4" />
          <span>
            {generating
              ? t('Generuji PDF...', 'Generating PDF...')
              : t(
                  `Vygenerovat týdenní PDF (${lang.toUpperCase()})`,
                  `Generate Weekly PDF (${lang.toUpperCase()})`,
                )}
          </span>
        </button>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
        {data.weeklyReports.length === 0 && (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            {t(
              'Zatím nebyl vygenerován žádný týdenní PDF report. Klikněte na tlačítko výše.',
              'No weekly PDF report has been generated yet. Click the button above.',
            )}
          </div>
        )}
        {data.weeklyReports.map((rep) => (
          <div
            key={rep.id}
            className="px-6 py-5 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4"
          >
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                <span className="font-mono tabular-nums font-semibold text-[#1D4ED8]">
                  {t('Týden', 'Week')} {rep.weekLabel}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {t('Období', 'Period')} {formatDateCz(rep.periodStart, lang)} –{' '}
                  {formatDateCz(rep.periodEnd, lang)}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {rep.generatedBy === 'auto_weekly'
                    ? t('Automatický běh', 'Scheduled run')
                    : t('Ruční generování', 'On-demand')}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{formatBytes(rep.byteSize)}</span>
              </div>

              <h3 className="text-sm font-semibold text-slate-900">{rep.fileName}</h3>

              <ul className="space-y-1 text-xs text-slate-600">
                {rep.summaryHighlights.map((h, i) => (
                  <li key={i}>– {h}</li>
                ))}
              </ul>

              <div className="text-[11px] font-mono tabular-nums text-slate-400">
                {t('Vytvořeno:', 'Created:')} {formatDateTimeCz(rep.createdAt, lang)}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                downloadAuthenticatedFile(
                  `/api/reports/${encodeURIComponent(rep.id)}/download`,
                  rep.fileName,
                ).catch(() => {});
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 self-start cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('Stáhnout PDF', 'Download PDF')}</span>
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}
