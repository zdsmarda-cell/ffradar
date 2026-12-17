import { Archive, Download, ExternalLink } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { downloadAuthenticatedFile } from '../utils/api';
import { formatDateCz, isSafeHttpUrl } from '../utils/format';

interface SourceProvenanceProps {
  sourceUrl: string;
  sourceName?: string;
  archiveId: string | null;
  updatedAt: string;
  onOpenArchive: (archiveId: string) => void;
  compact?: boolean;
}

export function SourceProvenance({
  sourceUrl,
  sourceName,
  archiveId,
  updatedAt,
  onOpenArchive,
  compact = false,
}: SourceProvenanceProps) {
  const { lang, t } = useI18n();
  const isInternalApi = sourceUrl.startsWith('/api/');
  const safeUrl = !isInternalApi && isSafeHttpUrl(sourceUrl) ? sourceUrl : null;
  const label =
    sourceName ||
    (isInternalApi
      ? t('PDF report', 'PDF report')
      : safeUrl
        ? new URL(safeUrl).hostname.replace(/^www\./, '')
        : t('Zdroj', 'Source'));

  return (
    <div
      className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-500 ${
        compact ? 'text-[11px]' : 'text-xs'
      }`}
    >
      <span className="font-mono tabular-nums text-slate-500">
        {formatDateCz(updatedAt, lang)}
      </span>
      <span aria-hidden="true">·</span>
      {isInternalApi ? (
        <button
          type="button"
          onClick={() => {
            downloadAuthenticatedFile(sourceUrl, 'fulfillradar_report.pdf').catch(() => {});
          }}
          className="inline-flex items-center gap-1 text-slate-600 hover:text-[#1D4ED8] hover:underline transition-colors max-w-[200px] truncate cursor-pointer"
          title={sourceUrl}
        >
          <span className="truncate">{label}</span>
          <Download className="w-3 h-3 shrink-0" />
        </button>
      ) : safeUrl ? (
        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-slate-600 hover:text-[#1D4ED8] hover:underline transition-colors max-w-[200px] truncate"
          title={safeUrl}
        >
          <span className="truncate">{label}</span>
          <ExternalLink className="w-3 h-3 shrink-0" />
        </a>
      ) : (
        <span className="text-slate-500 truncate max-w-[180px]">{label}</span>
      )}
      {archiveId && (
        <>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => onOpenArchive(archiveId)}
            className="inline-flex items-center gap-1 text-[#1D4ED8] hover:text-[#1E40AF] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Archive className="w-3 h-3" />
            <span>{t('Archiv', 'Archive')}</span>
          </button>
        </>
      )}
    </div>
  );
}
