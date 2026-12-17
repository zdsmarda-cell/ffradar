import { useCallback, useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronUp, ExternalLink, FileDown, Pencil, RefreshCw, Wand2, X } from 'lucide-react';
import type { PriceListVersion, ProviderDetailPayload, ServicePrice } from '../types/fulfillment';
import { useI18n } from '../i18n/I18nContext';
import { authFetch, downloadAuthenticatedFile } from '../utils/api';
import {
  formatDateCz,
  formatEur,
  formatInt,
  isSafeHttpUrl,
  severityColor,
  severityLabel,
} from '../utils/format';
import { SourceProvenance } from './SourceProvenance';

interface ProviderDetailDrawerProps {
  providerId: string | null;
  onClose: () => void;
  onOpenArchive: (archiveId: string) => void;
  onSyncProvider: (providerId: string) => Promise<void>;
  onUpdatePrice: (
    providerId: string,
    serviceType: ServicePrice['serviceType'],
    priceEur: number,
    sourceUrl: string,
  ) => Promise<void>;
  onProviderUpdated?: () => void;
  syncing: boolean;
}

export function ProviderDetailDrawer({
  providerId,
  onClose,
  onOpenArchive,
  onSyncProvider,
  onUpdatePrice,
  onProviderUpdated,
  syncing,
}: ProviderDetailDrawerProps) {
  const { lang, t } = useI18n();
  const [detail, setDetail] = useState<ProviderDetailPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [draftPrice, setDraftPrice] = useState<string>('');
  const [savingPrice, setSavingPrice] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [detectingName, setDetectingName] = useState(false);
  const [nameFeedback, setNameFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [downloadErr, setDownloadErr] = useState<string | null>(null);
  const [expandedVersionId, setExpandedVersionId] = useState<string | null>(null);

  const loadDetail = useCallback(
    async (id: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await authFetch(`/api/providers/${encodeURIComponent(id)}/detail`);
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(json.error || t('Nepodařilo se načíst detail operátora.', 'Failed to load operator detail.'));
        }
        setDetail(json as ProviderDetailPayload);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : t('Nepodařilo se načíst detail operátora.', 'Failed to load operator detail.'),
        );
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    setEditingName(false);
    setNameFeedback(null);
    if (!providerId) {
      setDetail(null);
      setError(null);
      setEditingPriceId(null);
      return;
    }
    loadDetail(providerId);
  }, [providerId, loadDetail]);

  if (!providerId) return null;

  if (loading && !detail) {
    return (
      <div
        className="fixed inset-0 z-40 flex justify-end bg-slate-950/35"
        role="dialog"
        aria-modal="true"
      >
        <div className="w-full max-w-3xl bg-white h-full border-l border-slate-200 flex flex-col">
          <div className="flex items-center justify-between px-6 py-5 border-b border-slate-200">
            <span className="text-sm font-medium text-slate-600">
              {t('Načítám detail operátora z databáze...', 'Loading operator detail from database...')}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors cursor-pointer"
              aria-label={t('Zavřít detail', 'Close detail')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-6 text-xs text-slate-500 flex items-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin text-[#1D4ED8]" />
            <span>{t('Dotahuji ceníky, poplatky, recenze, finance, klienty a kontakty...', 'Fetching prices, fees, reviews, financials, clients, and contacts...')}</span>
          </div>
        </div>
      </div>
    );
  }

  if (error && !detail) {
    return (
      <div
        className="fixed inset-0 z-40 flex justify-end bg-slate-950/35"
        role="dialog"
        aria-modal="true"
      >
        <div className="w-full max-w-3xl bg-white h-full border-l border-slate-200 p-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-200">
            <span className="text-sm font-semibold text-red-700">{error}</span>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!detail) return null;

  const {
    provider,
    prices,
    priceListVersions = [],
    hiddenFees: fees,
    reviews,
    contacts,
    financials,
    clients,
  } = detail;

  const handleDownloadVersion = async (
    versionId: string,
    format: 'pdf' | 'csv',
    versionNumber?: number,
  ) => {
    const key = `${versionId}:${format}`;
    setDownloadingKey(key);
    setDownloadErr(null);
    try {
      const slug =
        provider.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ||
        provider.id;
      const suffix = versionNumber ? `v${versionNumber}` : 'latest';
      await downloadAuthenticatedFile(
        `/api/providers/${encodeURIComponent(provider.id)}/price-lists/${encodeURIComponent(versionId)}/download?format=${format}&lang=${lang}`,
        `pricelist-${slug}-${suffix}.${format}`,
      );
    } catch (err) {
      setDownloadErr(
        err instanceof Error
          ? err.message
          : t('Nepodařilo se stáhnout ceník.', 'Failed to download price list.'),
      );
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleSavePrice = async (p: ServicePrice) => {
    const parsed = Number(draftPrice.replace(',', '.'));
    if (Number.isNaN(parsed) || parsed < 0) return;
    setSavingPrice(true);
    try {
      await onUpdatePrice(provider.id, p.serviceType, parsed, p.sourceUrl);
      setEditingPriceId(null);
      await loadDetail(provider.id);
    } finally {
      setSavingPrice(false);
    }
  };

  const handleSyncAndReload = async () => {
    await onSyncProvider(provider.id);
    await loadDetail(provider.id);
  };

  const handleSaveName = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = draftName.trim();
    if (cleaned.length < 2) {
      setNameFeedback({
        type: 'err',
        text: t('Název musí mít alespoň 2 znaky.', 'Name must be at least 2 characters.'),
      });
      return;
    }
    setSavingName(true);
    setNameFeedback(null);
    try {
      const res = await authFetch(`/api/providers/${encodeURIComponent(provider.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: cleaned }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || t('Uložení názvu selhalo.', 'Failed to update name.'));
      }
      setEditingName(false);
      setNameFeedback({
        type: 'ok',
        text: t(`Název upraven na „${json.provider?.name || cleaned}“.`, `Name updated to "${json.provider?.name || cleaned}".`),
      });
      await loadDetail(provider.id);
      onProviderUpdated?.();
    } catch (err) {
      setNameFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : t('Uložení názvu selhalo.', 'Failed to update name.'),
      });
    } finally {
      setSavingName(false);
    }
  };

  const handleAutoDetectName = async () => {
    setDetectingName(true);
    setNameFeedback(null);
    try {
      const res = await authFetch(`/api/providers/${encodeURIComponent(provider.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoDetectName: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          json.error || t('Automatické dotažení názvu z webu selhalo.', 'Auto-fetching official name failed.'),
        );
      }
      const nextName = json.provider?.name || provider.name;
      setEditingName(false);
      setDraftName(nextName);
      setNameFeedback({
        type: 'ok',
        text:
          nextName !== json.previousName
            ? t(
                `Oficiální název dotažen z webu: „${nextName}“ (původně „${json.previousName}“).`,
                `Official name fetched from web: "${nextName}" (previously "${json.previousName}").`,
              )
            : t(
                `Ověřeno proti webu: „${nextName}“ odpovídá oficiálnímu názvu.`,
                `Verified against website: "${nextName}" matches the official name.`,
              ),
      });
      await loadDetail(provider.id);
      onProviderUpdated?.();
    } catch (err) {
      setNameFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : t('Automatické dotažení názvu z webu selhalo.', 'Auto-fetching official name failed.'),
      });
    } finally {
      setDetectingName(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-950/35"
      role="dialog"
      aria-modal="true"
      aria-label={t(`Detail operátora ${provider.name}`, `Operator detail ${provider.name}`)}
    >
      <div className="w-full max-w-3xl bg-white h-full border-l border-slate-200 flex flex-col">
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-slate-200">
          <div className="min-w-0 flex-1">
            {editingName ? (
              <form onSubmit={handleSaveName} className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  maxLength={120}
                  autoFocus
                  className="px-2.5 py-1 text-sm font-semibold text-slate-900 border border-[#1D4ED8] rounded-md w-60 max-w-full focus:outline-none"
                  aria-label={t('Upravit název společnosti', 'Edit company name')}
                />
                <button
                  type="submit"
                  disabled={savingName}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{t('Uložit', 'Save')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingName(false);
                    setNameFeedback(null);
                  }}
                  className="px-2 py-1 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
                >
                  {t('Zrušit', 'Cancel')}
                </button>
              </form>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900">{provider.name}</h2>
                <button
                  type="button"
                  onClick={() => {
                    setDraftName(provider.name);
                    setEditingName(true);
                    setNameFeedback(null);
                  }}
                  className="p-1 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                  title={t('Upravit název společnosti', 'Edit company name')}
                  aria-label={t('Upravit název společnosti', 'Edit company name')}
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleAutoDetectName}
                  disabled={detectingName || savingName}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded transition-colors cursor-pointer"
                  title={t(
                    'Automaticky načíst oficiální název společnosti z jejího webu',
                    'Automatically fetch official company name from its website',
                  )}
                >
                  <Wand2 className={`w-3 h-3 text-[#1D4ED8] ${detectingName ? 'animate-pulse' : ''}`} />
                  <span>
                    {detectingName
                      ? t('Dotahuji...', 'Fetching...')
                      : t('Dotáhnout název z webu', 'Auto-fetch name')}
                  </span>
                </button>
                {isSafeHttpUrl(provider.websiteUrl) && (
                  <a
                    href={provider.websiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-[#1D4ED8] hover:underline"
                  >
                    <span>{t('Web', 'Website')}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}
            {nameFeedback && (
              <p
                className={`text-[11px] mt-1 ${
                  nameFeedback.type === 'err' ? 'text-[#B91C1C]' : 'text-[#047857]'
                }`}
              >
                {nameFeedback.text}
              </p>
            )}
            <p className="text-xs text-slate-500 mt-1">
              {provider.hqCity}, {provider.country} · {provider.warehouseCount}{' '}
              {t('skladů', 'warehouses')} ·{' '}
              <span className="font-mono tabular-nums">
                {formatInt(provider.totalAreaSqm, lang)} m²
              </span>{' '}
              · Cut-off{' '}
              <span className="font-mono tabular-nums">{provider.slaSameDayCutoff}</span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleDownloadVersion('latest', 'pdf')}
              disabled={downloadingKey === 'latest:pdf'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5 text-[#1D4ED8]" />
              <span>{t('Ceník PDF', 'Price List PDF')}</span>
            </button>
            <button
              type="button"
              onClick={handleSyncAndReload}
              disabled={syncing || loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing || loading ? 'animate-spin' : ''}`} />
              <span>{t('Prověřit agentem', 'Sync with agent')}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors cursor-pointer"
              aria-label={t('Zavřít detail', 'Close detail')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-8">
          <section>
            <p className="text-sm text-slate-700 leading-relaxed">{provider.summary}</p>
            <div className="mt-3 text-xs text-slate-500 space-y-1">
              <div>
                <span className="font-medium text-slate-700">
                  {t('Pokryté trhy:', 'Covered markets:')}
                </span>{' '}
                {provider.countriesServed.join(', ')}
              </div>
              <div>
                <span className="font-medium text-slate-700">
                  {t('Integrace:', 'Integrations:')}
                </span>{' '}
                {provider.integrations.join(' · ')}
              </div>
              <div className="pt-1">
                <SourceProvenance
                  sourceUrl={provider.sourceUrl}
                  sourceName={provider.sourceName}
                  archiveId={provider.archiveId}
                  updatedAt={provider.updatedAt}
                  onOpenArchive={onOpenArchive}
                />
              </div>
            </div>
          </section>

          {/* Service Prices */}
          <section>
            <h3 className="text-sm font-semibold text-slate-900 pb-2 border-b border-slate-200">
              {t(
                'Ceník jednotlivých služeb (kliknutím lze upravit a zaznamenat do historie změn)',
                'Service Pricing Breakdown (edit inline to log directly into change history)',
              )}
            </h3>
            <div className="overflow-x-auto mt-2">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-slate-500 border-b border-slate-200">
                    <th className="py-2 pr-3 font-medium">{t('Služba', 'Service')}</th>
                    <th className="py-2 px-3 font-medium text-right">{t('Cena (EUR)', 'Price (EUR)')}</th>
                    <th className="py-2 px-3 font-medium">{t('Jednotka', 'Unit')}</th>
                    <th className="py-2 pl-3 font-medium text-right">{t('Akce', 'Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {prices.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-900">{p.serviceLabel}</div>
                        <div className="text-[11px] text-slate-500">{p.notes}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {editingPriceId === p.id ? (
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={draftPrice}
                            onChange={(e) => setDraftPrice(e.target.value)}
                            className="w-20 px-2 py-1 text-right border border-[#1D4ED8] rounded text-xs font-mono"
                          />
                        ) : (
                          formatEur(p.priceEur, 2, lang)
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">{p.unit}</td>
                      <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                        {editingPriceId === p.id ? (
                          <button
                            type="button"
                            disabled={savingPrice}
                            onClick={() => handleSavePrice(p)}
                            className="inline-flex items-center gap-1 text-[#15803D] hover:underline font-medium cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>{t('Uložit', 'Save')}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPriceId(p.id);
                              setDraftPrice(String(p.priceEur));
                            }}
                            className="inline-flex items-center gap-1 text-slate-500 hover:text-[#1D4ED8] cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>{t('Upravit', 'Edit')}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Downloadable Price Lists & Historical Versions with Exact Diffs */}
          <section>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {t(
                    `Ceník ke stažení & historické verze (${priceListVersions.length})`,
                    `Downloadable Price List & Version History (${priceListVersions.length})`,
                  )}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {t(
                    'Každá úprava ceníku automaticky vytvoří novou verzi s přesným přehledem rozdílů oproti předchozí verzi.',
                    'Every price update automatically creates a new version with exact line-by-line diffs vs. the previous version.',
                  )}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleDownloadVersion('latest', 'pdf')}
                  disabled={downloadingKey === 'latest:pdf'}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>{t('Aktuální PDF', 'Latest PDF')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadVersion('latest', 'csv')}
                  disabled={downloadingKey === 'latest:csv'}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>{t('Aktuální CSV', 'Latest CSV')}</span>
                </button>
              </div>
            </div>

            {downloadErr && (
              <p className="mt-2 text-xs text-[#B91C1C]">{downloadErr}</p>
            )}

            <div className="mt-3 space-y-3">
              {priceListVersions.length === 0 && (
                <p className="text-xs text-slate-500 py-2">
                  {t('Zatím nejsou uloženy žádné verze ceníku.', 'No price list versions stored yet.')}
                </p>
              )}

              {priceListVersions.map((ver: PriceListVersion, idx: number) => {
                const isLatest = idx === 0;
                const isExpanded = expandedVersionId === ver.id;
                const pdfKey = `${ver.id}:pdf`;
                const csvKey = `${ver.id}:csv`;
                const prevVersionNumber = ver.versionNumber > 1 ? ver.versionNumber - 1 : null;

                return (
                  <div
                    key={ver.id}
                    className={`border rounded-lg p-3.5 text-xs ${
                      isLatest ? 'border-slate-300 bg-slate-50/60' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-bold text-slate-900">
                            v{ver.versionNumber}
                          </span>
                          <span className="font-semibold text-slate-900">
                            {ver.versionLabel}
                          </span>
                          {isLatest && (
                            <span className="text-[11px] font-medium text-[#1D4ED8]">
                              {t('Aktuální verze', 'Current version')}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {t('Platnost od:', 'Effective:')}{' '}
                          <span className="font-mono tabular-nums">
                            {formatDateCz(ver.effectiveDate, lang)}
                          </span>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span>{ver.items.length} {t('položek', 'items')}</span>
                        </div>
                        {ver.changeSummary && (
                          <div className="text-[11px] text-slate-700 mt-1">
                            {ver.changeSummary}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleDownloadVersion(ver.id, 'pdf', ver.versionNumber)}
                          disabled={downloadingKey === pdfKey}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 rounded transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <FileDown className="w-3 h-3" />
                          <span>{downloadingKey === pdfKey ? '...' : 'PDF'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadVersion(ver.id, 'csv', ver.versionNumber)}
                          disabled={downloadingKey === csvKey}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <FileDown className="w-3 h-3" />
                          <span>{downloadingKey === csvKey ? '...' : 'CSV'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedVersionId(isExpanded ? null : ver.id)
                          }
                          className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900 rounded hover:bg-slate-100 cursor-pointer"
                        >
                          <span>{t('Položky', 'Items')}</span>
                          {isExpanded ? (
                            <ChevronUp className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Exact Diff vs Previous Version */}
                    {ver.diffsFromPrevious.length > 0 ? (
                      <div className="mt-3 pt-2.5 border-t border-slate-200">
                        <div className="text-[11px] font-semibold text-slate-700 mb-1.5">
                          {t(
                            `Rozdíly oproti předchozí verzi (v${prevVersionNumber ?? ver.versionNumber - 1}):`,
                            `Differences vs. previous version (v${prevVersionNumber ?? ver.versionNumber - 1}):`,
                          )}
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-[11px] border-collapse">
                            <thead>
                              <tr className="text-slate-500 border-b border-slate-200">
                                <th className="py-1 pr-2 font-medium">{t('Služba', 'Service')}</th>
                                <th className="py-1 px-2 font-medium text-right">{t('Předchozí', 'Previous')}</th>
                                <th className="py-1 px-2 font-medium text-right">{t('Nová', 'New')}</th>
                                <th className="py-1 px-2 font-medium text-right">{t('Rozdíl EUR', 'Diff EUR')}</th>
                                <th className="py-1 pl-2 font-medium text-right">{t('Změna %', 'Change %')}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {ver.diffsFromPrevious.map((d, dIdx) => {
                                const isUp = d.changeType === 'increased';
                                const isDown = d.changeType === 'decreased';
                                const diffColor = isUp
                                  ? 'text-[#B91C1C] font-semibold'
                                  : isDown
                                    ? 'text-[#15803D] font-semibold'
                                    : 'text-[#1D4ED8] font-medium';
                                const sign = d.deltaEur !== null && d.deltaEur > 0 ? '+' : '';
                                const pctSign = d.deltaPct !== null && d.deltaPct > 0 ? '+' : '';
                                return (
                                  <tr key={`${ver.id}-${d.serviceType}-${dIdx}`}>
                                    <td className="py-1.5 pr-2 text-slate-800">
                                      <span className="font-medium">{d.serviceLabel}</span>{' '}
                                      <span className="text-slate-400">({d.unit})</span>
                                    </td>
                                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                                      {d.oldPriceEur !== null
                                        ? formatEur(d.oldPriceEur, 2, lang)
                                        : '—'}
                                    </td>
                                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-slate-900 font-medium whitespace-nowrap">
                                      {d.newPriceEur !== null
                                        ? formatEur(d.newPriceEur, 2, lang)
                                        : '—'}
                                    </td>
                                    <td className={`py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap ${diffColor}`}>
                                      {d.deltaEur !== null
                                        ? `${sign}${formatEur(d.deltaEur, 2, lang)}`
                                        : d.changeType === 'added'
                                          ? t('Nová položka', 'Added')
                                          : t('Odebráno', 'Removed')}
                                    </td>
                                    <td className={`py-1.5 pl-2 text-right font-mono tabular-nums whitespace-nowrap ${diffColor}`}>
                                      {d.deltaPct !== null
                                        ? `${pctSign}${d.deltaPct.toFixed(1)} %`
                                        : '—'}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                        {ver.versionNumber === 1
                          ? t(
                              'Výchozí verze ceníku (baseline) — další verze zde zobrazí přesné rozdíly v EUR i %.',
                              'Initial baseline price list — subsequent updates will display exact EUR and % diffs here.',
                            )
                          : t(
                              'Bez cenových rozdílů oproti předchozí verzi (potvrzení platnosti ceníku).',
                              'No price changes vs. previous version (validity confirmation snapshot).',
                            )}
                      </div>
                    )}

                    {/* Expandable full snapshot items for this historical version */}
                    {isExpanded && (
                      <div className="mt-3 pt-2.5 border-t border-slate-200 overflow-x-auto">
                        <table className="w-full text-left text-[11px] border-collapse">
                          <thead>
                            <tr className="text-slate-500 border-b border-slate-200">
                              <th className="py-1 pr-2 font-medium">{t('Služba', 'Service')}</th>
                              <th className="py-1 px-2 font-medium">{t('Jednotka', 'Unit')}</th>
                              <th className="py-1 pl-2 font-medium text-right">{t('Cena EUR', 'Price EUR')}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {ver.items.map((item) => (
                              <tr key={`${ver.id}-item-${item.serviceType}`}>
                                <td className="py-1 pr-2 text-slate-800">{item.serviceLabel}</td>
                                <td className="py-1 px-2 text-slate-500">{item.unit}</td>
                                <td className="py-1 pl-2 text-right font-mono tabular-nums text-slate-900 font-medium">
                                  {formatEur(item.priceEur, 2, lang)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Hidden Fees */}
          <section>
            <h3 className="text-sm font-semibold text-slate-900 pb-2 border-b border-slate-200">
              {t('Identifikované skryté a smluvní poplatky', 'Detected Hidden & Contractual Fees')} ({fees.length})
            </h3>
            <div className="divide-y divide-slate-100 mt-1">
              {fees.length === 0 && (
                <p className="text-xs text-slate-500 py-3">
                  {t(
                    'Zatím nebyly zaznamenány žádné skryté poplatky.',
                    'No hidden fees recorded yet.',
                  )}
                </p>
              )}
              {fees.map((f) => (
                <div key={f.id} className="py-3 space-y-1">
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="text-sm font-medium text-slate-900">{f.feeName}</span>
                    <span className="text-xs font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {f.estimatedEur}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600">
                    <span className={`font-medium ${severityColor(f.severity)}`}>
                      {severityLabel(f.severity, lang)}
                    </span>
                    <span className="mx-1.5 text-slate-300">·</span>
                    <span>{f.category}</span>
                    <span className="mx-1.5 text-slate-300">·</span>
                    <span>
                      {t('Spouštěč:', 'Trigger:')} {f.billingTrigger}
                    </span>
                  </div>
                  {f.notes && <p className="text-xs text-slate-500">{f.notes}</p>}
                  <SourceProvenance
                    sourceUrl={f.sourceUrl}
                    sourceName={f.sourceName}
                    archiveId={f.archiveId}
                    updatedAt={f.updatedAt}
                    onOpenArchive={onOpenArchive}
                    compact
                  />
                </div>
              ))}
            </div>
          </section>

          {/* Reviews */}
          <section>
            <h3 className="text-sm font-semibold text-slate-900 pb-2 border-b border-slate-200">
              {t('Zákaznické recenze', 'Customer Reviews')} ({reviews.length})
            </h3>
            <div className="divide-y divide-slate-100 mt-1">
              {reviews.map((r) => (
                <div key={r.id} className="py-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">{r.platform}</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {r.rating.toFixed(1)} / 5 ({r.reviewCount} {t('hodnocení', 'reviews')})
                    </span>
                  </div>
                  <p className="text-slate-700">{r.summary}</p>
                  <p className="text-[#15803D]">
                    {t('Silné stránky:', 'Pros:')} {r.pros}
                  </p>
                  <p className="text-[#B91C1C]">
                    {t('Slabé stránky:', 'Cons:')} {r.cons}
                  </p>
                  <SourceProvenance
                    sourceUrl={r.sourceUrl}
                    sourceName={r.platform}
                    archiveId={r.archiveId}
                    updatedAt={r.updatedAt}
                    onOpenArchive={onOpenArchive}
                    compact
                  />
                </div>
              ))}
            </div>
          </section>

          {/* Financials & Clients */}
          <section>
            <h3 className="text-sm font-semibold text-slate-900 pb-2 border-b border-slate-200">
              {t('Finanční výsledky z výročních zpráv', 'Annual Report Financials')} ({financials.length})
            </h3>
            <div className="divide-y divide-slate-100 mt-1 text-xs">
              {financials.map((f) => (
                <div key={f.id} className="py-2.5 space-y-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {t('Rok', 'FY')} {f.fiscalYear} — {f.reportTitle}
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 font-medium">
                      {t('Obrat', 'Revenue')}{' '}
                      {lang === 'en' ? `€${f.revenueEurM.toFixed(2)}M` : `${f.revenueEurM.toFixed(2)} mil. €`}
                      {f.yoyGrowthPct !== null
                        ? ` (${f.yoyGrowthPct > 0 ? '+' : ''}${f.yoyGrowthPct.toFixed(1)} %)`
                        : ''}
                    </span>
                  </div>
                  <div className="text-slate-600 font-mono tabular-nums">
                    EBITDA:{' '}
                    {f.ebitdaEurM !== null
                      ? lang === 'en'
                        ? `€${f.ebitdaEurM.toFixed(2)}M`
                        : `${f.ebitdaEurM.toFixed(2)} mil. €`
                      : '—'}{' '}
                    · {t('Čistý zisk:', 'Net profit:')}{' '}
                    {f.netProfitEurM !== null
                      ? lang === 'en'
                        ? `€${f.netProfitEurM.toFixed(2)}M`
                        : `${f.netProfitEurM.toFixed(2)} mil. €`
                      : '—'}{' '}
                    · {t('Zásilky:', 'Parcels:')}{' '}
                    {f.annualParcelsM !== null
                      ? `${f.annualParcelsM.toFixed(1)} ${t('mil./rok', 'M/yr')}`
                      : '—'}
                  </div>
                  <SourceProvenance
                    sourceUrl={f.sourceUrl}
                    sourceName={f.sourceName}
                    archiveId={f.archiveId}
                    updatedAt={f.updatedAt}
                    onOpenArchive={onOpenArchive}
                    compact
                  />
                </div>
              ))}
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-slate-900 pb-2 border-b border-slate-200">
              {t('Klienti a logistická čísla', 'Clients & Logistics Volumes')} ({clients.length})
            </h3>
            <div className="divide-y divide-slate-100 mt-1 text-xs">
              {clients.map((c) => (
                <div key={c.id} className="py-2.5 space-y-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {c.clientName}{' '}
                      <span className="font-normal text-slate-500">
                        ({c.industry}, {t('od', 'since')} {c.sinceDate})
                      </span>
                    </span>
                    <span className="font-mono tabular-nums text-slate-800">
                      {c.annualParcels
                        ? `${formatInt(c.annualParcels, lang)} ${t('balíků/rok', 'parcels/yr')}`
                        : '—'}{' '}
                      ·{' '}
                      {c.annualUnits
                        ? `${formatInt(c.annualUnits, lang)} ${t('ks/rok', 'units/yr')}`
                        : '—'}
                    </span>
                  </div>
                  <div className="text-slate-600">
                    {t('Služby:', 'Services:')} {c.services.join(', ')}
                    {c.clientRevenueEurM !== null
                      ? ` · ${t('Obrat klienta:', 'Client revenue:')} ${
                          lang === 'en'
                            ? `€${c.clientRevenueEurM.toFixed(1)}M`
                            : `${c.clientRevenueEurM.toFixed(1)} mil. €`
                        }`
                      : ''}
                  </div>
                  <SourceProvenance
                    sourceUrl={c.sourceUrl}
                    sourceName={c.sourceName}
                    archiveId={c.archiveId}
                    updatedAt={c.updatedAt}
                    onOpenArchive={onOpenArchive}
                    compact
                  />
                </div>
              ))}
            </div>
          </section>

          {/* Contacts */}
          <section>
            <h3 className="text-sm font-semibold text-slate-900 pb-2 border-b border-slate-200">
              {t('Kontaktní osoby', 'Key Contacts')} ({contacts.length})
            </h3>
            <div className="divide-y divide-slate-100 mt-1 text-xs">
              {contacts.map((c) => (
                <div key={c.id} className="py-2.5 flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {c.fullName}{' '}
                      <span className="font-normal text-slate-500">— {c.position}</span>
                    </div>
                    <div className="text-slate-500">
                      {c.department} · {c.location} · {t('Aktualizováno', 'Updated')}{' '}
                      {formatDateCz(c.updatedAt, lang)}
                    </div>
                  </div>
                  <div className="font-mono text-slate-700 text-right">
                    <div>{c.email || '—'}</div>
                    <div className="text-slate-500">{c.phone || '—'}</div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
