import { useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import type { DashboardPayload, NewsCategory, NewsItem } from '../types/fulfillment';
import { useI18n } from '../i18n/I18nContext';
import { newsCategoryColor, newsCategoryLabel } from '../utils/format';
import { SourceProvenance } from './SourceProvenance';

interface NewsViewProps {
  data: DashboardPayload;
  onOpenArchive: (archiveId: string) => void;
  onSelectProvider: (providerId: string) => void;
  onRunAgentTopic: (topic: string) => Promise<void>;
  syncing: boolean;
}

type ReadingEdition = 'app' | 'cs' | 'en' | 'original';

export function NewsView({
  data,
  onOpenArchive,
  onSelectProvider,
  onRunAgentTopic,
  syncing,
}: NewsViewProps) {
  const { lang, t } = useI18n();
  const [category, setCategory] = useState<'all' | NewsCategory>('all');
  const [langFilter, setLangFilter] = useState<'all' | 'intl' | 'czsk'>('all');
  const [readingEdition, setReadingEdition] = useState<ReadingEdition>('app');
  const [search, setSearch] = useState('');
  const [customTopic, setCustomTopic] = useState('');

  const categories: Array<{ id: 'all' | NewsCategory; label: string }> = [
    { id: 'all', label: t('Všechny zprávy', 'All news') },
    { id: 'robotizace', label: t('Robotizace', 'Robotics') },
    { id: 'vyrocni_zpravy', label: t('Výroční zprávy', 'Annual Reports') },
    { id: 'konference', label: t('Konference', 'Conferences') },
    { id: 'expanze', label: t('Expanze a trh', 'Expansion & Market') },
  ];

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: data.news.length };
    for (const n of data.news) {
      map[n.category] = (map[n.category] || 0) + 1;
    }
    return map;
  }, [data.news]);

  const archiveMap = useMemo(
    () => new Map(data.archives.map((a) => [a.id, a])),
    [data.archives],
  );

  const resolveArticleText = (item: NewsItem) => {
    const effective = readingEdition === 'app' ? lang : readingEdition;
    if (effective === 'original') {
      const origLang = (item.language || 'EN').toUpperCase();
      return {
        title: item.titleOriginal || (origLang === 'EN' ? item.titleEn || item.title : item.title),
        summary:
          item.summaryOriginal || (origLang === 'EN' ? item.summaryEn || item.summary : item.summary),
        facts:
          origLang === 'EN' && item.keyFactsEn && item.keyFactsEn.length > 0
            ? item.keyFactsEn
            : item.keyFacts,
      };
    }
    if (effective === 'en') {
      return {
        title: item.titleEn || item.title,
        summary: item.summaryEn || item.summary,
        facts: item.keyFactsEn && item.keyFactsEn.length > 0 ? item.keyFactsEn : item.keyFacts,
      };
    }
    return {
      title: item.title,
      summary: item.summary,
      facts: item.keyFacts,
    };
  };

  const filtered = useMemo(() => {
    return data.news.filter((n) => {
      if (category !== 'all' && n.category !== category) return false;
      if (langFilter !== 'all') {
        const srcLang = (n.language || 'CS').toUpperCase();
        const isCzSk = srcLang.includes('CS') || srcLang.includes('SK');
        if (langFilter === 'czsk' && !isCzSk) return false;
        if (
          langFilter === 'intl' &&
          isCzSk &&
          !srcLang.includes('EN') &&
          !srcLang.includes('DE') &&
          !srcLang.includes('FR')
        ) {
          return false;
        }
      }
      if (search.trim()) {
        const q = search.toLowerCase();
        const match =
          n.title.toLowerCase().includes(q) ||
          (n.titleEn || '').toLowerCase().includes(q) ||
          (n.titleOriginal || '').toLowerCase().includes(q) ||
          n.summary.toLowerCase().includes(q) ||
          (n.summaryEn || '').toLowerCase().includes(q) ||
          n.providerName.toLowerCase().includes(q) ||
          n.sourceName.toLowerCase().includes(q) ||
          (n.language || '').toLowerCase().includes(q) ||
          n.keyFacts.some((f) => f.toLowerCase().includes(q)) ||
          (n.keyFactsEn || []).some((f) => f.toLowerCase().includes(q));
        if (!match) return false;
      }
      return true;
    });
  }, [data.news, category, langFilter, search]);

  const handleTopicSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onRunAgentTopic(customTopic.trim());
    setCustomTopic('');
  };

  return (
    <div className="space-y-6">
      {/* Live Agentic News Collector Bar */}
      <form
        onSubmit={handleTopicSubmit}
        className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center gap-3"
      >
        <div className="flex-1">
          <label className="block text-xs font-semibold text-slate-800 mb-1">
            {t(
              'Agentický vícejazyčný sběr zpráv z celého světa (EN, DE, FR, NL, PL, CS — každý článek se archivuje v originále, češtině i angličtině)',
              'Agentic multilingual news collector (EN, DE, FR, NL, PL, CS — every article is archived in Original, Czech, and English)',
            )}
          </label>
          <input
            type="text"
            value={customTopic}
            onChange={(e) => setCustomTopic(e.target.value)}
            placeholder={t(
              'Volitelné téma (např. LogiMAT 2026 robotics, DELIVER Europe Amsterdam, Arvato AutoStore, ShipBob Europe)...',
              'Optional topic (e.g. LogiMAT 2026 robotics, DELIVER Europe Amsterdam, Arvato AutoStore, ShipBob Europe)...',
            )}
            className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-[#1D4ED8]"
          />
        </div>
        <button
          type="submit"
          disabled={syncing}
          className="md:self-end inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          <span>
            {syncing
              ? t('Agent sbírá zprávy...', 'Collecting news...')
              : t('Spustit sběr zpráv', 'Collect news')}
          </span>
        </button>
      </form>

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                category === cat.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {cat.label}{' '}
              <span className="font-mono tabular-nums text-slate-400 ml-0.5">
                {counts[cat.id] || 0}
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={readingEdition}
            onChange={(e) => setReadingEdition(e.target.value as ReadingEdition)}
            className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            aria-label={t('Jazyk čtení článků', 'Article reading language')}
          >
            <option value="app">
              {t('Zobrazit: Dle jazyka aplikace', 'Read: App language')}
            </option>
            <option value="cs">{t('Zobrazit: Čeština (CS)', 'Read: Czech (CS)')}</option>
            <option value="en">{t('Zobrazit: Angličtina (EN)', 'Read: English (EN)')}</option>
            <option value="original">{t('Zobrazit: Originál článku', 'Read: Original language')}</option>
          </select>

          <select
            value={langFilter}
            onChange={(e) => setLangFilter(e.target.value as 'all' | 'intl' | 'czsk')}
            className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="all">{t('Všechny jazyky zdrojů', 'All source languages')}</option>
            <option value="intl">
              {t('Mezinárodní (EN / DE / FR / Global)', 'International (EN / DE / FR / Global)')}
            </option>
            <option value="czsk">{t('České a slovenské (CS / SK)', 'Czech & Slovak (CS / SK)')}</option>
          </select>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Filtrovat ve zprávách...', 'Filter articles...')}
              className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md w-52 focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>
        </div>
      </div>

      {/* News List */}
      <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
        {filtered.length === 0 && (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            {t(
              'Žádné zprávy neodpovídají zvolenému filtru. Zkuste spustit agentický sběr výše.',
              'No articles match the selected filter. Run the agent collector above.',
            )}
          </div>
        )}
        {filtered.map((item) => {
          const text = resolveArticleText(item);
          const snap = item.archiveId ? archiveMap.get(item.archiveId) : undefined;
          const storedEditions = [
            snap?.variants?.cs ? 'CS' : null,
            snap?.variants?.en ? 'EN' : null,
            snap?.variants?.original ? `${snap.variants.original.language}` : item.language || null,
          ]
            .filter(Boolean)
            .filter((v, i, arr) => arr.indexOf(v) === i);

          return (
            <article key={item.id} className="px-6 py-5 space-y-2.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span className={`font-semibold ${newsCategoryColor(item.category)}`}>
                  {newsCategoryLabel(item.category, lang)}
                </span>
                <span className="text-slate-300" aria-hidden="true">·</span>
                {item.providerId ? (
                  <button
                    type="button"
                    onClick={() => onSelectProvider(item.providerId!)}
                    className="font-medium text-slate-800 hover:text-[#1D4ED8] cursor-pointer"
                  >
                    {item.providerName}
                  </button>
                ) : (
                  <span className="font-medium text-slate-800">{item.providerName}</span>
                )}
                {item.language && (
                  <>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {t('Originál', 'Orig')} {item.language}
                    </span>
                  </>
                )}
                {storedEditions.length > 0 && (
                  <>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="font-mono text-[11px] text-[#0F766E]">
                      {t('Archiv', 'Archived')}: {storedEditions.join(' / ')}
                    </span>
                  </>
                )}
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-500">
                  {t('Publikováno', 'Published')} {item.publishedDate}
                </span>
              </div>

              <h3 className="text-base font-semibold text-slate-900 leading-snug">
                {text.title}
              </h3>

              <p className="text-sm text-slate-700 leading-relaxed max-w-4xl">
                {text.summary}
              </p>

              {text.facts.length > 0 && (
                <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600 pt-0.5">
                  {text.facts.map((fact, idx) => (
                    <li key={idx} className="inline-flex items-baseline gap-1.5">
                      <span className="text-slate-400">–</span>
                      <span>{fact}</span>
                    </li>
                  ))}
                </ul>
              )}

              <div className="pt-1">
                <SourceProvenance
                  sourceUrl={item.sourceUrl}
                  sourceName={item.sourceName}
                  archiveId={item.archiveId}
                  updatedAt={item.updatedAt}
                  onOpenArchive={onOpenArchive}
                />
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
