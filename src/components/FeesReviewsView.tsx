import { useMemo, useState } from 'react';
import type { DashboardPayload, HiddenFeeSeverity } from '../types/fulfillment';
import { useI18n } from '../i18n/I18nContext';
import { severityColor, severityLabel } from '../utils/format';
import { SourceProvenance } from './SourceProvenance';

interface FeesReviewsViewProps {
  data: DashboardPayload;
  onSelectProvider: (providerId: string) => void;
  onOpenArchive: (archiveId: string) => void;
}

export function FeesReviewsView({
  data,
  onSelectProvider,
  onOpenArchive,
}: FeesReviewsViewProps) {
  const { lang, t } = useI18n();
  const [providerFilter, setProviderFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | HiddenFeeSeverity>('all');

  const providerMap = useMemo(
    () => new Map(data.providers.map((p) => [p.id, p])),
    [data.providers],
  );

  const filteredFees = useMemo(() => {
    return data.hiddenFees.filter((f) => {
      if (providerFilter !== 'all' && f.providerId !== providerFilter) return false;
      if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
      return true;
    });
  }, [data.hiddenFees, providerFilter, severityFilter]);

  const filteredReviews = useMemo(() => {
    return data.reviews.filter((r) => {
      if (providerFilter !== 'all' && r.providerId !== providerFilter) return false;
      return true;
    });
  }, [data.reviews, providerFilter]);

  return (
    <div className="space-y-8">
      {/* Hidden Fees Audit Table */}
      <section className="bg-white border border-slate-200 rounded-lg">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {t('Skryté a smluvní poplatky operátorů', 'Operator Hidden & Contractual Fees')}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t(
                'Minimální fakturace, sezónní Q4 přirážky, SaaS licence, ASN sankce a poplatky za šarže či ležáky',
                'Monthly minimums, Q4 peak surcharges, SaaS licenses, ASN penalties, FEFO lot fees, and long-term storage surcharges',
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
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

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              {(['all', 'high', 'medium', 'low'] as const).map((sev) => (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setSeverityFilter(sev)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    severityFilter === sev
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {sev === 'all'
                    ? t('Vše', 'All')
                    : sev === 'high'
                      ? t('Vysoký dopad', 'High impact')
                      : sev === 'medium'
                        ? t('Střední', 'Medium')
                        : t('Nízký', 'Low')}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/70">
                <th className="py-3 pl-5 pr-3">{t('Operátor', 'Operator')}</th>
                <th className="py-3 px-3">{t('Název poplatku & poznámka', 'Fee Name & Notes')}</th>
                <th className="py-3 px-3 whitespace-nowrap">{t('Výše / sazba', 'Amount / Rate')}</th>
                <th className="py-3 px-3">{t('Spouštěč účtování', 'Billing Trigger')}</th>
                <th className="py-3 px-3 whitespace-nowrap">{t('Závažnost', 'Impact')}</th>
                <th className="py-3 pl-3 pr-5">{t('Zdroj & archiv', 'Source & Archive')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredFees.map((fee) => {
                const prov = providerMap.get(fee.providerId);
                return (
                  <tr key={fee.id} className="hover:bg-slate-50">
                    <td className="py-3 pl-5 pr-3 align-top whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onSelectProvider(fee.providerId)}
                        className="font-semibold text-slate-900 hover:text-[#1D4ED8] cursor-pointer"
                      >
                        {prov?.name || fee.providerId}
                      </button>
                      <div className="text-[11px] text-slate-500">{fee.category}</div>
                    </td>
                    <td className="py-3 px-3 align-top max-w-sm">
                      <div className="font-medium text-slate-900">{fee.feeName}</div>
                      {fee.notes && <div className="text-[11px] text-slate-500 mt-0.5">{fee.notes}</div>}
                    </td>
                    <td className="py-3 px-3 align-top font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {fee.estimatedEur}
                    </td>
                    <td className="py-3 px-3 align-top text-slate-600 max-w-xs">
                      {fee.billingTrigger}
                    </td>
                    <td className="py-3 px-3 align-top whitespace-nowrap">
                      <span className={`font-medium ${severityColor(fee.severity)}`}>
                        {severityLabel(fee.severity, lang)}
                      </span>
                    </td>
                    <td className="py-3 pl-3 pr-5 align-top">
                      <SourceProvenance
                        sourceUrl={fee.sourceUrl}
                        sourceName={fee.sourceName}
                        archiveId={fee.archiveId}
                        updatedAt={fee.updatedAt}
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

      {/* Customer Reviews Comparison */}
      <section className="bg-white border border-slate-200 rounded-lg">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">
            {t('Zákaznické recenze a zkušenosti e-shopů', 'Customer Reviews & Merchant Feedback')}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {t(
              'Agregace z Trustpilot, Google Reviews, G2, OMR Reviews, Firmy.cz a Shoptet Partnerů',
              'Aggregated from Trustpilot, Google Reviews, G2, OMR Reviews, Firmy.cz, and Shoptet Partners',
            )}
          </p>
        </div>

        <div className="divide-y divide-slate-200">
          {filteredReviews.map((rev) => {
            const prov = providerMap.get(rev.providerId);
            return (
              <div key={rev.id} className="px-5 py-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-3">
                  <button
                    type="button"
                    onClick={() => onSelectProvider(rev.providerId)}
                    className="text-sm font-semibold text-slate-900 hover:text-[#1D4ED8] cursor-pointer"
                  >
                    {prov?.name || rev.providerId}
                  </button>
                  <div className="text-xs text-slate-500 mt-0.5">{rev.platform}</div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="text-xl font-bold font-mono tabular-nums text-slate-900">
                      {rev.rating.toFixed(1)}
                    </span>
                    <span className="text-xs text-slate-500 font-mono tabular-nums">
                      / 5.0 · {rev.reviewCount} {t('hodnocení', 'reviews')}
                    </span>
                  </div>
                </div>

                <div className="lg:col-span-9 space-y-2 text-xs">
                  <p className="text-sm text-slate-800 leading-relaxed">{rev.summary}</p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                    <div>
                      <span className="font-semibold text-[#15803D]">
                        {t('Časté pochvaly: ', 'Common praise: ')}
                      </span>
                      <span className="text-slate-700">{rev.pros}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-[#B91C1C]">
                        {t('Časté výhrady: ', 'Common complaints: ')}
                      </span>
                      <span className="text-slate-700">{rev.cons}</span>
                    </div>
                  </div>
                  <div className="pt-1">
                    <SourceProvenance
                      sourceUrl={rev.sourceUrl}
                      sourceName={rev.platform}
                      archiveId={rev.archiveId}
                      updatedAt={rev.updatedAt}
                      onOpenArchive={onOpenArchive}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
