import { validateSafePublicUrl } from './archiver.ts';

export type SearchEngineId = 'duckduckgo' | 'bing' | 'seznam' | 'mojeek' | 'ecosia';

export interface ExternalSearchHit {
  title: string;
  url: string;
  host: string;
  snippet: string;
  engine: SearchEngineId;
}

export interface VerifiedCandidateSite {
  url: string;
  host: string;
  title: string;
  snippet: string;
  engines: SearchEngineId[];
  httpStatus: number;
  pageTitle: string;
  metaDescription: string;
  textSample: string;
  looksLikeFulfillment: boolean;
}

export interface MultiEngineSearchReport {
  query: string;
  enginesQueried: SearchEngineId[];
  enginesSucceeded: SearchEngineId[];
  totalHits: number;
  uniqueDomains: number;
  hits: ExternalSearchHit[];
  verifiedCandidates: VerifiedCandidateSite[];
}

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Domains that are search engines, social networks, generic encyclopedias, or marketplaces (not standalone 3PL websites)
const EXCLUDED_PROVIDER_HOSTS = new Set([
  'google.com',
  'www.google.com',
  'bing.com',
  'www.bing.com',
  'duckduckgo.com',
  'html.duckduckgo.com',
  'search.seznam.cz',
  'seznam.cz',
  'www.seznam.cz',
  'mojeek.com',
  'www.mojeek.com',
  'ecosia.org',
  'www.ecosia.org',
  'wikipedia.org',
  'en.wikipedia.org',
  'cs.wikipedia.org',
  'de.wikipedia.org',
  'fr.wikipedia.org',
  'pl.wikipedia.org',
  'nl.wikipedia.org',
  'youtube.com',
  'www.youtube.com',
  'facebook.com',
  'www.facebook.com',
  'instagram.com',
  'www.instagram.com',
  'linkedin.com',
  'www.linkedin.com',
  'x.com',
  'twitter.com',
  'tiktok.com',
  'reddit.com',
  'www.reddit.com',
  'trustpilot.com',
  'www.trustpilot.com',
  'g2.com',
  'www.g2.com',
  'capterra.com',
  'www.capterra.com',
  'clutch.co',
  'amazon.com',
  'www.amazon.com',
  'amazon.de',
  'www.amazon.de',
  'shopify.com',
  'www.shopify.com',
  'medium.com',
  'forbes.com',
  'statista.com',
  'zhihu.com',
  'quora.com',
]);

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '));
}

function normalizeCandidateUrl(rawUrl: string): { url: string; host: string } | null {
  let candidate = decodeHtmlEntities(rawUrl).trim();
  if (!candidate) return null;

  // Unwrap DuckDuckGo redirect URLs (//duckduckgo.com/l/?uddg=...)
  if (candidate.startsWith('//')) {
    candidate = `https:${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.hostname.includes('duckduckgo.com') && parsed.searchParams.get('uddg')) {
      candidate = decodeURIComponent(parsed.searchParams.get('uddg') || '');
    } else if (parsed.hostname.includes('bing.com') && parsed.pathname.startsWith('/ck/')) {
      const uParam = parsed.searchParams.get('u');
      if (uParam && uParam.startsWith('a1')) {
        const decoded = Buffer.from(uParam.slice(2), 'base64').toString('utf8');
        if (/^https?:\/\//i.test(decoded)) {
          candidate = decoded;
        }
      }
    }
  } catch {
    return null;
  }

  try {
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    // Strip tracking params
    u.hash = '';
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid']) {
      u.searchParams.delete(key);
    }
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (!host || !host.includes('.')) return null;
    return { url: u.toString(), host };
  } catch {
    return null;
  }
}

export function isExcludedProviderHost(host: string): boolean {
  const clean = host.toLowerCase().replace(/^www\./, '');
  if (EXCLUDED_PROVIDER_HOSTS.has(clean) || EXCLUDED_PROVIDER_HOSTS.has(`www.${clean}`)) {
    return true;
  }
  for (const blocked of EXCLUDED_PROVIDER_HOSTS) {
    const root = blocked.replace(/^www\./, '');
    if (clean === root || clean.endsWith(`.${root}`)) {
      return true;
    }
  }
  return false;
}

async function fetchSearchHtml(url: string, acceptLanguage: string): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': acceptLanguage,
      },
    });
    if (!res.ok) return null;
    const text = await res.text();
    return text.slice(0, 300_000);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function queryDuckDuckGo(query: string, acceptLang: string): Promise<ExternalSearchHit[]> {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const html = await fetchSearchHtml(url, acceptLang);
  if (!html) return [];

  const hits: ExternalSearchHit[] = [];
  // Match result anchors + optional snippets
  const blockRegex = /<div[^>]*class="[^"]*result__body[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(html)) !== null && hits.length < 15) {
    const block = match[1];
    const linkMatch = block.match(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) continue;
    const norm = normalizeCandidateUrl(linkMatch[1]);
    if (!norm) continue;
    const snippetMatch = block.match(/<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    hits.push({
      title: stripTags(linkMatch[2]).slice(0, 200),
      url: norm.url,
      host: norm.host,
      snippet: stripTags(snippetMatch?.[1] || snippetMatch?.[2] || '').slice(0, 320),
      engine: 'duckduckgo',
    });
  }

  // Fallback anchor extraction if DDG markup variant differs
  if (hits.length === 0) {
    const anchorRegex = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    while ((match = anchorRegex.exec(html)) !== null && hits.length < 15) {
      const norm = normalizeCandidateUrl(match[1]);
      if (!norm) continue;
      hits.push({
        title: stripTags(match[2]).slice(0, 200),
        url: norm.url,
        host: norm.host,
        snippet: '',
        engine: 'duckduckgo',
      });
    }
  }
  return hits;
}

async function queryBing(query: string, acceptLang: string): Promise<ExternalSearchHit[]> {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&count=15`;
  const html = await fetchSearchHtml(url, acceptLang);
  if (!html) return [];

  const hits: ExternalSearchHit[] = [];
  const itemRegex = /<li[^>]*class="[^"]*b_algo[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(html)) !== null && hits.length < 15) {
    const block = match[1];
    const linkMatch = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) continue;
    const norm = normalizeCandidateUrl(linkMatch[1]);
    if (!norm) continue;
    const snippetMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    hits.push({
      title: stripTags(linkMatch[2]).slice(0, 200),
      url: norm.url,
      host: norm.host,
      snippet: stripTags(snippetMatch?.[1] || '').slice(0, 320),
      engine: 'bing',
    });
  }
  return hits;
}

async function querySeznam(query: string): Promise<ExternalSearchHit[]> {
  const url = `https://search.seznam.cz/?q=${encodeURIComponent(query)}`;
  const html = await fetchSearchHtml(url, 'cs-CZ,cs;q=0.9,sk;q=0.8,en;q=0.5');
  if (!html) return [];

  const hits: ExternalSearchHit[] = [];
  // Extract organic outbound links from Seznam search results
  const linkRegex = /<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(html)) !== null && hits.length < 15) {
    const norm = normalizeCandidateUrl(match[1]);
    if (!norm) continue;
    if (norm.host.endsWith('seznam.cz') || norm.host.endsWith('szn.cz') || norm.host.endsWith('firmy.cz')) {
      continue;
    }
    const title = stripTags(match[2]).slice(0, 200);
    if (title.length < 6 || seen.has(norm.host)) continue;
    seen.add(norm.host);
    hits.push({
      title,
      url: norm.url,
      host: norm.host,
      snippet: '',
      engine: 'seznam',
    });
  }
  return hits;
}

async function queryMojeek(query: string, acceptLang: string): Promise<ExternalSearchHit[]> {
  const url = `https://www.mojeek.com/search?q=${encodeURIComponent(query)}`;
  const html = await fetchSearchHtml(url, acceptLang);
  if (!html) return [];

  const hits: ExternalSearchHit[] = [];
  const itemRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(html)) !== null && hits.length < 12) {
    const block = match[1];
    if (!block.includes('class="title"') && !block.includes('class="ob"')) continue;
    const linkMatch = block.match(/<a[^>]*class="[^"]*(?:title|ob)[^"]*"[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) continue;
    const norm = normalizeCandidateUrl(linkMatch[1]);
    if (!norm) continue;
    const snippetMatch = block.match(/<p[^>]*class="[^"]*s[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
    hits.push({
      title: stripTags(linkMatch[2]).slice(0, 200),
      url: norm.url,
      host: norm.host,
      snippet: stripTags(snippetMatch?.[1] || '').slice(0, 320),
      engine: 'mojeek',
    });
  }
  return hits;
}

async function queryEcosia(query: string, acceptLang: string): Promise<ExternalSearchHit[]> {
  const url = `https://www.ecosia.org/search?q=${encodeURIComponent(query)}`;
  const html = await fetchSearchHtml(url, acceptLang);
  if (!html) return [];

  const hits: ExternalSearchHit[] = [];
  const linkRegex = /<a[^>]*data-test-id="result-link"[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(html)) !== null && hits.length < 12) {
    const norm = normalizeCandidateUrl(match[1]);
    if (!norm) continue;
    hits.push({
      title: stripTags(match[2]).slice(0, 200),
      url: norm.url,
      host: norm.host,
      snippet: '',
      engine: 'ecosia',
    });
  }
  return hits;
}

function resolveAcceptLanguage(lang: string): string {
  const upper = lang.toUpperCase();
  if (upper.includes('CS') || upper.includes('SK')) return 'cs-CZ,cs;q=0.9,sk;q=0.8,en;q=0.6';
  if (upper.includes('DE')) return 'de-DE,de;q=0.9,en;q=0.6';
  if (upper.includes('PL')) return 'pl-PL,pl;q=0.9,en;q=0.6';
  if (upper.includes('NL')) return 'nl-NL,nl;q=0.9,en;q=0.6';
  if (upper.includes('FR')) return 'fr-FR,fr;q=0.9,en;q=0.6';
  if (upper.includes('IT')) return 'it-IT,it;q=0.9,en;q=0.6';
  if (upper.includes('ES') || upper.includes('PT')) return 'es-ES,es;q=0.9,pt;q=0.7,en;q=0.6';
  if (upper.includes('SV') || upper.includes('SE') || upper.includes('DA') || upper.includes('NO')) {
    return 'sv-SE,sv;q=0.9,da;q=0.7,en;q=0.6';
  }
  if (upper.includes('HU') || upper.includes('RO')) return 'hu-HU,hu;q=0.8,ro-RO;q=0.8,en;q=0.6';
  return 'en-GB,en;q=0.9,de;q=0.6';
}

const FULFILLMENT_SIGNAL_REGEX =
  /fulfil+ment|3pl|pick\s*(?:&|and)\s*pack|warehous|skladov|kompletac|lagerlogistik|logistique|magazzino|magazyn|log[ií]stica|rakt[aá]r|e-?commerce\s+logist|order\s+fulfil|versandlogistik|expedic|balen[ií]\s+objedn/i;

async function verifyCandidateWebsite(
  url: string,
  host: string,
  title: string,
  snippet: string,
  engines: SearchEngineId[],
  acceptLang: string,
): Promise<VerifiedCandidateSite | null> {
  // Enforce SSRF protection before fetching any candidate URL discovered on the web
  try {
    await validateSafePublicUrl(url);
  } catch {
    return null;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': acceptLang,
      },
    });
    if (res.status >= 400) return null;

    const finalUrl = res.url || url;
    try {
      await validateSafePublicUrl(finalUrl);
    } catch {
      return null;
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('html') && !contentType.includes('text')) return null;

    const html = (await res.text()).slice(0, 180_000);
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const pageTitle = stripTags(titleMatch?.[1] || title).slice(0, 200);

    const metaMatch =
      html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']/i);
    const metaDescription = decodeHtmlEntities(metaMatch?.[1] || '').slice(0, 320);

    const cleanedBody = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 1200);

    const combinedSignals = `${pageTitle} ${metaDescription} ${snippet} ${cleanedBody}`;
    const looksLikeFulfillment = FULFILLMENT_SIGNAL_REGEX.test(combinedSignals);

    return {
      url: finalUrl,
      host,
      title,
      snippet,
      engines,
      httpStatus: res.status,
      pageTitle,
      metaDescription,
      textSample: cleanedBody.slice(0, 700),
      looksLikeFulfillment,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Queries multiple non-Google search engines (DuckDuckGo, Bing, Seznam, Mojeek, Ecosia) in parallel,
 * deduplicates discovered domains, and live-verifies top candidate websites for real fulfillment signals.
 */
export async function searchMultipleEnginesAndVerify(options: {
  query: string;
  language: string;
  region: string;
  knownHosts?: Set<string>;
  maxVerify?: number;
}): Promise<MultiEngineSearchReport> {
  const acceptLang = resolveAcceptLanguage(options.language);
  const isCzSk =
    /CS|SK|CZ/i.test(options.language) || /CZ|SK|Česko|Slovensko|CEE/i.test(options.region);

  // Strip site: operators for non-Google engines when appropriate, keeping clean keywords
  const cleanQuery = options.query.replace(/\s+/g, ' ').trim();

  const engineTasks: Array<{ id: SearchEngineId; run: () => Promise<ExternalSearchHit[]> }> = [
    { id: 'duckduckgo', run: () => queryDuckDuckGo(cleanQuery, acceptLang) },
    { id: 'bing', run: () => queryBing(cleanQuery, acceptLang) },
    { id: 'mojeek', run: () => queryMojeek(cleanQuery, acceptLang) },
    { id: 'ecosia', run: () => queryEcosia(cleanQuery, acceptLang) },
  ];
  if (isCzSk) {
    engineTasks.unshift({ id: 'seznam', run: () => querySeznam(cleanQuery) });
  }

  const settled = await Promise.allSettled(engineTasks.map((t) => t.run()));
  const enginesQueried = engineTasks.map((t) => t.id);
  const enginesSucceeded: SearchEngineId[] = [];
  const allHits: ExternalSearchHit[] = [];

  settled.forEach((res, idx) => {
    if (res.status === 'fulfilled' && res.value.length > 0) {
      enginesSucceeded.push(engineTasks[idx].id);
      allHits.push(...res.value);
    }
  });

  // Group by normalized domain and score domains that appear across multiple engines
  const byHost = new Map<
    string,
    { hit: ExternalSearchHit; engines: Set<SearchEngineId> }
  >();
  for (const hit of allHits) {
    if (isExcludedProviderHost(hit.host)) continue;
    const existing = byHost.get(hit.host);
    if (!existing) {
      byHost.set(hit.host, { hit, engines: new Set([hit.engine]) });
    } else {
      existing.engines.add(hit.engine);
      if (!existing.hit.snippet && hit.snippet) {
        existing.hit = hit;
      }
    }
  }

  const knownHosts = options.knownHosts || new Set<string>();
  const rankedCandidates = Array.from(byHost.values())
    .filter((entry) => !knownHosts.has(entry.hit.host))
    .sort((a, b) => {
      const aSignal = FULFILLMENT_SIGNAL_REGEX.test(`${a.hit.title} ${a.hit.snippet} ${a.hit.host}`) ? 2 : 0;
      const bSignal = FULFILLMENT_SIGNAL_REGEX.test(`${b.hit.title} ${b.hit.snippet} ${b.hit.host}`) ? 2 : 0;
      return b.engines.size + bSignal - (a.engines.size + aSignal);
    });

  const maxVerify = Math.min(10, Math.max(3, options.maxVerify ?? 6));
  const toVerify = rankedCandidates.slice(0, maxVerify);

  const verifiedRaw = await Promise.all(
    toVerify.map((entry) =>
      verifyCandidateWebsite(
        entry.hit.url,
        entry.hit.host,
        entry.hit.title,
        entry.hit.snippet,
        Array.from(entry.engines),
        acceptLang,
      ),
    ),
  );

  const verifiedCandidates = verifiedRaw
    .filter((v): v is VerifiedCandidateSite => v !== null)
    .sort((a, b) => Number(b.looksLikeFulfillment) - Number(a.looksLikeFulfillment));

  return {
    query: cleanQuery,
    enginesQueried,
    enginesSucceeded,
    totalHits: allHits.length,
    uniqueDomains: byHost.size,
    hits: allHits,
    verifiedCandidates,
  };
}
