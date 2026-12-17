import { useMemo, useState } from 'react';
import { Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import type { ClientRelationshipStatus, DashboardPayload } from '../types/fulfillment';
import { useI18n } from '../i18n/I18nContext';
import { formatDateCz, formatInt } from '../utils/format';
import { SourceProvenance } from './SourceProvenance';

interface FinanceClientsViewProps {
  data: DashboardPayload;
  onSelectProvider: (providerId: string) => void;
  onOpenArchive: (archiveId: string) => void;
  onAddFinancial: (payload: Record<string, unknown>) => Promise<void>;
  onAddClient: (payload: Record<string, unknown>) => Promise<void>;
  onVerifyClients: (providerId?: string) => Promise<void>;
  onDiscoverClients: (providerId?: string) => Promise<void>;
  onUpdateClientStatus: (id: string, status: ClientRelationshipStatus) => Promise<void>;
  onDeleteClient: (id: string) => Promise<void>;
  verifyingClients: boolean;
  discoveringClients: boolean;
}

export function FinanceClientsView({
  data,
  onSelectProvider,
  onOpenArchive,
  onAddFinancial,
  onAddClient,
  onVerifyClients,
  onDiscoverClients,
  onUpdateClientStatus,
  onDeleteClient,
  verifyingClients,
  discoveringClients,
}: FinanceClientsViewProps) {
  const { lang, t } = useI18n();
  const [providerFilter, setProviderFilter] = useState('all');
  const [clientStatusFilter, setClientStatusFilter] = useState<'all' | ClientRelationshipStatus>('all');
  const [clientSearch, setClientSearch] = useState('');
  const [showFinForm, setShowFinForm] = useState(false);
  const [showClientForm, setShowClientForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [finForm, setFinForm] = useState({
    providerId: data.providers[0]?.id || '',
    fiscalYear: '2025',
    revenueEurM: '',
    ebitdaEurM: '',
    netProfitEurM: '',
    yoyGrowthPct: '',
    employees: '',
    annualParcelsM: '',
    reportTitle: '',
    sourceUrl: 'https://or.justice.cz',
  });

  const [clientForm, setClientForm] = useState({
    providerId: data.providers[0]?.id || '',
    clientName: '',
    industry: '',
    country: 'CZ',
    sinceDate: '2024-01',
    servicesText: 'B2C fulfillment, Returns',
    clientRevenueEurM: '',
    annualParcels: '',
    annualUnits: '',
    skuCount: '',
    sourceUrl: 'https://or.justice.cz',
    notes: '',
  });

  const providerMap = useMemo(
    () => new Map(data.providers.map((p) => [p.id, p])),
    [data.providers],
  );

  const filteredFinancials = useMemo(() => {
    return data.financials.filter(
      (f) => providerFilter === 'all' || f.providerId === providerFilter,
    );
  }, [data.financials, providerFilter]);

  const filteredClients = useMemo(() => {
    return data.clients.filter((c) => {
      if (providerFilter !== 'all' && c.providerId !== providerFilter) return false;
      const st = c.status || 'active';
      if (clientStatusFilter !== 'all' && st !== clientStatusFilter) return false;
      if (clientSearch.trim()) {
        const q = clientSearch.toLowerCase();
        const provName = providerMap.get(c.providerId)?.name.toLowerCase() || '';
        return (
          c.clientName.toLowerCase().includes(q) ||
          c.industry.toLowerCase().includes(q) ||
          provName.includes(q) ||
          (c.verificationNote || '').toLowerCase().includes(q) ||
          c.services.some((s) => s.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [data.clients, providerFilter, clientStatusFilter, clientSearch, providerMap]);

  const submitFinancial = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      await onAddFinancial({
        providerId: finForm.providerId,
        fiscalYear: Number(finForm.fiscalYear),
        revenueEurM: Number(finForm.revenueEurM),
        ebitdaEurM: finForm.ebitdaEurM ? Number(finForm.ebitdaEurM) : null,
        netProfitEurM: finForm.netProfitEurM ? Number(finForm.netProfitEurM) : null,
        yoyGrowthPct: finForm.yoyGrowthPct ? Number(finForm.yoyGrowthPct) : null,
        employees: finForm.employees ? Number(finForm.employees) : null,
        annualParcelsM: finForm.annualParcelsM ? Number(finForm.annualParcelsM) : null,
        reportTitle:
          finForm.reportTitle ||
          t(`Výroční zpráva ${finForm.fiscalYear}`, `Annual Report ${finForm.fiscalYear}`),
        sourceUrl: finForm.sourceUrl,
      });
      setShowFinForm(false);
      setFinForm((f) => ({
        ...f,
        revenueEurM: '',
        ebitdaEurM: '',
        netProfitEurM: '',
        reportTitle: '',
      }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Uložení selhalo.', 'Failed to save.'));
    } finally {
      setSaving(false);
    }
  };

  const submitClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      await onAddClient({
        ...clientForm,
        clientRevenueEurM: clientForm.clientRevenueEurM ? Number(clientForm.clientRevenueEurM) : null,
        annualParcels: clientForm.annualParcels ? Number(clientForm.annualParcels) : null,
        annualUnits: clientForm.annualUnits ? Number(clientForm.annualUnits) : null,
        skuCount: clientForm.skuCount ? Number(clientForm.skuCount) : null,
      });
      setShowClientForm(false);
      setClientForm((c) => ({
        ...c,
        clientName: '',
        industry: '',
        clientRevenueEurM: '',
        annualParcels: '',
        annualUnits: '',
        notes: '',
      }));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t('Uložení klienta selhalo.', 'Failed to save client.'),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      {errorMsg && (
        <div className="p-3 border border-red-200 bg-red-50 text-xs text-red-800 rounded-md">
          {errorMsg}
        </div>
      )}

      {/* Financial Results from Annual Reports */}
      <section className="bg-white border border-slate-200 rounded-lg">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {t('Finanční výsledky z výročních zpráv', 'Financial Results from Annual Reports')}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t(
                'Obrat, EBITDA, čistý zisk, zaměstnanci a roční objemy odbavených zásilek z rejstříků (Justice.cz, RegisterUZ, Bundesanzeiger)',
                'Revenue, EBITDA, net profit, headcount, and annual parcel volumes from public registries (Justice.cz, RegisterUZ, Bundesanzeiger)',
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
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
              onClick={() => setShowFinForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              {showFinForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{t('Přidat závěrku', 'Add filing')}</span>
            </button>
          </div>
        </div>

        {showFinForm && (
          <form
            onSubmit={submitFinancial}
            className="px-5 py-4 bg-slate-50 border-b border-slate-200 grid grid-cols-2 md:grid-cols-5 gap-3 text-xs"
          >
            <select
              value={finForm.providerId}
              onChange={(e) => setFinForm({ ...finForm, providerId: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            >
              {data.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              type="number"
              placeholder={t('Fiskální rok (2025)', 'Fiscal year (2025)')}
              value={finForm.fiscalYear}
              onChange={(e) => setFinForm({ ...finForm, fiscalYear: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
              required
            />
            <input
              type="number"
              step="0.01"
              placeholder={t('Obrat (mil. EUR)', 'Revenue (€M)')}
              value={finForm.revenueEurM}
              onChange={(e) => setFinForm({ ...finForm, revenueEurM: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
              required
            />
            <input
              type="number"
              step="0.01"
              placeholder={t('EBITDA (mil. EUR)', 'EBITDA (€M)')}
              value={finForm.ebitdaEurM}
              onChange={(e) => setFinForm({ ...finForm, ebitdaEurM: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
            />
            <input
              type="number"
              step="0.1"
              placeholder={t('Zásilky (mil./rok)', 'Parcels (M/yr)')}
              value={finForm.annualParcelsM}
              onChange={(e) => setFinForm({ ...finForm, annualParcelsM: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
            />
            <input
              type="text"
              placeholder={t('Název dokumentu', 'Document title')}
              value={finForm.reportTitle}
              onChange={(e) => setFinForm({ ...finForm, reportTitle: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md md:col-span-2"
            />
            <input
              type="url"
              placeholder={t('URL na rejstřík / PDF', 'Registry / PDF URL')}
              value={finForm.sourceUrl}
              onChange={(e) => setFinForm({ ...finForm, sourceUrl: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono md:col-span-2"
              required
            />
            <button
              type="submit"
              disabled={saving}
              className="px-3 py-1.5 bg-[#1D4ED8] text-white font-medium rounded-md hover:bg-[#1E40AF] cursor-pointer"
            >
              {saving ? t('Ukládám...', 'Saving...') : t('Uložit výsledek', 'Save filing')}
            </button>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/70">
                <th className="py-3 pl-5 pr-3">{t('Operátor & dokument', 'Operator & Document')}</th>
                <th className="py-3 px-3 text-right">{t('Rok', 'Year')}</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  {t('Obrat (mil. €)', 'Revenue (€M)')}
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">{t('YoY růst', 'YoY Growth')}</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  {t('EBITDA (mil. €)', 'EBITDA (€M)')}
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  {t('Čistý zisk', 'Net Profit')}
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  {t('Balíky / rok', 'Parcels / yr')}
                </th>
                <th className="py-3 pl-3 pr-5">{t('Zdroj & archiv', 'Source & Archive')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredFinancials.map((f) => {
                const prov = providerMap.get(f.providerId);
                return (
                  <tr key={f.id} className="hover:bg-slate-50">
                    <td className="py-3 pl-5 pr-3 align-top">
                      <button
                        type="button"
                        onClick={() => onSelectProvider(f.providerId)}
                        className="font-semibold text-slate-900 hover:text-[#1D4ED8] cursor-pointer"
                      >
                        {prov?.name || f.providerId}
                      </button>
                      <div className="text-[11px] text-slate-500">{f.reportTitle}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 align-top">
                      {f.fiscalYear}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 align-top">
                      {f.revenueEurM.toFixed(2)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums align-top">
                      {f.yoyGrowthPct !== null ? (
                        <span className={f.yoyGrowthPct >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'}>
                          {f.yoyGrowthPct > 0 ? '+' : ''}
                          {f.yoyGrowthPct.toFixed(1)} %
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800 align-top">
                      {f.ebitdaEurM !== null ? f.ebitdaEurM.toFixed(2) : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums align-top">
                      {f.netProfitEurM !== null ? (
                        <span className={f.netProfitEurM >= 0 ? 'text-slate-800' : 'text-[#B91C1C]'}>
                          {f.netProfitEurM.toFixed(2)}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800 align-top whitespace-nowrap">
                      {f.annualParcelsM !== null
                        ? `${f.annualParcelsM.toFixed(1)} ${t('mil.', 'M')}`
                        : '—'}
                    </td>
                    <td className="py-3 pl-3 pr-5 align-top">
                      <SourceProvenance
                        sourceUrl={f.sourceUrl}
                        sourceName={f.sourceName}
                        archiveId={f.archiveId}
                        updatedAt={f.updatedAt}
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

      {/* Client Roster & Logistics Numbers */}
      <section className="bg-white border border-slate-200 rounded-lg">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {t(
                'Ověření klienti operátorů, poskytované služby a logistická čísla',
                'Verified Operator Clients, Services & Logistics Volumes',
              )}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t(
                'Přiřazování výhradně z veřejných případových studií, tiskových zpráv a výročních zpráv · AI kontrola vylučuje e-shopy s vlastními sklady',
                'Mapped exclusively from public case studies, press releases & annual reports · AI audit flags merchants operating their own warehouses',
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={clientStatusFilter}
              onChange={(e) =>
                setClientStatusFilter(e.target.value as 'all' | ClientRelationshipStatus)
              }
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700"
            >
              <option value="all">{t('Všechny stavy', 'All statuses')}</option>
              <option value="active">{t('Aktivní spolupráce', 'Active partnership')}</option>
              <option value="unverified">{t('K ověření', 'Needs verification')}</option>
              <option value="historical">{t('Ukončeno / vlastní sklad', 'Ended / Own warehouse')}</option>
            </select>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={clientSearch}
                onChange={(e) => setClientSearch(e.target.value)}
                placeholder={t('Hledat klienta, obor...', 'Search client, industry...')}
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-md w-44"
              />
            </div>
            <button
              type="button"
              onClick={() => onVerifyClients(providerFilter !== 'all' ? providerFilter : undefined)}
              disabled={verifyingClients || discoveringClients}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${verifyingClients ? 'animate-spin' : ''}`} />
              <span>
                {verifyingClients
                  ? t('Ověřuji klienty...', 'Verifying clients...')
                  : t('AI ověřit aktuálnost', 'AI verify status')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onDiscoverClients(providerFilter !== 'all' ? providerFilter : undefined)}
              disabled={verifyingClients || discoveringClients}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${discoveringClients ? 'animate-spin' : ''}`} />
              <span>
                {discoveringClients
                  ? t('Hledám reference...', 'Discovering...')
                  : t('Dohledat reference', 'Discover clients')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowClientForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              {showClientForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{t('Přidat klienta', 'Add client')}</span>
            </button>
          </div>
        </div>

        {showClientForm && (
          <form
            onSubmit={submitClient}
            className="px-5 py-4 bg-slate-50 border-b border-slate-200 grid grid-cols-2 md:grid-cols-4 gap-3 text-xs"
          >
            <select
              value={clientForm.providerId}
              onChange={(e) => setClientForm({ ...clientForm, providerId: e.target.value })}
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
              placeholder={t('Název klienta', 'Client name')}
              value={clientForm.clientName}
              onChange={(e) => setClientForm({ ...clientForm, clientName: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
              required
            />
            <input
              type="text"
              placeholder={t('Obor (např. Kosmetika D2C)', 'Industry (e.g. D2C Cosmetics)')}
              value={clientForm.industry}
              onChange={(e) => setClientForm({ ...clientForm, industry: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            />
            <input
              type="text"
              placeholder={t('Spolupráce od (YYYY-MM)', 'Partner since (YYYY-MM)')}
              value={clientForm.sinceDate}
              onChange={(e) => setClientForm({ ...clientForm, sinceDate: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
              required
            />
            <input
              type="text"
              placeholder={t('Služby (oddělené čárkou)', 'Services (comma-separated)')}
              value={clientForm.servicesText}
              onChange={(e) => setClientForm({ ...clientForm, servicesText: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md md:col-span-2"
            />
            <input
              type="number"
              step="0.1"
              placeholder={t('Obrat klienta (mil. EUR)', 'Client revenue (€M)')}
              value={clientForm.clientRevenueEurM}
              onChange={(e) => setClientForm({ ...clientForm, clientRevenueEurM: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
            />
            <input
              type="number"
              placeholder={t('Balíky / rok', 'Parcels / year')}
              value={clientForm.annualParcels}
              onChange={(e) => setClientForm({ ...clientForm, annualParcels: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
            />
            <input
              type="number"
              placeholder={t('Počet ks / rok', 'Units / year')}
              value={clientForm.annualUnits}
              onChange={(e) => setClientForm({ ...clientForm, annualUnits: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
            />
            <input
              type="url"
              placeholder={t('Zdrojová URL', 'Evidence source URL')}
              value={clientForm.sourceUrl}
              onChange={(e) => setClientForm({ ...clientForm, sourceUrl: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono md:col-span-2"
              required
            />
            <button
              type="submit"
              disabled={saving}
              className="px-3 py-1.5 bg-[#1D4ED8] text-white font-medium rounded-md hover:bg-[#1E40AF] cursor-pointer"
            >
              {saving ? t('Ukládám...', 'Saving...') : t('Uložit klienta', 'Save client')}
            </button>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/70">
                <th className="py-3 pl-5 pr-3">{t('Klient, stav & ověření', 'Client, Status & Proof')}</th>
                <th className="py-3 px-3 whitespace-nowrap">
                  {t('Fulfillment operátor', 'Fulfillment Operator')}
                </th>
                <th className="py-3 px-3 whitespace-nowrap">{t('Období', 'Period')}</th>
                <th className="py-3 px-3">{t('Poskytované služby', 'Provided Services')}</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  {t('Obrat klienta', 'Client Revenue')}
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  {t('Balíky / rok', 'Parcels / yr')}
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  {t('Kusy / rok', 'Units / yr')}
                </th>
                <th className="py-3 pl-3 pr-5">{t('Zdroj & správa', 'Source & Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredClients.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    {t('Žádní klienti neodpovídají zvolenému filtru.', 'No clients match the selected filter.')}
                  </td>
                </tr>
              )}
              {filteredClients.map((c) => {
                const prov = providerMap.get(c.providerId);
                const status = c.status || 'active';
                const statusColor =
                  status === 'active'
                    ? 'text-[#15803D]'
                    : status === 'historical'
                      ? 'text-[#B91C1C]'
                      : 'text-[#B45309]';
                const statusText =
                  status === 'active'
                    ? t('Ověřeno aktivní', 'Verified active')
                    : status === 'historical'
                      ? t('Ukončeno / vlastní sklad', 'Ended / Own warehouse')
                      : t('K ověření', 'Unverified');

                return (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="py-3 pl-5 pr-3 align-top max-w-xs">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-semibold text-slate-900">{c.clientName}</span>
                        <span className={`text-[11px] font-medium ${statusColor}`}>
                          {statusText}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {c.industry} · {c.country}
                        {c.skuCount ? ` · ${formatInt(c.skuCount, lang)} SKU` : ''}
                      </div>
                      {c.verificationNote && (
                        <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          {c.verificationNote}
                          {c.lastVerifiedAt
                            ? ` (${t('ověřeno', 'verified')} ${formatDateCz(c.lastVerifiedAt, lang)})`
                            : ''}
                        </div>
                      )}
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
                    <td className="py-3 px-3 align-top font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {c.sinceDate}
                      {c.untilDate ? ` – ${c.untilDate}` : t(' – dosud', ' – present')}
                    </td>
                    <td className="py-3 px-3 align-top text-slate-700 max-w-xs">
                      {c.services.join(' · ')}
                    </td>
                    <td className="py-3 px-3 align-top text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                      {c.clientRevenueEurM !== null
                        ? lang === 'en'
                          ? `€${c.clientRevenueEurM.toFixed(1)}M`
                          : `${c.clientRevenueEurM.toFixed(1)} mil. €`
                        : '—'}
                    </td>
                    <td className="py-3 px-3 align-top text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {formatInt(c.annualParcels, lang)}
                    </td>
                    <td className="py-3 px-3 align-top text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatInt(c.annualUnits, lang)}
                    </td>
                    <td className="py-3 pl-3 pr-5 align-top space-y-1.5">
                      <SourceProvenance
                        sourceUrl={c.sourceUrl}
                        sourceName={c.sourceName}
                        archiveId={c.archiveId}
                        updatedAt={c.updatedAt}
                        onOpenArchive={onOpenArchive}
                        compact
                      />
                      <div className="flex items-center gap-3 text-[11px]">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateClientStatus(
                              c.id,
                              status === 'active' ? 'historical' : 'active',
                            )
                          }
                          className="text-slate-600 hover:text-[#1D4ED8] hover:underline whitespace-nowrap cursor-pointer"
                        >
                          {status === 'active'
                            ? t('Označit jako ukončené', 'Mark as ended')
                            : t('Označit jako aktivní', 'Mark as active')}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteClient(c.id)}
                          className="inline-flex items-center gap-1 text-slate-500 hover:text-[#B91C1C] whitespace-nowrap cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>{t('Odebrat', 'Remove')}</span>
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
    </div>
  );
}
