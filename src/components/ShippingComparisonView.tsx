import { useMemo, useState } from 'react';
import { ArrowUpDown, Plus, RefreshCw, Search, X } from 'lucide-react';
import type {
  DashboardPayload,
  ShippingDeliveryType,
  ShippingRate,
} from '../types/fulfillment';
import { useI18n } from '../i18n/I18nContext';
import { formatEur, formatInt } from '../utils/format';
import { SourceProvenance } from './SourceProvenance';

type WeightTier = '1kg' | '2kg' | '5kg' | '10kg';
type SortKey = 'effective' | 'base' | 'fuel' | 'carrier';

const COUNTRY_ORDER = ['CZ', 'SK', 'DE', 'AT', 'PL', 'HU', 'RO', 'NL', 'FR', 'IT', 'ES', 'UK'];

const COUNTRY_LABELS_CS: Record<string, string> = {
  CZ: 'Česko',
  SK: 'Slovensko',
  DE: 'Německo',
  AT: 'Rakousko',
  PL: 'Polsko',
  HU: 'Maďarsko',
  RO: 'Rumunsko',
  NL: 'Nizozemsko',
  FR: 'Francie',
  IT: 'Itálie',
  ES: 'Španělsko',
  UK: 'Velká Británie',
  BE: 'Belgie',
  CH: 'Švýcarsko',
  SE: 'Švédsko',
  DK: 'Dánsko',
};

const COUNTRY_LABELS_EN: Record<string, string> = {
  CZ: 'Czechia',
  SK: 'Slovakia',
  DE: 'Germany',
  AT: 'Austria',
  PL: 'Poland',
  HU: 'Hungary',
  RO: 'Romania',
  NL: 'Netherlands',
  FR: 'France',
  IT: 'Italy',
  ES: 'Spain',
  UK: 'United Kingdom',
  BE: 'Belgium',
  CH: 'Switzerland',
  SE: 'Sweden',
  DK: 'Denmark',
};

function getBasePrice(rate: ShippingRate, tier: WeightTier): number {
  switch (tier) {
    case '1kg':
      return rate.priceUpTo1kgEur;
    case '2kg':
      return rate.priceUpTo2kgEur;
    case '5kg':
      return rate.priceUpTo5kgEur;
    case '10kg':
      return rate.priceUpTo10kgEur;
  }
}

function computeEffectivePrice(
  rate: ShippingRate,
  tier: WeightTier,
  includeFuel: boolean,
  includeCod: boolean,
): number | null {
  if (includeCod && rate.codFeeEur === null) return null;
  const base = getBasePrice(rate, tier);
  const withFuel = includeFuel ? base * (1 + rate.fuelSurchargePct / 100) : base;
  const total = withFuel + (includeCod && rate.codFeeEur !== null ? rate.codFeeEur : 0);
  return Number(total.toFixed(2));
}

export function ShippingComparisonView({
  data,
  onSelectProvider,
  onOpenArchive,
  onAddShippingRate,
  onResearchShipping,
  researchingShipping,
}: {
  data: DashboardPayload;
  onSelectProvider: (providerId: string) => void;
  onOpenArchive: (archiveId: string) => void;
  onAddShippingRate: (payload: Record<string, unknown>) => Promise<void>;
  onResearchShipping: (payload: {
    destinationCountry: string;
    carrier?: string;
    providerId?: string;
  }) => Promise<void>;
  researchingShipping: boolean;
}) {
  const { lang, t } = useI18n();
  const countryLabels = lang === 'en' ? COUNTRY_LABELS_EN : COUNTRY_LABELS_CS;

  const [selectedCountry, setSelectedCountry] = useState<string>('all');
  const [weightTier, setWeightTier] = useState<WeightTier>('2kg');
  const [deliveryFilter, setDeliveryFilter] = useState<'all' | ShippingDeliveryType>('all');
  const [providerFilter, setProviderFilter] = useState<string>('all');
  const [carrierFilter, setCarrierFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [includeFuel, setIncludeFuel] = useState(true);
  const [includeCod, setIncludeCod] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('effective');
  const [sortAsc, setSortAsc] = useState(true);

  const [showAddForm, setShowAddForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [form, setForm] = useState({
    providerId: data.providers[0]?.id || '',
    destinationCountry: 'DE',
    destinationLabel: 'Německo',
    carrier: '',
    deliveryType: 'home' as ShippingDeliveryType,
    priceUpTo1kgEur: '3.60',
    priceUpTo2kgEur: '3.90',
    priceUpTo5kgEur: '4.60',
    priceUpTo10kgEur: '5.90',
    codFeeEur: '',
    fuelSurchargePct: '5.0',
    transitDays: 'D+1',
    sourceName: 'Smluvní ceník dopravy',
    sourceUrl: 'https://www.skladon.cz/cenik-fulfillmentu',
    notes: '',
  });

  const rates = data.shippingRates || [];

  const providerMap = useMemo(
    () => new Map(data.providers.map((p) => [p.id, p])),
    [data.providers],
  );

  const countryOptions = useMemo(() => {
    const map = new Map<string, { code: string; label: string; count: number }>();
    for (const r of rates) {
      const code = r.destinationCountry.toUpperCase();
      const existing = map.get(code);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(code, {
          code,
          label: countryLabels[code] || r.destinationLabel || code,
          count: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      const ia = COUNTRY_ORDER.indexOf(a.code);
      const ib = COUNTRY_ORDER.indexOf(b.code);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.code.localeCompare(b.code);
    });
  }, [rates, countryLabels]);

  const carrierOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of rates) {
      if (selectedCountry === 'all' || r.destinationCountry === selectedCountry) {
        set.add(r.carrier);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [rates, selectedCountry]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rates
      .filter((r) => {
        if (selectedCountry !== 'all' && r.destinationCountry !== selectedCountry) return false;
        if (deliveryFilter !== 'all' && r.deliveryType !== deliveryFilter) return false;
        if (providerFilter !== 'all' && r.providerId !== providerFilter) return false;
        if (carrierFilter !== 'all' && r.carrier !== carrierFilter) return false;
        if (includeCod && r.codFeeEur === null) return false;
        if (q) {
          const provName = providerMap.get(r.providerId)?.name.toLowerCase() || '';
          const locCountry = (countryLabels[r.destinationCountry] || r.destinationLabel).toLowerCase();
          return (
            r.carrier.toLowerCase().includes(q) ||
            r.destinationCountry.toLowerCase().includes(q) ||
            r.destinationLabel.toLowerCase().includes(q) ||
            locCountry.includes(q) ||
            provName.includes(q) ||
            r.notes.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .map((r) => ({
        rate: r,
        providerName: providerMap.get(r.providerId)?.name || r.providerId,
        basePrice: getBasePrice(r, weightTier),
        effectivePrice: computeEffectivePrice(r, weightTier, includeFuel, includeCod),
      }));

    list.sort((a, b) => {
      let diff = 0;
      if (sortKey === 'effective') {
        diff = (a.effectivePrice ?? 9999) - (b.effectivePrice ?? 9999);
      } else if (sortKey === 'base') {
        diff = a.basePrice - b.basePrice;
      } else if (sortKey === 'fuel') {
        diff = a.rate.fuelSurchargePct - b.rate.fuelSurchargePct;
      } else {
        diff = a.rate.carrier.localeCompare(b.rate.carrier);
      }
      return sortAsc ? diff : -diff;
    });

    return list;
  }, [
    rates,
    selectedCountry,
    deliveryFilter,
    providerFilter,
    carrierFilter,
    includeCod,
    includeFuel,
    weightTier,
    search,
    providerMap,
    countryLabels,
    sortKey,
    sortAsc,
  ]);

  const bestByCountry = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of filteredRows) {
      if (row.effectivePrice === null) continue;
      const prev = map.get(row.rate.destinationCountry);
      if (prev === undefined || row.effectivePrice < prev) {
        map.set(row.rate.destinationCountry, row.effectivePrice);
      }
    }
    return map;
  }, [filteredRows]);

  const countryMatrix = useMemo(() => {
    return countryOptions.map((c) => {
      const cRates = rates.filter((r) => r.destinationCountry === c.code);
      const validHome = cRates
        .filter((r) => r.deliveryType === 'home')
        .map((r) => ({
          rate: r,
          eff: computeEffectivePrice(r, weightTier, includeFuel, includeCod),
        }))
        .filter((x): x is { rate: ShippingRate; eff: number } => x.eff !== null)
        .sort((a, b) => a.eff - b.eff);

      const validPudo = cRates
        .filter((r) => r.deliveryType === 'pudo')
        .map((r) => ({
          rate: r,
          eff: computeEffectivePrice(r, weightTier, includeFuel, includeCod),
        }))
        .filter((x): x is { rate: ShippingRate; eff: number } => x.eff !== null)
        .sort((a, b) => a.eff - b.eff);

      const allValid = [...validHome, ...validPudo].sort((a, b) => a.eff - b.eff);
      const winner = allValid[0] || null;
      const avgFuel =
        cRates.length > 0
          ? cRates.reduce((acc, r) => acc + r.fuelSurchargePct, 0) / cRates.length
          : 0;
      const hasCod = cRates.some((r) => r.codFeeEur !== null);

      return {
        code: c.code,
        label: c.label,
        count: cRates.length,
        bestHome: validHome[0] || null,
        bestPudo: validPudo[0] || null,
        winner,
        winnerProviderName: winner
          ? providerMap.get(winner.rate.providerId)?.name || winner.rate.providerId
          : '—',
        avgFuel,
        hasCod,
      };
    });
  }, [countryOptions, rates, weightTier, includeFuel, includeCod, providerMap]);

  const kpis = useMemo(() => {
    const valid = filteredRows.filter((r) => r.effectivePrice !== null);
    if (valid.length === 0) {
      return {
        cheapest: null as (typeof filteredRows)[number] | null,
        avg: 0,
        max: 0,
        savingsPer1000: 0,
        uniqueCarriers: 0,
      };
    }
    const sortedByEff = [...valid].sort(
      (a, b) => (a.effectivePrice ?? 0) - (b.effectivePrice ?? 0),
    );
    const cheapest = sortedByEff[0];
    const max = sortedByEff[sortedByEff.length - 1].effectivePrice ?? 0;
    const avg = valid.reduce((acc, r) => acc + (r.effectivePrice ?? 0), 0) / valid.length;
    const savingsPer1000 = Math.max(0, (avg - (cheapest.effectivePrice ?? 0)) * 1000);
    const uniqueCarriers = new Set(valid.map((v) => v.rate.carrier)).size;
    return { cheapest, avg, max, savingsPer1000, uniqueCarriers };
  }, [filteredRows]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((v) => !v);
    else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  const handleSubmitRate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormErr(null);
    try {
      await onAddShippingRate({
        providerId: form.providerId,
        destinationCountry: form.destinationCountry,
        destinationLabel:
          form.destinationLabel.trim() ||
          COUNTRY_LABELS_CS[form.destinationCountry.toUpperCase()] ||
          form.destinationCountry.toUpperCase(),
        carrier: form.carrier,
        deliveryType: form.deliveryType,
        priceUpTo1kgEur: Number(form.priceUpTo1kgEur),
        priceUpTo2kgEur: Number(form.priceUpTo2kgEur),
        priceUpTo5kgEur: Number(form.priceUpTo5kgEur),
        priceUpTo10kgEur: Number(form.priceUpTo10kgEur),
        codFeeEur: form.codFeeEur.trim() === '' ? null : Number(form.codFeeEur),
        fuelSurchargePct: Number(form.fuelSurchargePct || 0),
        transitDays: form.transitDays,
        sourceName: form.sourceName,
        sourceUrl: form.sourceUrl,
        notes: form.notes,
      });
      setShowAddForm(false);
      setForm((prev) => ({ ...prev, carrier: '', notes: '' }));
    } catch (err) {
      setFormErr(
        err instanceof Error
          ? err.message
          : t('Nepodařilo se uložit tarif dopravy.', 'Failed to save shipping rate.'),
      );
    } finally {
      setSaving(false);
    }
  };

  const aiTargetCountry = selectedCountry === 'all' ? 'DE' : selectedCountry;

  return (
    <div className="space-y-5">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {t(
              `Nejnižší efektivní cena (${weightTier.replace('kg', ' kg')})`,
              `Lowest effective rate (${weightTier.replace('kg', ' kg')})`,
            )}
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#15803D] mt-1">
            {kpis.cheapest?.effectivePrice != null
              ? formatEur(kpis.cheapest.effectivePrice, 2, lang)
              : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 truncate">
            {kpis.cheapest
              ? `${kpis.cheapest.rate.carrier} · ${kpis.cheapest.providerName} (${kpis.cheapest.rate.destinationCountry})`
              : t('Žádný odpovídající tarif', 'No matching tariff')}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {t('Průměrná sazba ve výběru', 'Average rate in selection')}
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {kpis.avg > 0 ? formatEur(kpis.avg, 2, lang) : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {kpis.max > 0
              ? `${t('Max ve výběru', 'Max in view')}: ${formatEur(kpis.max, 2, lang)}`
              : '—'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {t('Úspora na 1 000 balíků / měs.', 'Savings per 1,000 parcels / mo.')}
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#1D4ED8] mt-1">
            {kpis.savingsPer1000 > 0
              ? lang === 'en'
                ? `€${formatInt(kpis.savingsPer1000, lang)}`
                : `${formatInt(kpis.savingsPer1000, lang)} €`
              : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {t('Nejlevnější tarif oproti průměru výběru', 'Cheapest tariff vs. selection average')}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">{t('Srovnávané tarify', 'Compared tariffs')}</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {filteredRows.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {kpis.uniqueCarriers} {t('přepravců', 'carriers')} · {countryOptions.length}{' '}
            {t('zemí EU/UK', 'EU/UK countries')}
          </div>
        </div>
      </div>

      {/* Interactive Filter & Calculator Bar */}
      <section className="bg-white border border-slate-200 rounded-lg">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {t(
                'Cenové srovnání dopravy podle zemí a přepravců',
                'Shipping Rate Comparison by Country & Carrier',
              )}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t(
                'Porovnání smluvních balíkových tarifů fulfillment operátorů (na adresu i výdejní boxy) včetně palivových příplatků a dobírek',
                'Compare 3PL negotiated parcel tariffs (home delivery & PUDO lockers) including fuel surcharges and COD fees',
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={researchingShipping}
              onClick={() =>
                onResearchShipping({
                  destinationCountry: aiTargetCountry,
                  carrier: carrierFilter !== 'all' ? carrierFilter : undefined,
                  providerId: providerFilter !== 'all' ? providerFilter : undefined,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${researchingShipping ? 'animate-spin' : ''}`} />
              <span>
                {researchingShipping
                  ? t(`AI hledá tarify (${aiTargetCountry})...`, `Searching tariffs (${aiTargetCountry})...`)
                  : t(`AI dohledat tarify (${aiTargetCountry})`, `AI research tariffs (${aiTargetCountry})`)}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{t('Přidat / upravit tarif', 'Add / edit tariff')}</span>
            </button>
          </div>
        </div>

        {/* Manual Rate Entry / Update Form */}
        {showAddForm && (
          <form
            onSubmit={handleSubmitRate}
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

            <select
              value={form.destinationCountry}
              onChange={(e) => {
                const code = e.target.value;
                setForm({
                  ...form,
                  destinationCountry: code,
                  destinationLabel: COUNTRY_LABELS_CS[code] || code,
                });
              }}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            >
              {Object.entries(countryLabels).map(([code, label]) => (
                <option key={code} value={code}>
                  {code} — {label}
                </option>
              ))}
            </select>

            <input
              type="text"
              placeholder={t('Přepravce (např. DHL Paket, DPD, Packeta)', 'Carrier (e.g. DHL Paket, DPD, Packeta)')}
              value={form.carrier}
              onChange={(e) => setForm({ ...form, carrier: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
              required
            />

            <select
              value={form.deliveryType}
              onChange={(e) =>
                setForm({ ...form, deliveryType: e.target.value as ShippingDeliveryType })
              }
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            >
              <option value="home">{t('Na adresu (Home Delivery)', 'Home Delivery')}</option>
              <option value="pudo">{t('Výdejní místo / Box (PUDO)', 'Parcel Locker / PUDO')}</option>
            </select>

            <input
              type="number"
              step="0.01"
              min="0"
              placeholder={t('Cena do 1 kg (EUR)', 'Price up to 1 kg (EUR)')}
              value={form.priceUpTo1kgEur}
              onChange={(e) => setForm({ ...form, priceUpTo1kgEur: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
              required
            />
            <input
              type="number"
              step="0.01"
              min="0"
              placeholder={t('Cena do 2 kg (EUR)', 'Price up to 2 kg (EUR)')}
              value={form.priceUpTo2kgEur}
              onChange={(e) => setForm({ ...form, priceUpTo2kgEur: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
              required
            />
            <input
              type="number"
              step="0.01"
              min="0"
              placeholder={t('Cena do 5 kg (EUR)', 'Price up to 5 kg (EUR)')}
              value={form.priceUpTo5kgEur}
              onChange={(e) => setForm({ ...form, priceUpTo5kgEur: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
            />
            <input
              type="number"
              step="0.01"
              min="0"
              placeholder={t('Cena do 10 kg (EUR)', 'Price up to 10 kg (EUR)')}
              value={form.priceUpTo10kgEur}
              onChange={(e) => setForm({ ...form, priceUpTo10kgEur: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
            />

            <input
              type="number"
              step="0.01"
              min="0"
              placeholder={t('Dobírka COD (EUR, prázdné = bez COD)', 'COD fee (EUR, blank = no COD)')}
              value={form.codFeeEur}
              onChange={(e) => setForm({ ...form, codFeeEur: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
            />
            <input
              type="number"
              step="0.1"
              min="0"
              placeholder={t('Palivový příplatek (%)', 'Fuel surcharge (%)')}
              value={form.fuelSurchargePct}
              onChange={(e) => setForm({ ...form, fuelSurchargePct: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
            />
            <input
              type="text"
              placeholder={t('Dodání (např. D+1, D+1–2)', 'Transit time (e.g. D+1, D+1–2)')}
              value={form.transitDays}
              onChange={(e) => setForm({ ...form, transitDays: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            />
            <input
              type="url"
              placeholder={t('Zdrojová URL ceníku', 'Source tariff URL')}
              value={form.sourceUrl}
              onChange={(e) => setForm({ ...form, sourceUrl: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
              required
            />

            <input
              type="text"
              placeholder={t('Poznámka (např. přímý line-haul, omezení rozměrů)', 'Notes (e.g. direct line-haul, dimension limits)')}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md md:col-span-3"
            />
            <button
              type="submit"
              disabled={saving}
              className="px-3 py-1.5 bg-[#1D4ED8] text-white font-medium rounded-md hover:bg-[#1E40AF] cursor-pointer whitespace-nowrap"
            >
              {saving ? t('Ukládám...', 'Saving...') : t('Uložit tarif', 'Save tariff')}
            </button>
            {formErr && <div className="col-span-full text-[#B91C1C]">{formErr}</div>}
          </form>
        )}

        {/* Country Selector Bar */}
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/40 space-y-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setSelectedCountry('all');
                setCarrierFilter('all');
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedCountry === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('Všechny země', 'All countries')}{' '}
              <span className="font-mono tabular-nums text-slate-400 ml-0.5">{rates.length}</span>
            </button>
            {countryOptions.map((c) => (
              <button
                key={c.code}
                type="button"
                onClick={() => {
                  setSelectedCountry(c.code);
                  setCarrierFilter('all');
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedCountry === c.code
                    ? 'bg-white text-[#1D4ED8] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="font-mono">{c.code}</span>{' '}
                <span className="hidden xl:inline font-normal text-slate-500">{c.label}</span>
                <span className="font-mono tabular-nums text-slate-400 ml-1">{c.count}</span>
              </button>
            ))}
          </div>

          {/* Secondary Filter Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              {/* Weight Tier */}
              <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                {(['1kg', '2kg', '5kg', '10kg'] as WeightTier[]).map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => setWeightTier(tier)}
                    className={`px-2.5 py-1 font-mono text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      weightTier === tier
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t('do', '≤')} {tier.replace('kg', ' kg')}
                  </button>
                ))}
              </div>

              {/* Delivery Type */}
              <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                {[
                  { id: 'all' as const, label: t('Vše', 'All') },
                  { id: 'home' as const, label: t('Na adresu', 'Home') },
                  { id: 'pudo' as const, label: t('Výdejní místo / Box', 'Locker / PUDO') },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDeliveryFilter(opt.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      deliveryFilter === opt.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={includeFuel}
                  onChange={(e) => setIncludeFuel(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>{t('+ Palivový příplatek', '+ Fuel surcharge')}</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={includeCod}
                  onChange={(e) => setIncludeCod(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>{t('+ Dobírka (COD)', '+ COD fee')}</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={providerFilter}
                onChange={(e) => setProviderFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="all">{t('Všichni operátoři', 'All operators')}</option>
                {data.providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <select
                value={carrierFilter}
                onChange={(e) => setCarrierFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="all">{t('Všichni přepravci', 'All carriers')}</option>
                {carrierOptions.map((carrier) => (
                  <option key={carrier} value={carrier}>
                    {carrier}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('Hledat přepravce, zemi, poznámku...', 'Search carrier, country, notes...')}
                  className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md w-52 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Country Benchmark Overview Matrix */}
        {selectedCountry === 'all' && (
          <div className="border-b border-slate-200">
            <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-200 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-800">
                {t(
                  `Benchmark podle cílových zemí — efektivní cena do ${weightTier.replace('kg', ' kg')}`,
                  `Destination Country Benchmark — effective rate up to ${weightTier.replace('kg', ' kg')}`,
                )}
                {includeFuel ? t(' (vč. paliva)', ' (incl. fuel)') : ''}
                {includeCod ? t(' (vč. dobírky)', ' (incl. COD)') : ''}
              </h3>
              <span className="text-[11px] text-slate-500">
                {t(
                  'Kliknutím na zemi otevřete detailní porovnání přepravců',
                  'Click any country row to drill into carrier rates',
                )}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-white">
                    <th className="py-2.5 pl-5 pr-3 whitespace-nowrap">
                      {t('Cílová země', 'Destination')}
                    </th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">
                      {t('Nejnižší na adresu', 'Best Home')}
                    </th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">
                      {t('Nejnižší výdejna / box', 'Best PUDO / Locker')}
                    </th>
                    <th className="py-2.5 px-3 whitespace-nowrap">
                      {t('Vítězný přepravce · operátor', 'Lowest Carrier · Operator')}
                    </th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">
                      {t('Prům. palivo', 'Avg. fuel')}
                    </th>
                    <th className="py-2.5 px-3 whitespace-nowrap">
                      {t('Dobírka (COD)', 'COD Support')}
                    </th>
                    <th className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">
                      {t('Tarify', 'Tariffs')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {countryMatrix.map((row) => (
                    <tr
                      key={row.code}
                      onClick={() => {
                        setSelectedCountry(row.code);
                        setCarrierFilter('all');
                      }}
                      className="hover:bg-[#EFF6FF]/50 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 pl-5 pr-3 whitespace-nowrap">
                        <span className="font-mono font-semibold text-slate-900 mr-2">
                          {row.code}
                        </span>
                        <span className="text-slate-700">{row.label}</span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {row.bestHome ? (
                          <span className="font-semibold text-slate-900">
                            {formatEur(row.bestHome.eff, 2, lang)}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {row.bestPudo ? (
                          <span className="font-semibold text-[#15803D]">
                            {formatEur(row.bestPudo.eff, 2, lang)}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-700">
                        {row.winner ? (
                          <>
                            <span className="font-medium text-slate-900">
                              {row.winner.rate.carrier}
                            </span>
                            <span className="text-slate-300 mx-1.5" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-slate-600">{row.winnerProviderName}</span>
                          </>
                        ) : (
                          <span className="text-slate-400">{t('Bez podpory COD', 'No COD')}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {row.avgFuel.toFixed(1)} %
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                        {row.hasCod ? t('Dostupná', 'Available') : t('Bez dobírky', 'Not supported')}
                      </td>
                      <td className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">
                        <span className="font-mono tabular-nums text-[#1D4ED8] font-medium hover:underline">
                          {row.count} {t('tarifů', 'rates')} →
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Detailed Carrier & Provider Shipping Rate Comparison Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/70">
                <th className="py-3 pl-5 pr-3 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('carrier')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                  >
                    <span>{t('Země · Přepravce · Typ', 'Country · Carrier · Type')}</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-3 whitespace-nowrap">
                  {t('Fulfillment operátor', 'Fulfillment Operator')}
                </th>
                <th className="py-3 px-2.5 text-right whitespace-nowrap">1 kg</th>
                <th className="py-3 px-2.5 text-right whitespace-nowrap">2 kg</th>
                <th className="py-3 px-2.5 text-right whitespace-nowrap">5 kg</th>
                <th className="py-3 px-2.5 text-right whitespace-nowrap">10 kg</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('fuel')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                  >
                    <span>{t('Palivo · COD', 'Fuel · COD')}</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('effective')}
                    className="inline-flex items-center gap-1 text-slate-900 cursor-pointer"
                  >
                    <span>
                      {t('Efektivní', 'Effective')} ({weightTier.replace('kg', ' kg')})
                    </span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-3 whitespace-nowrap">{t('Dodání', 'Transit')}</th>
                <th className="py-3 pl-3 pr-5 whitespace-nowrap">
                  {t('Zdroj & archiv', 'Source & Archive')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-500">
                    {t(
                      'Zvoleným filtrům neodpovídá žádný tarif dopravy. Zkuste vypnout filtr dobírky nebo zvolit jinou zemi.',
                      'No shipping tariff matches the active filters. Try disabling the COD filter or selecting another country.',
                    )}
                  </td>
                </tr>
              )}
              {filteredRows.map(({ rate, providerName, effectivePrice }) => {
                const isBestInCountry =
                  effectivePrice !== null &&
                  bestByCountry.get(rate.destinationCountry) === effectivePrice;

                return (
                  <tr key={rate.id} className="hover:bg-slate-50">
                    <td className="py-3 pl-5 pr-3 align-top">
                      <div className="flex items-center gap-1.5 whitespace-nowrap">
                        <span className="font-mono font-semibold text-slate-900">
                          {rate.destinationCountry}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-semibold text-slate-900">{rate.carrier}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {countryLabels[rate.destinationCountry] || rate.destinationLabel} ·{' '}
                        {rate.deliveryType === 'pudo'
                          ? t('Výdejní místo / Box', 'Locker / PUDO')
                          : t('Na adresu (HD)', 'Home Delivery')}
                      </div>
                      {rate.notes && (
                        <div className="text-[11px] text-slate-500 mt-0.5 max-w-xs">
                          {rate.notes}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 align-top whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onSelectProvider(rate.providerId)}
                        className="font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                      >
                        {providerName}
                      </button>
                    </td>

                    <td
                      className={`py-3 px-2.5 align-top text-right font-mono tabular-nums whitespace-nowrap ${
                        weightTier === '1kg'
                          ? 'font-semibold text-slate-900 bg-slate-50/80'
                          : 'text-slate-600'
                      }`}
                    >
                      {formatEur(rate.priceUpTo1kgEur, 2, lang)}
                    </td>
                    <td
                      className={`py-3 px-2.5 align-top text-right font-mono tabular-nums whitespace-nowrap ${
                        weightTier === '2kg'
                          ? 'font-semibold text-slate-900 bg-slate-50/80'
                          : 'text-slate-600'
                      }`}
                    >
                      {formatEur(rate.priceUpTo2kgEur, 2, lang)}
                    </td>
                    <td
                      className={`py-3 px-2.5 align-top text-right font-mono tabular-nums whitespace-nowrap ${
                        weightTier === '5kg'
                          ? 'font-semibold text-slate-900 bg-slate-50/80'
                          : 'text-slate-600'
                      }`}
                    >
                      {formatEur(rate.priceUpTo5kgEur, 2, lang)}
                    </td>
                    <td
                      className={`py-3 px-2.5 align-top text-right font-mono tabular-nums whitespace-nowrap ${
                        weightTier === '10kg'
                          ? 'font-semibold text-slate-900 bg-slate-50/80'
                          : 'text-slate-600'
                      }`}
                    >
                      {formatEur(rate.priceUpTo10kgEur, 2, lang)}
                    </td>

                    <td className="py-3 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="text-slate-700">+{rate.fuelSurchargePct.toFixed(1)} %</div>
                      <div className="text-[11px] text-slate-500">
                        {rate.codFeeEur !== null
                          ? `COD ${formatEur(rate.codFeeEur, 2, lang)}`
                          : t('bez COD', 'no COD')}
                      </div>
                    </td>

                    <td className="py-3 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                      <div
                        className={`text-sm font-bold ${
                          isBestInCountry ? 'text-[#15803D]' : 'text-slate-900'
                        }`}
                      >
                        {effectivePrice !== null ? formatEur(effectivePrice, 2, lang) : '—'}
                      </div>
                      {isBestInCountry && (
                        <div className="text-[10px] font-sans font-medium text-[#15803D]">
                          {t('Nejlevnější', 'Best rate')} ({rate.destinationCountry})
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 align-top font-mono text-slate-700 whitespace-nowrap">
                      {rate.transitDays}
                    </td>

                    <td className="py-3 pl-3 pr-5 align-top">
                      <SourceProvenance
                        sourceUrl={rate.sourceUrl}
                        sourceName={rate.sourceName}
                        archiveId={rate.archiveId}
                        updatedAt={rate.updatedAt}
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
    </div>
  );
}
