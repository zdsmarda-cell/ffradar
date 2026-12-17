import { useMemo, useState } from 'react';
import { ArrowUpDown, FileDown, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import type { DashboardPayload, ServiceType } from '../types/fulfillment';
import { useI18n } from '../i18n/I18nContext';
import { downloadAuthenticatedFile } from '../utils/api';
import { formatDateCz, formatEur, formatInt } from '../utils/format';
import { SourceProvenance } from './SourceProvenance';

interface ComparisonViewProps {
  data: DashboardPayload;
  onSelectProvider: (providerId: string) => void;
  onOpenArchive: (archiveId: string) => void;
  onResearchProvider: (payload: { name?: string; country?: string; websiteUrl: string }) => Promise<void>;
  busy: boolean;
}

type SortKey = 'totalMonthly' | 'pickPack' | 'storage' | 'returns' | 'rating';

export function ComparisonView({
  data,
  onSelectProvider,
  onOpenArchive,
  onResearchProvider,
  busy,
}: ComparisonViewProps) {
  const { lang, t } = useI18n();
  const [search, setSearch] = useState('');
  const [countryFilter, setCountryFilter] = useState('all');
  const [sortKey, setSortKey] = useState<SortKey>('totalMonthly');

  // Interactive logistics cost simulator
  const [monthlyOrders, setMonthlyOrders] = useState(2500);
  const [avgItemsPerOrder, setAvgItemsPerOrder] = useState(2.2);
  const [palletsStored, setPalletsStored] = useState(35);
  const [inboundPallets, setInboundPallets] = useState(12);
  const [returnRatePct, setReturnRatePct] = useState(8);
  const [includeShipping, setIncludeShipping] = useState(true);

  // Add new provider via AI agent (country is auto-detected from web using unified codebook)
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [downloadingProviderId, setDownloadingProviderId] = useState<string | null>(null);

  const countries = useMemo(() => {
    const set = new Set(data.providers.map((p) => p.country));
    return Array.from(set).sort();
  }, [data.providers]);

  const rows = useMemo(() => {
    return data.providers
      .filter((p) => {
        if (countryFilter !== 'all' && p.country !== countryFilter) return false;
        if (search.trim()) {
          const q = search.toLowerCase();
          const match =
            p.name.toLowerCase().includes(q) ||
            p.hqCity.toLowerCase().includes(q) ||
            p.country.toLowerCase().includes(q) ||
            p.countriesServed.some((c) => c.toLowerCase().includes(q));
          if (!match) return false;
        }
        return true;
      })
      .map((provider) => {
        const pPrices = data.prices.filter((pr) => pr.providerId === provider.id);
        const getPrice = (st: ServiceType) =>
          pPrices.find((pr) => pr.serviceType === st)?.priceEur ?? 0;

        const inbound = getPrice('inbound');
        const storagePallet = getPrice('storage_pallet');
        const pickBase = getPrice('pick_pack_base');
        const pickExtra = getPrice('pick_pack_extra');
        const packaging = getPrice('packaging');
        const shipping = getPrice('shipping_eu');
        const returns = getPrice('returns');

        const extraItems = Math.max(0, avgItemsPerOrder - 1);
        const returnOrders = Math.round(monthlyOrders * (returnRatePct / 100));

        const monthlyTotal =
          inbound * inboundPallets +
          storagePallet * palletsStored +
          monthlyOrders *
            (pickBase + extraItems * pickExtra + packaging + (includeShipping ? shipping : 0)) +
          returnOrders * returns;

        const costPerOrder = monthlyOrders > 0 ? monthlyTotal / monthlyOrders : 0;

        const fees = data.hiddenFees.filter((f) => f.providerId === provider.id);
        const highRiskFees = fees.filter((f) => f.severity === 'high').length;
        const review = data.reviews.find((r) => r.providerId === provider.id);

        return {
          provider,
          inbound,
          storagePallet,
          pickBase,
          pickExtra,
          packaging,
          shipping,
          returns,
          monthlyTotal,
          costPerOrder,
          feeCount: fees.length,
          highRiskFees,
          rating: review?.rating ?? null,
          reviewCount: review?.reviewCount ?? 0,
        };
      })
      .sort((a, b) => {
        if (sortKey === 'rating') return (b.rating ?? 0) - (a.rating ?? 0);
        if (sortKey === 'pickPack') return a.pickBase - b.pickBase;
        if (sortKey === 'storage') return a.storagePallet - b.storagePallet;
        if (sortKey === 'returns') return a.returns - b.returns;
        return a.monthlyTotal - b.monthlyTotal;
      });
  }, [
    data.providers,
    data.prices,
    data.hiddenFees,
    data.reviews,
    countryFilter,
    search,
    monthlyOrders,
    avgItemsPerOrder,
    palletsStored,
    inboundPallets,
    returnRatePct,
    includeShipping,
    sortKey,
  ]);

  const pickList = useMemo(
    () => data.prices.filter((p) => p.serviceType === 'pick_pack_base').map((p) => p.priceEur),
    [data.prices],
  );

  const avgPickPack = useMemo(() => {
    if (!pickList.length) return 0;
    return pickList.reduce((sum, p) => sum + p, 0) / pickList.length;
  }, [pickList]);

  const handleCreateProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);
    if (!newUrl.trim()) {
      setAddError(
        t('Vyplňte URL webu operátora.', 'Enter operator website URL.'),
      );
      return;
    }
    try {
      await onResearchProvider({
        name: newName.trim() || undefined,
        websiteUrl: newUrl.trim(),
      });
      setNewName('');
      setNewUrl('');
      setShowAddForm(false);
    } catch (err) {
      setAddError(
        err instanceof Error ? err.message : t('Přidání operátora selhalo.', 'Failed to add operator.'),
      );
    }
  };

  const handleDownloadLatestPriceList = async (
    e: React.MouseEvent,
    providerId: string,
    providerName: string,
  ) => {
    e.stopPropagation();
    setDownloadingProviderId(providerId);
    try {
      const slug =
        providerName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || providerId;
      await downloadAuthenticatedFile(
        `/api/providers/${encodeURIComponent(providerId)}/price-lists/latest/download?format=pdf&lang=${lang}`,
        `pricelist-${slug}.pdf`,
      );
    } catch (err) {
      setAddError(
        err instanceof Error
          ? err.message
          : t('Ceník se nepodařilo stáhnout.', 'Failed to download price list.'),
      );
    } finally {
      setDownloadingProviderId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Overview Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs text-slate-500">
            {t('Sledovaní operátoři v EU', 'Tracked EU Operators')}
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {data.providers.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {data.counts?.sources ?? data.sources.length} {t('zdrojů', 'sources')} ·{' '}
            {data.counts?.archives ?? data.archives.length}{' '}
            {t('archivovaných kopií', 'archived snapshots')}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs text-slate-500">
            {t('Průměrný Pick & Pack (1. ks)', 'Average Pick & Pack (1st unit)')}
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatEur(avgPickPack, 2, lang)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {t('Rozptyl', 'Range')}{' '}
            <span className="font-mono tabular-nums">
              {pickList.length ? formatEur(Math.min(...pickList), 2, lang) : '—'}
              {' – '}
              {pickList.length ? formatEur(Math.max(...pickList), 2, lang) : '—'}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs text-slate-500">
            {t('Odhalené skryté poplatky', 'Detected Hidden Fees')}
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {data.hiddenFees.length}
          </div>
          <div className="mt-1 text-xs text-[#B91C1C]">
            {data.hiddenFees.filter((f) => f.severity === 'high').length}{' '}
            {t('s vysokým cenovým dopadem', 'with high cost impact')}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs text-slate-500">
            {t('Zachycené zprávy a události', 'Collected News & Events')}
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {data.counts?.news ?? data.news.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {t('Poslední synchronizace', 'Last sync')} {formatDateCz(data.lastSyncAt, lang)}
          </div>
        </div>
      </div>

      {/* Interactive Monthly Volume & Cost Simulator */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900">
              {t('Kalkulačka měsíčních nákladů na fulfillment', 'Monthly Fulfillment Cost Simulator')}
            </h2>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeShipping}
              onChange={(e) => setIncludeShipping(e.target.checked)}
              className="rounded border-slate-300 text-[#1D4ED8] focus:ring-[#1D4ED8]"
            />
            <span>
              {t(
                'Zahrnout průměrnou EU expedici (dopravce do 2 kg)',
                'Include average EU shipping (up to 2 kg parcel)',
              )}
            </span>
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 pt-4">
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              {t('Objednávek / měsíc', 'Orders / month')}
            </label>
            <input
              type="number"
              min={100}
              step={100}
              value={monthlyOrders}
              onChange={(e) => setMonthlyOrders(Math.max(0, Number(e.target.value)))}
              className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              {t('Prům. ks / objednávka', 'Avg. units / order')}
            </label>
            <input
              type="number"
              min={1}
              max={20}
              step={0.1}
              value={avgItemsPerOrder}
              onChange={(e) => setAvgItemsPerOrder(Math.max(1, Number(e.target.value)))}
              className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              {t('Skladovaných palet', 'Stored pallets')}
            </label>
            <input
              type="number"
              min={0}
              step={5}
              value={palletsStored}
              onChange={(e) => setPalletsStored(Math.max(0, Number(e.target.value)))}
              className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              {t('Příjem palet / měs.', 'Inbound pallets / mo.')}
            </label>
            <input
              type="number"
              min={0}
              step={1}
              value={inboundPallets}
              onChange={(e) => setInboundPallets(Math.max(0, Number(e.target.value)))}
              className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              {t('Podíl vratek (%)', 'Return rate (%)')}
            </label>
            <input
              type="number"
              min={0}
              max={60}
              step={1}
              value={returnRatePct}
              onChange={(e) => setReturnRatePct(Math.max(0, Number(e.target.value)))}
              className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>
        </div>
      </section>

      {/* Main Comparison Matrix */}
      <section className="bg-white border border-slate-200 rounded-lg">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t(
                  'Hledat operátora, město, trh (DE, CZ...)',
                  'Search operator, city, market (DE, CZ...)',
                )}
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-md w-64 focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>

            <select
              value={countryFilter}
              onChange={(e) => setCountryFilter(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none focus:border-[#1D4ED8]"
            >
              <option value="all">{t('Všechny země sídla', 'All HQ countries')}</option>
              {countries.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 text-xs text-slate-500">
              <ArrowUpDown className="w-3.5 h-3.5" />
              <select
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value as SortKey)}
                className="px-2 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none focus:border-[#1D4ED8]"
              >
                <option value="totalMonthly">
                  {t('Řadit: Měsíční odhad', 'Sort: Monthly estimate')}
                </option>
                <option value="pickPack">{t('Řadit: Pick & Pack', 'Sort: Pick & Pack')}</option>
                <option value="storage">
                  {t('Řadit: Skladování palety', 'Sort: Pallet storage')}
                </option>
                <option value="returns">{t('Řadit: Cena vratky', 'Sort: Returns fee')}</option>
                <option value="rating">
                  {t('Řadit: Hodnocení zákazníků', 'Sort: Customer rating')}
                </option>
              </select>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>
              {showAddForm
                ? t('Zavřít formulář', 'Close form')
                : t('Prověřit a přidat operátora', 'Research & add operator')}
            </span>
          </button>
        </div>

        {showAddForm && (
          <form
            onSubmit={handleCreateProvider}
            className="px-5 py-4 bg-slate-50 border-b border-slate-200 space-y-3"
          >
            <div className="text-xs font-medium text-slate-800">
              {t(
                'Agentická rešerše nového evropského fulfillmentu (oficiální název společnosti i zemi sídla automaticky dotáhne a ověří z webu a doplní ceník i poplatky)',
                'Agentic research for a new European 3PL (auto-fetches and verifies official company name and HQ country from the web, then extracts pricing & hidden fees)',
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="url"
                required
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                placeholder="https://www.operator.eu/pricing"
                className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono"
              />
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t(
                  'Název operátora (volitelné — dotáhne se z webu)',
                  'Operator name (optional — auto-fetched from web)',
                )}
                className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                {busy
                  ? t('Agent analyzuje...', 'Analyzing...')
                  : t('Spustit rešerši a uložit', 'Research & save')}
              </button>
            </div>
            {addError && <p className="text-xs text-[#B91C1C]">{addError}</p>}
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/70">
                <th className="py-3 pl-5 pr-3">{t('Operátor & trhy', 'Operator & Markets')}</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  {t('Příjem / pal.', 'Inbound / pal.')}
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  {t('Sklad / pal.', 'Storage / pal.')}
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  {t('Pick 1. ks / další', 'Pick 1st / extra')}
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  {t('Obal + EU doprava', 'Pack + EU ship')}
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  {t('Vratka', 'Return')}
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  {t('Odhad / měsíc', 'Est. / month')}
                </th>
                <th className="py-3 px-3 whitespace-nowrap">
                  {t('Skryté poplatky', 'Hidden fees')}
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  {t('Recenze', 'Reviews')}
                </th>
                <th className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                  {t('Ceník', 'Price List')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {rows.map((row) => (
                <tr
                  key={row.provider.id}
                  onClick={() => onSelectProvider(row.provider.id)}
                  className="hover:bg-slate-50/90 transition-colors cursor-pointer"
                >
                  <td className="py-3.5 pl-5 pr-3 align-top">
                    <div className="font-semibold text-slate-900 hover:text-[#1D4ED8]">
                      {row.provider.name}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {row.provider.hqCity}, {row.provider.country} ·{' '}
                      {row.provider.countriesServed.slice(0, 5).join(', ')}
                      {row.provider.countriesServed.length > 5
                        ? ` +${row.provider.countriesServed.length - 5}`
                        : ''}
                    </div>
                    <div className="mt-1" onClick={(e) => e.stopPropagation()}>
                      <SourceProvenance
                        sourceUrl={row.provider.sourceUrl}
                        sourceName={row.provider.sourceName}
                        archiveId={row.provider.archiveId}
                        updatedAt={row.provider.updatedAt}
                        onOpenArchive={onOpenArchive}
                        compact
                      />
                    </div>
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-800 align-top whitespace-nowrap">
                    {formatEur(row.inbound, 2, lang)}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-800 align-top whitespace-nowrap">
                    {formatEur(row.storagePallet, 2, lang)}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums align-top whitespace-nowrap">
                    <div className="font-medium text-slate-900">
                      {formatEur(row.pickBase, 2, lang)}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      +{formatEur(row.pickExtra, 2, lang)}
                    </div>
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums align-top whitespace-nowrap">
                    <div className="text-slate-800">{formatEur(row.packaging, 2, lang)}</div>
                    <div className="text-[11px] text-slate-500">
                      +{formatEur(row.shipping, 2, lang)}
                    </div>
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-800 align-top whitespace-nowrap">
                    {formatEur(row.returns, 2, lang)}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums align-top whitespace-nowrap">
                    <div className="font-semibold text-slate-900">
                      {lang === 'en'
                        ? `€${formatInt(row.monthlyTotal, lang)}`
                        : `${formatInt(row.monthlyTotal, lang)} €`}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {formatEur(row.costPerOrder, 2, lang)} / {t('obj.', 'ord.')}
                    </div>
                  </td>
                  <td className="py-3.5 px-3 align-top whitespace-nowrap">
                    <div className="font-mono tabular-nums text-slate-800">
                      {row.feeCount} {t('položek', 'items')}
                    </div>
                    {row.highRiskFees > 0 ? (
                      <div className="text-[11px] text-[#B91C1C] font-medium">
                        {row.highRiskFees}× {t('vysoký dopad', 'high impact')}
                      </div>
                    ) : (
                      <div className="text-[11px] text-[#15803D]">
                        {t('Bez kritických sankcí', 'No critical penalties')}
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums align-top whitespace-nowrap">
                    {row.rating !== null ? (
                      <>
                        <div className="font-semibold text-slate-900">
                          {row.rating.toFixed(1)} / 5
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {row.reviewCount} {t('recenzí', 'reviews')}
                        </div>
                      </>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td
                    className="py-3.5 pl-3 pr-5 text-right align-top whitespace-nowrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      disabled={downloadingProviderId === row.provider.id}
                      onClick={(e) =>
                        handleDownloadLatestPriceList(e, row.provider.id, row.provider.name)
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                      title={t(
                        'Stáhnout aktuální ceník v PDF včetně rozdílů oproti předchozí verzi',
                        'Download latest PDF price list with diffs vs. previous version',
                      )}
                    >
                      <FileDown className="w-3.5 h-3.5" />
                      <span>
                        {downloadingProviderId === row.provider.id
                          ? '...'
                          : t('PDF', 'PDF')}
                      </span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
