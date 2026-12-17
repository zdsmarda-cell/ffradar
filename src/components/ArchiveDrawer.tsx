import { useCallback, useEffect, useState } from 'react';
import { Download, ExternalLink, FileText, Languages, RefreshCw, X } from 'lucide-react';
import type {
  ArchivedSnapshot,
  ArchiveVariantKey,
} from '../types/fulfillment';
import { useI18n } from '../i18n/I18nContext';
import { authFetch, downloadAuthenticatedFile } from '../utils/api';
import { formatBytes, formatDateTimeCz, isSafeHttpUrl } from '../utils/format';

interface ArchiveDrawerProps {
  archiveId: string | null;
  onClose: () => void;
  onArchiveUpdated?: () => void;
}

export function ArchiveDrawer({
  archiveId,
  onClose,
  onArchiveUpdated,
}: ArchiveDrawerProps) {
  const { lang, t } = useI18n();
  const [loading, setLoading] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<ArchivedSnapshot | null>(null);
  const [content, setContent] = useState<string>('');
  const [activeVariant, setActiveVariant] = useState<ArchiveVariantKey>(lang);
  const [activeFileName, setActiveFileName] = useState<string>('');

  const loadVariant = useCallback(
    async (id: string, variant: ArchiveVariantKey) => {
      setLoading(true);
      setError(null);
      try {
        const res = await authFetch(
          `/api/archives/${encodeURIComponent(id)}/content?lang=${encodeURIComponent(variant)}`,
        );
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || t('Chyba při načítání archivu.', 'Failed to load archive.'));
        }
        setSnapshot(data.snapshot);
        setContent(data.content || '');
        setActiveVariant((data.activeVariant as ArchiveVariantKey) || 'original');
        setActiveFileName(data.fileName || data.snapshot?.fileName || '');
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : t('Nepodařilo se načíst archivní kopii.', 'Could not load archived snapshot.'),
        );
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    if (!archiveId) {
      setSnapshot(null);
      setContent('');
      setError(null);
      return;
    }
    loadVariant(archiveId, lang);
  }, [archiveId, lang, loadVariant]);

  const handleSwitchVariant = (variant: ArchiveVariantKey) => {
    if (!archiveId) return;
    setActiveVariant(variant);
    loadVariant(archiveId, variant);
  };

  const handleGenerateTranslations = async () => {
    if (!archiveId) return;
    setTranslating(true);
    setError(null);
    try {
      const res = await authFetch(`/api/archives/${encodeURIComponent(archiveId)}/translate`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data.error ||
            t('Nepodařilo se vygenerovat jazykové mutace.', 'Failed to generate language editions.'),
        );
      }
      if (onArchiveUpdated) {
        onArchiveUpdated();
      }
      await loadVariant(archiveId, lang);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Překlad archivu selhal.', 'Archive translation failed.'),
      );
    } finally {
      setTranslating(false);
    }
  };

  if (!archiveId) return null;

  const variants = snapshot?.variants;
  const origLang = snapshot?.originalLanguage || variants?.original?.language || 'EN';
  const hasCs = Boolean(variants?.cs?.fileName);
  const hasEn = Boolean(variants?.en?.fileName);
  const currentMeta =
    activeVariant === 'cs'
      ? variants?.cs
      : activeVariant === 'en'
        ? variants?.en
        : variants?.original;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/40"
      role="dialog"
      aria-modal="true"
      aria-label={t('Archivovaná kopie zdroje', 'Archived source snapshot')}
    >
      <div className="w-full max-w-2xl bg-white h-full border-l border-slate-200 flex flex-col">
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-slate-200">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 truncate">
              {snapshot?.title || t('Archivovaná kopie zdroje', 'Archived source snapshot')}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              ID: {archiveId}
              {snapshot
                ? ` · ${t('Staženo', 'Fetched')} ${formatDateTimeCz(snapshot.fetchedAt, lang)}`
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label={t('Zavřít archiv', 'Close archive')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {loading && (
            <div className="space-y-3 animate-pulse">
              <div className="h-4 bg-slate-200 rounded w-3/4" />
              <div className="h-4 bg-slate-200 rounded w-1/2" />
              <div className="h-64 bg-slate-100 rounded w-full" />
            </div>
          )}

          {error && (
            <div className="p-4 border border-red-200 bg-red-50 text-sm text-red-800 rounded-md">
              {error}
            </div>
          )}

          {!loading && !error && snapshot && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-4 border-b border-slate-200 text-xs">
                <div>
                  <div className="text-slate-500">HTTP status</div>
                  <div className="font-mono tabular-nums font-medium text-slate-900 mt-1">
                    {snapshot.httpStatus}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{t('Velikost mutace', 'Edition size')}</div>
                  <div className="font-mono tabular-nums font-medium text-slate-900 mt-1">
                    {formatBytes(currentMeta?.byteSize ?? snapshot.byteSize)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{t('Původní jazyk', 'Original language')}</div>
                  <div className="font-mono font-medium text-slate-900 mt-1">{origLang}</div>
                </div>
                <div>
                  <div className="text-slate-500">{t('SHA-256 otisk', 'SHA-256 hash')}</div>
                  <div
                    className="font-mono text-[11px] text-slate-700 mt-1 truncate"
                    title={snapshot.sha256}
                  >
                    {snapshot.sha256}
                  </div>
                </div>
              </div>

              {/* Stored Language Editions Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => handleSwitchVariant('cs')}
                    disabled={!hasCs}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      activeVariant === 'cs'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t('Čeština (CS)', 'Czech (CS)')}
                    {variants?.cs && (
                      <span className="ml-1 font-mono text-[10px] text-slate-400">
                        {formatBytes(variants.cs.byteSize)}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchVariant('en')}
                    disabled={!hasEn}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      activeVariant === 'en'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t('Angličtina (EN)', 'English (EN)')}
                    {variants?.en && (
                      <span className="ml-1 font-mono text-[10px] text-slate-400">
                        {formatBytes(variants.en.byteSize)}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchVariant('original')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      activeVariant === 'original'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t(`Originál (${origLang})`, `Original (${origLang})`)}
                    <span className="ml-1 font-mono text-[10px] text-slate-400">
                      {formatBytes(variants?.original?.byteSize ?? snapshot.byteSize)}
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleGenerateTranslations}
                  disabled={translating}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {translating ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Languages className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {translating
                      ? t('Překládám...', 'Translating...')
                      : !hasCs || !hasEn
                        ? t('Doplnit CZ + EN mutaci', 'Generate CS + EN editions')
                        : t('Přepřeložit AI (CZ + EN)', 'Re-translate (CS + EN)')}
                  </span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                {isSafeHttpUrl(snapshot.sourceUrl) ? (
                  <a
                    href={snapshot.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-[#1D4ED8] hover:underline font-mono truncate max-w-md"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{snapshot.sourceUrl}</span>
                  </a>
                ) : (
                  <span className="text-xs font-mono text-slate-500 truncate">
                    {snapshot.sourceUrl}
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => {
                    downloadAuthenticatedFile(
                      `/api/archives/${encodeURIComponent(snapshot.id)}/download?lang=${encodeURIComponent(activeVariant)}`,
                      activeFileName || snapshot.fileName,
                    ).catch((err) =>
                      setError(
                        err instanceof Error
                          ? err.message
                          : t('Stažení archivu selhalo.', 'Archive download failed.'),
                      ),
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {t('Stáhnout', 'Download')} ({activeVariant.toUpperCase()})
                  </span>
                </button>
              </div>

              <div>
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-2">
                  <FileText className="w-3.5 h-3.5 text-slate-400" />
                  <span>
                    {t('Uložený obsah zdroje', 'Stored source content')} ({activeFileName || snapshot.fileName})
                  </span>
                </div>
                <pre className="p-4 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-800 whitespace-pre-wrap break-words leading-relaxed max-h-[54vh] overflow-y-auto">
                  {content}
                </pre>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
