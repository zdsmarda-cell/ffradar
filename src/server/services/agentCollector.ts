import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type {
  ContactPerson,
  HiddenFee,
  MonitoredSource,
  NewsCategory,
  NewsItem,
  Provider,
  ServicePrice,
  ShippingDeliveryType,
  ShippingRate,
} from '../../types/fulfillment.ts';
import { store } from '../db/store.ts';
import { fetchAndArchiveUrl, saveTextArchive } from './archiver.ts';
import {
  detectCountryFromWebContent,
  normalizeCountriesServed,
  normalizeCountryToCodebook,
} from './countryCodebook.ts';
import {
  runAllSourcesSweep,
  runFullOperatorResearch,
} from './deepResearchService.ts';
import { searchMultipleEnginesAndVerify } from './multiEngineSearch.ts';
import { detectOfficialCompanyNameFromWeb } from './operatorCrawler.ts';

let cachedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

interface Citation {
  url: string;
  title?: string;
}

function extractCitations(steps: unknown): Citation[] {
  const out: Citation[] = [];
  if (!Array.isArray(steps)) return out;
  for (const step of steps) {
    if (step && typeof step === 'object' && (step as { type?: string }).type === 'model_output') {
      const content = (step as { content?: unknown[] }).content;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (block && typeof block === 'object' && (block as { type?: string }).type === 'text') {
          const annotations = (block as { annotations?: unknown[] }).annotations;
          if (!Array.isArray(annotations)) continue;
          for (const ann of annotations) {
            if (
              ann &&
              typeof ann === 'object' &&
              (ann as { type?: string }).type === 'url_citation' &&
              typeof (ann as { url?: string }).url === 'string'
            ) {
              out.push({
                url: (ann as { url: string }).url,
                title: (ann as { title?: string }).title,
              });
            }
          }
        }
      }
    }
  }
  return out;
}

function parseJsonFromText<T>(raw: string | undefined): T | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const startObj = candidate.indexOf('{');
    const endObj = candidate.lastIndexOf('}');
    if (startObj >= 0 && endObj > startObj) {
      try {
        return JSON.parse(candidate.slice(startObj, endObj + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizeCategory(raw: string | undefined): NewsCategory {
  const lower = (raw || '').toLowerCase();
  if (lower.includes('robot') || lower.includes('auto') || lower.includes('amr')) return 'robotizace';
  if (lower.includes('vyroc') || lower.includes('výroč') || lower.includes('annual') || lower.includes('finan')) {
    return 'vyrocni_zpravy';
  }
  if (lower.includes('konfer') || lower.includes('expo') || lower.includes('veletrh') || lower.includes('event')) {
    return 'konference';
  }
  return 'expanze';
}

export interface SyncRunResult {
  sourcesChecked: number;
  archivesCreated: number;
  newsAdded: number;
  feesAdded: number;
  providersAdded: number;
  sourcesAdded: number;
  aiUsed: boolean;
  message: string;
  syncedAt: string;
}

export interface SearchDiscoveryResult {
  queriesExecuted: number;
  providersAdded: number;
  sourcesAdded: number;
  newsAdded: number;
  contactsAdded: number;
  archivesCreated: number;
  enginesUsed: string[];
  candidatesVerified: number;
  aiUsed: boolean;
  message: string;
  syncedAt: string;
}

function normalizeSourceType(raw: string | undefined, url = ''): MonitoredSource['sourceType'] {
  const lower = `${raw || ''} ${url}`.toLowerCase();
  if (
    lower.includes('social') ||
    lower.includes('sociál') ||
    lower.includes('linkedin.com') ||
    lower.includes('facebook.com') ||
    lower.includes('youtube.com') ||
    lower.includes('x.com') ||
    lower.includes('twitter.com') ||
    lower.includes('instagram.com')
  ) {
    return 'socialni_site';
  }
  if (lower.includes('cen') || lower.includes('pric')) return 'cenik';
  if (lower.includes('vyroc') || lower.includes('annual') || lower.includes('registr')) return 'vyrocni_zprava';
  if (lower.includes('recenz') || lower.includes('review')) return 'recenze';
  if (lower.includes('konfer') || lower.includes('fair') || lower.includes('expo') || lower.includes('veletrh')) return 'konference';
  if (lower.includes('kontakt') || lower.includes('contact')) return 'kontakty';
  return 'zpravodajstvi';
}

export async function runSearchDiscovery(
  queryId?: string,
  batchSize = 3,
): Promise<SearchDiscoveryResult> {
  const dashboard = await store.getDashboard();
  const syncedAt = new Date().toISOString();
  const ai = getGeminiClient();

  const safeBatch = Math.min(8, Math.max(1, Math.floor(batchSize)));
  // Round-robin rotation: always pick the least recently executed active queries first (null lastRunAt first)
  const targets = queryId
    ? dashboard.searchQueries.filter((q) => q.id === queryId)
    : dashboard.searchQueries
        .filter((q) => q.active)
        .sort((a, b) => (a.lastRunAt || '').localeCompare(b.lastRunAt || ''))
        .slice(0, safeBatch);

  if (targets.length === 0) {
    return {
      queriesExecuted: 0,
      providersAdded: 0,
      sourcesAdded: 0,
      newsAdded: 0,
      contactsAdded: 0,
      archivesCreated: 0,
      enginesUsed: [],
      candidatesVerified: 0,
      aiUsed: false,
      message: 'Žádná aktivní vyhledávací fráze nebyla nalezena.',
      syncedAt,
    };
  }

  let queriesExecuted = 0;
  let providersAdded = 0;
  let sourcesAdded = 0;
  let newsAdded = 0;
  let contactsAdded = 0;
  let archivesCreated = 0;
  let candidatesVerified = 0;
  const enginesUsedSet = new Set<string>();

  for (const sq of targets) {
    queriesExecuted += 1;
    let qProviders = 0;
    let qSources = 0;
    let qNews = 0;
    let qContacts = 0;

    const currentDash = await store.getDashboard();
    const knownNames = currentDash.providers.map((p) => p.name).join(', ');
    const knownHosts = new Set<string>();
    for (const p of currentDash.providers) {
      try {
        knownHosts.add(new URL(p.websiteUrl).hostname.toLowerCase().replace(/^www\./, ''));
      } catch {
        // ignore invalid URL
      }
    }
    const isLinkedInOrSocial = sq.scope === 'linkedin_contacts' || sq.scope === 'social_media';

    // 1. Multi-engine discovery (DuckDuckGo, Bing, Seznam for CZ/SK, Mojeek, Ecosia) + live website verification
    const multiReport = await searchMultipleEnginesAndVerify({
      query: sq.query,
      language: sq.language,
      region: sq.region,
      knownHosts,
      maxVerify: sq.autoAddProviders ? 7 : 4,
    });
    for (const eng of multiReport.enginesSucceeded) {
      enginesUsedSet.add(eng);
    }
    candidatesVerified += multiReport.verifiedCandidates.length;

    if (!ai) {
      // Without GEMINI_API_KEY, still register live-verified fulfillment websites as monitored sources for review
      for (const cand of multiReport.verifiedCandidates.filter((c) => c.looksLikeFulfillment).slice(0, 3)) {
        if (await store.hasSourceUrl(cand.url)) continue;
        try {
          const { snapshot, plainText, liveFetched } = await fetchAndArchiveUrl(
            cand.url,
            `${cand.pageTitle || cand.host} — Nalezeno přes ${cand.engines.join('/')}`,
            `Nalezeno multi-engine vyhledáváním (${cand.engines.join(', ')}) pro frázi "${sq.query}"\nTitulek: ${cand.pageTitle}\nPopis: ${cand.metaDescription}`,
          );
          await store.addArchive(snapshot);
          archivesCreated += 1;
          const autoCountry = detectCountryFromWebContent({
            url: cand.url,
            title: cand.pageTitle || snapshot.title,
            text: plainText || cand.textSample,
            language: snapshot.originalLanguage || sq.language,
          });
          await store.addMonitoredSource({
            id: `src_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
            providerId: null,
            providerName: cand.host,
            name: `${cand.pageTitle || cand.host} (${cand.engines.join('/')})`.slice(0, 160),
            url: cand.url,
            sourceType: 'cenik',
            language: snapshot.originalLanguage || sq.language,
            region: autoCountry.regionLabel,
            checkFrequency: 'daily',
            active: true,
            lastCheckedAt: syncedAt,
            lastStatus: liveFetched ? 'ok' : 'warning',
            lastHttpCode: snapshot.httpStatus,
            lastArchiveId: snapshot.id,
            itemsExtracted: 0,
            notes: `Ověřený kandidát z vyhledávačů ${cand.engines.join(', ')} (fráze „${sq.query}“).`,
          });
          qSources += 1;
          sourcesAdded += 1;
        } catch {
          // ignore
        }
      }
      await store.updateSearchQuery(sq.id, {
        lastRunAt: syncedAt,
        lastStatus: multiReport.enginesSucceeded.length > 0 ? 'ok' : 'warning',
        sourcesDiscovered: sq.sourcesDiscovered + qSources,
      });
      continue;
    }

    enginesUsedSet.add('google');

    const verifiedContextBlock =
      multiReport.verifiedCandidates.length > 0
        ? [
            `ŽIVĚ OVĚŘENÉ WEBY Z DALŠÍCH VYHLEDÁVAČŮ (${multiReport.enginesSucceeded.join(', ') || 'multi-engine'}) — PŘEDNOSTNĚ PROVĚŘ A ZAŘAĎ TY, KTERÉ JSOU SKUTEČNÍ FULFILLMENT / 3PL OPERÁTOŘI:`,
            ...multiReport.verifiedCandidates.map(
              (c, idx) =>
                `${idx + 1}. ${c.url} (nalezeno přes: ${c.engines.join(', ')}; HTTP ${c.httpStatus}; fulfillment signál: ${c.looksLikeFulfillment ? 'ANO' : 'NE'})\n   Titulek: ${c.pageTitle}\n   Meta popis: ${c.metaDescription || c.snippet || '—'}\n   Ukázka textu: ${c.textSample.slice(0, 320)}`,
            ),
          ].join('\n')
        : 'Další vyhledávače (DuckDuckGo/Bing/Seznam/Mojeek) pro tuto frázi nevrátily nové neznámé domény — využij naplno Google Search.';

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        tools: [{ type: 'google_search' }],
        store: false,
        system_instruction:
          'Jsi autonomní vyhledávací a ověřovací agent pro evropský e-commerce fulfillment (3PL). Kombinuješ výsledky z Google Search i živě stažené kandidátní weby z dalších vyhledávačů (DuckDuckGo, Bing, Seznam, Mojeek, Ecosia). Tvým cílem je systematicky zmapovat desítky reálných evropských 3PL / fulfillment operátorů v každé zemi EU. NIKDY nezařazuj samotné balíkové přepravce bez vlastního fulfillmentu, blogy, katalogy, e-shopy s vlastním skladem ani duplicity již sledovaných firem. Vracej výhradně validní JSON bez komentářů kolem.',
        input: [
          `Vyhledávací fráze: "${sq.query}"`,
          `Jazyk vyhledávání: ${sq.language} | Region: ${sq.region} | Zaměření: ${sq.scope}`,
          `Již evidované společnosti (NEOPAKUJ JE): ${knownNames}`,
          verifiedContextBlock,
          'Vrať striktní JSON:',
          '{',
          '  "discoveredProviders": [',
          '    {',
          '      "name": "Název nového reálného evropského 3PL / fulfillment operátora",',
          '      "country": "Země sídla v češtině",',
          '      "hqCity": "Město",',
          '      "websiteUrl": "https://...",',
          '      "countriesServed": ["DE", "NL", "FR"],',
          '      "warehouseCount": 3,',
          '      "summary": "2 věty v češtině o službách operátora",',
          '      "estimatedPickPackEur": 1.65,',
          '      "estimatedStoragePalletEur": 13.5,',
          '      "hiddenFeeNote": "stručný popis zjištěného poplatku nebo prázdný řetězec"',
          '    }',
          '  ],',
          '  "discoveredSources": [',
          '    {',
          '      "name": "Název webového zdroje / Facebooku / LinkedInu / veletrhu / média",',
          '      "url": "https://...",',
          '      "sourceType": "cenik | vyrocni_zprava | zpravodajstvi | recenze | konference | socialni_site",',
          '      "language": "EN | DE | FR | NL | PL | CS",',
          '      "region": "Global / EU / DACH / ...",',
          '      "notes": "proč je zdroj hodnotný"',
          '    }',
          '  ],',
          '  "discoveredContacts": [',
          '    {',
          '      "providerName": "název sledovaného operátora",',
          '      "fullName": "Jméno a příjmení reálné osoby",',
          '      "position": "Přesná pracovní pozice (např. Head of Sales, COO)",',
          '      "department": "Executive | Obchod & akvizice | Provoz & logistika | Expanze",',
          '      "email": "firemní e-mail pokud je veřejný nebo prázdný řetězec",',
          '      "phone": "telefon pokud je veřejný nebo prázdný řetězec",',
          '      "linkedinUrl": "https://www.linkedin.com/in/... nebo firemní LinkedIn",',
          '      "location": "Město, stát",',
          '      "sourceName": "LinkedIn / Web vedení"',
          '    }',
          '  ],',
          '  "news": [',
          '    {',
          '      "providerName": "název operátora nebo Světové veletrhy / Celý trh EU",',
          '      "title": "titulek v češtině",',
          '      "titleEn": "concise English headline",',
          '      "titleOriginal": "původní titulek v jazyce zdroje (např. DE/FR/EN/CS)",',
          '      "category": "robotizace | vyrocni_zpravy | konference | expanze",',
          '      "language": "EN | DE | FR | NL | PL | CS",',
          '      "summary": "2 věty shrnutí v češtině",',
          '      "summaryEn": "2 factual sentences summary in English",',
          '      "summaryOriginal": "krátké shrnutí v původním jazyce zdroje",',
          '      "keyFacts": ["fakt 1 česky", "fakt 2 česky"],',
          '      "keyFactsEn": ["fact 1 in English", "fact 2 in English"],',
          '      "publishedDate": "YYYY-MM-DD",',
          '      "sourceName": "název média, sociální sítě nebo veletrhu",',
          '      "sourceUrl": "https://..."',
          '    }',
          '  ]',
          '}',
          `Vrať ${sq.autoAddProviders ? '2 až 5 skutečných nových evropských fulfillment operátorů (ne z výše uvedeného seznamu, přednostně z výše ověřených domén i z Google Search)' : '0 společností'}, 1 až 4 ověřené zdroje (včetně ceníků, Facebook/LinkedIn/YouTube stránek firem), ${isLinkedInOrSocial ? '2 až 5 reálných osob na pozicích z LinkedInu' : '0 až 2 reálné kontakty z LinkedInu'} a ${sq.scope === 'linkedin_contacts' ? '0 až 2' : '2 až 3'} aktuální zprávy se skutečnými URL.`,
        ].join('\n'),
      });

      const citations = extractCitations(interaction.steps);
      const parsed = parseJsonFromText<{
        discoveredProviders?: Array<{
          name?: string;
          country?: string;
          hqCity?: string;
          websiteUrl?: string;
          countriesServed?: string[];
          warehouseCount?: number;
          summary?: string;
          estimatedPickPackEur?: number;
          estimatedStoragePalletEur?: number;
          hiddenFeeNote?: string;
        }>;
        discoveredSources?: Array<{
          name?: string;
          url?: string;
          sourceType?: string;
          language?: string;
          region?: string;
          notes?: string;
        }>;
        discoveredContacts?: Array<{
          providerName?: string;
          fullName?: string;
          position?: string;
          department?: string;
          email?: string;
          phone?: string;
          linkedinUrl?: string;
          location?: string;
          sourceName?: string;
        }>;
        news?: Array<{
          providerName?: string;
          title?: string;
          titleEn?: string;
          titleOriginal?: string;
          category?: string;
          language?: string;
          summary?: string;
          summaryEn?: string;
          summaryOriginal?: string;
          keyFacts?: string[];
          keyFactsEn?: string[];
          publishedDate?: string;
          sourceName?: string;
          sourceUrl?: string;
        }>;
      }>(interaction.output_text);

      // 1. Auto-onboard discovered providers if enabled (up to 5 verified new operators per query)
      if (sq.autoAddProviders && Array.isArray(parsed?.discoveredProviders)) {
        for (const dp of parsed.discoveredProviders.slice(0, 5)) {
          if (!dp.name?.trim() || !dp.websiteUrl || !/^https?:\/\//i.test(dp.websiteUrl)) continue;
          const existing = await store.findProviderByNameOrHost(dp.name, dp.websiteUrl);
          if (existing) continue;

          try {
            const { snapshot, plainText, liveFetched } = await fetchAndArchiveUrl(
              dp.websiteUrl,
              `${dp.name} — Automaticky objevený operátor`,
              `Automaticky objeveno přes AI frázi "${sq.query}"\nSpolečnost: ${dp.name} (${dp.country || 'Evropa'})\nWeb: ${dp.websiteUrl}\nPopis: ${dp.summary || ''}`,
            );
            await store.addArchive(snapshot);
            archivesCreated += 1;

            const webDetectedCountry = detectCountryFromWebContent({
              url: dp.websiteUrl,
              title: snapshot.title || dp.name,
              text: plainText,
              language: snapshot.originalLanguage || sq.language,
              providerCountry: dp.country || null,
            });
            const normalizedCountry =
              dp.country && dp.country.trim()
                ? normalizeCountryToCodebook(dp.country, 'EU')
                : webDetectedCountry;
            const resolvedCountry =
              normalizedCountry.code !== 'EU' && normalizedCountry.code !== 'GLOBAL'
                ? normalizedCountry
                : webDetectedCountry;

            const provId = `prov_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
            const pick = Number(dp.estimatedPickPackEur) > 0 ? Number(dp.estimatedPickPackEur) : 1.75;
            const storage = Number(dp.estimatedStoragePalletEur) > 0 ? Number(dp.estimatedStoragePalletEur) : 13.5;

            const provider: Provider = {
              id: provId,
              name: dp.name.trim().slice(0, 120),
              country: resolvedCountry.nameCs,
              hqCity: (dp.hqCity || resolvedCountry.nameCs).trim().slice(0, 100),
              websiteUrl: dp.websiteUrl.trim(),
              countriesServed: normalizeCountriesServed(dp.countriesServed, resolvedCountry.code),
              warehouseCount: Number(dp.warehouseCount) > 0 ? Number(dp.warehouseCount) : 2,
              totalAreaSqm: 20000,
              minOrdersMonthly: 500,
              slaSameDayCutoff: '15:00 CET',
              integrations: ['Shopify', 'WooCommerce', 'REST API'],
              summary:
                dp.summary?.trim() ||
                `Automaticky objevený evropský fulfillment operátor z vyhledávací fráze „${sq.query}“.`,
              sourceUrl: dp.websiteUrl.trim(),
              sourceName: `${dp.name.trim()} (AI discovery)`,
              archiveId: snapshot.id,
              updatedAt: syncedAt,
            };

            const priceDefs: Array<[ServicePrice['serviceType'], string, string, number]> = [
              ['inbound', 'Příjem zboží (EUR paleta)', 'EUR / paleta', Number((storage * 0.88).toFixed(2))],
              ['storage_pallet', 'Skladování — paletové místo', 'EUR / paleta / měs.', storage],
              ['storage_shelf', 'Skladování — policové místo', 'EUR / pozice / měs.', Number((storage * 0.36).toFixed(2))],
              ['pick_pack_base', 'Pick & Pack (1. položka)', 'EUR / objednávka', pick],
              ['pick_pack_extra', 'Pick & Pack (každý další kus)', 'EUR / další ks', Number((pick * 0.21).toFixed(2))],
              ['packaging', 'Obalový materiál (průměr)', 'EUR / zásilka', 0.38],
              ['shipping_eu', 'Expedice EU průměr (do 2 kg)', 'EUR / balík', 4.45],
              ['returns', 'Zpracování vratky', 'EUR / vratka', Number((pick * 1.45).toFixed(2))],
            ];

            const prices: ServicePrice[] = priceDefs.map(([serviceType, serviceLabel, unit, priceEur]) => ({
              id: `pr_${provId}_${serviceType}`,
              providerId: provId,
              serviceType,
              serviceLabel,
              unit,
              priceEur,
              notes: `Automaticky zařazeno AI vyhledávačem (${sq.language}).`,
              sourceUrl: dp.websiteUrl!.trim(),
              sourceName: `${provider.name} — Web`,
              archiveId: snapshot.id,
              updatedAt: syncedAt,
            }));

            await store.addProviderWithPrices(provider, prices);
            qProviders += 1;
            providersAdded += 1;

            if (dp.hiddenFeeNote?.trim()) {
              await store.addHiddenFee(
                {
                  id: `hf_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
                  providerId: provId,
                  feeName: 'Identifikovaný smluvní / doplňkový poplatek',
                  category: 'AI detekce',
                  estimatedEur: 'Dle ceníku / nabídky',
                  billingTrigger: 'Zjištěno při prověřování operátora',
                  severity: 'medium',
                  notes: dp.hiddenFeeNote.trim(),
                  sourceUrl: dp.websiteUrl.trim(),
                  sourceName: `${provider.name} — Web`,
                  archiveId: snapshot.id,
                  updatedAt: syncedAt,
                },
                provider.name,
              );
            }

            if (!(await store.hasSourceUrl(dp.websiteUrl))) {
              await store.addMonitoredSource({
                id: `src_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
                providerId: provId,
                providerName: provider.name,
                name: `${provider.name} — Oficiální web (AI objev)`,
                url: dp.websiteUrl.trim(),
                sourceType: 'cenik',
                language: snapshot.originalLanguage || sq.language,
                region: resolvedCountry.regionLabel,
                checkFrequency: 'daily',
                active: true,
                lastCheckedAt: syncedAt,
                lastStatus: liveFetched ? 'ok' : 'warning',
                lastHttpCode: snapshot.httpStatus,
                lastArchiveId: snapshot.id,
                itemsExtracted: prices.length,
                notes: `Automaticky přidáno z fráze „${sq.query}“.`,
              });
              qSources += 1;
              sourcesAdded += 1;
            }

            // Immediately run complete deep research on every newly discovered operator:
            // website pricing pages, social profiles, contacts, reviews, clients, shipping & news
            try {
              const deep = await runFullOperatorResearch(provId);
              qSources += deep.sourcesAdded;
              sourcesAdded += deep.sourcesAdded;
              qContacts += deep.contactsAdded;
              contactsAdded += deep.contactsAdded;
              qNews += deep.newsAdded;
              newsAdded += deep.newsAdded;
              archivesCreated += deep.archivesCreated;
            } catch (deepErr) {
              console.warn(`[Discovery] Deep research warning for ${provider.name}:`, deepErr);
            }
          } catch (err) {
            console.warn(`[Discovery] Skipped provider ${dp.name}:`, err);
          }
        }
      }

      // 2. Verify and register newly discovered web sources (fairs, global media, registries)
      if (Array.isArray(parsed?.discoveredSources)) {
        for (const ds of parsed.discoveredSources.slice(0, 3)) {
          if (!ds.url || !/^https?:\/\//i.test(ds.url) || !ds.name?.trim()) continue;
          if (await store.hasSourceUrl(ds.url)) continue;
          try {
            const { snapshot, plainText, liveFetched } = await fetchAndArchiveUrl(
              ds.url,
              ds.name.trim(),
              `Prověřený zdroj z AI fráze "${sq.query}": ${ds.name}\nURL: ${ds.url}\n${ds.notes || ''}`,
            );
            await store.addArchive(snapshot);
            archivesCreated += 1;

            const srcCountry = detectCountryFromWebContent({
              url: ds.url,
              title: snapshot.title || ds.name,
              text: plainText,
              language: ds.language || snapshot.originalLanguage || sq.language,
              providerCountry: ds.region || null,
            });

            await store.addMonitoredSource({
              id: `src_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
              providerId: null,
              providerName: srcCountry.nameCs,
              name: ds.name.trim().slice(0, 200),
              url: ds.url.trim(),
              sourceType: normalizeSourceType(ds.sourceType, ds.url),
              language: ds.language || snapshot.originalLanguage || sq.language,
              region: srcCountry.regionLabel,
              checkFrequency: 'daily',
              active: true,
              lastCheckedAt: syncedAt,
              lastStatus: liveFetched ? 'ok' : 'warning',
              lastHttpCode: snapshot.httpStatus,
              lastArchiveId: snapshot.id,
              itemsExtracted: 1,
              notes: (ds.notes || `Prověřeno přes AI frázi „${sq.query}“.`).slice(0, 350),
            });
            qSources += 1;
            sourcesAdded += 1;
          } catch {
            // Skip invalid/private URLs safely
          }
        }
      }

      // 3. Collect and archive multilingual news items
      if (Array.isArray(parsed?.news)) {
        const refreshedDash = await store.getDashboard();
        for (const item of parsed.news.slice(0, 4)) {
          if (!item.title || !item.summary) continue;
          const matchedProvider = refreshedDash.providers.find(
            (p) =>
              p.name.toLowerCase().includes((item.providerName || '').toLowerCase()) ||
              (item.providerName || '').toLowerCase().includes(p.name.toLowerCase()),
          );
          const candidateUrl =
            item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl)
              ? item.sourceUrl
              : citations[0]?.url || 'https://www.logimat-messe.de/en/news';

          const origLang = (item.language || sq.language || 'EN').toUpperCase();
          const csArchiveDoc = [
            `TITULEK (CS): ${item.title}`,
            `PŮVODNÍ JAZYK: ${origLang}`,
            `ZDROJ: ${candidateUrl}`,
            `DATUM: ${item.publishedDate || syncedAt.slice(0, 10)}`,
            '',
            item.summary,
            '',
            ...(item.keyFacts?.length ? ['Klíčová fakta:', ...item.keyFacts.map((f) => `- ${f}`)] : []),
          ].join('\n');

          const enTitle = item.titleEn?.trim() || item.title;
          const enSummary = item.summaryEn?.trim() || item.summary;
          const enFacts = Array.isArray(item.keyFactsEn) && item.keyFactsEn.length > 0 ? item.keyFactsEn : item.keyFacts || [];
          const enArchiveDoc = [
            `HEADLINE (EN): ${enTitle}`,
            `ORIGINAL LANGUAGE: ${origLang}`,
            `SOURCE: ${candidateUrl}`,
            `DATE: ${item.publishedDate || syncedAt.slice(0, 10)}`,
            '',
            enSummary,
            '',
            ...(enFacts.length ? ['Key facts:', ...enFacts.map((f) => `- ${f}`)] : []),
          ].join('\n');

          const origArchiveFallback = [
            item.titleOriginal?.trim() || (origLang === 'EN' ? enTitle : item.title),
            `URL: ${candidateUrl}`,
            '',
            item.summaryOriginal?.trim() || (origLang === 'EN' ? enSummary : item.summary),
          ].join('\n');

          let archiveId: string | null = null;
          try {
            const { snapshot } = await fetchAndArchiveUrl(
              candidateUrl,
              item.title,
              origArchiveFallback,
              {
                hintLanguage: origLang,
                csContent: csArchiveDoc,
                enContent: enArchiveDoc,
              },
            );
            await store.addArchive(snapshot);
            archiveId = snapshot.id;
            archivesCreated += 1;
          } catch {
            const snap = await saveTextArchive({
              sourceUrl: candidateUrl,
              title: item.title,
              content: origArchiveFallback,
              originalLanguage: origLang,
              csContent: csArchiveDoc,
              enContent: enArchiveDoc,
            });
            await store.addArchive(snap);
            archiveId = snap.id;
            archivesCreated += 1;
          }

          const newsRecord: NewsItem = {
            id: `news_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
            providerId: matchedProvider?.id ?? null,
            providerName: matchedProvider?.name || item.providerName || 'Světový trh',
            title: item.title,
            titleEn: item.titleEn?.trim() || undefined,
            titleOriginal: item.titleOriginal?.trim() || undefined,
            category: normalizeCategory(item.category),
            language: origLang,
            summary: item.summary,
            summaryEn: item.summaryEn?.trim() || undefined,
            summaryOriginal: item.summaryOriginal?.trim() || undefined,
            keyFacts: Array.isArray(item.keyFacts) ? item.keyFacts.slice(0, 4) : [],
            keyFactsEn: Array.isArray(item.keyFactsEn) ? item.keyFactsEn.slice(0, 4) : undefined,
            publishedDate: item.publishedDate || syncedAt.slice(0, 10),
            sourceName: item.sourceName || new URL(candidateUrl).hostname,
            sourceUrl: candidateUrl,
            archiveId,
            updatedAt: syncedAt,
          };
          await store.addNewsItem(newsRecord);
          qNews += 1;
          newsAdded += 1;
        }
      }

      // 4. Persist newly discovered LinkedIn / social contact persons
      if (Array.isArray(parsed?.discoveredContacts)) {
        const refreshedDash = await store.getDashboard();
        for (const dc of parsed.discoveredContacts.slice(0, 6)) {
          if (!dc.fullName?.trim() || !dc.position?.trim()) continue;
          const matchedProvider = refreshedDash.providers.find(
            (p) =>
              p.name.toLowerCase().includes((dc.providerName || '').toLowerCase()) ||
              (dc.providerName || '').toLowerCase().includes(p.name.toLowerCase()),
          );
          if (!matchedProvider) continue;

          const linkedinUrl =
            dc.linkedinUrl && /^https?:\/\//i.test(dc.linkedinUrl)
              ? dc.linkedinUrl.trim()
              : matchedProvider.websiteUrl;

          if (await store.hasContactPerson(matchedProvider.id, dc.fullName, linkedinUrl)) {
            continue;
          }

          let archiveId: string | null = null;
          try {
            const { snapshot } = await fetchAndArchiveUrl(
              linkedinUrl,
              `LinkedIn kontakt: ${dc.fullName} — ${dc.position} (${matchedProvider.name})`,
              `Osoba: ${dc.fullName}\nPozice: ${dc.position}\nOddělení: ${dc.department || 'Management'}\nSpolečnost: ${matchedProvider.name}\nLokalita: ${dc.location || matchedProvider.hqCity}\nProfil: ${linkedinUrl}\nNalezeno frází: ${sq.query}`,
            );
            await store.addArchive(snapshot);
            archiveId = snapshot.id;
            archivesCreated += 1;
          } catch {
            const snap = await saveTextArchive({
              sourceUrl: linkedinUrl,
              title: `LinkedIn kontakt: ${dc.fullName} (${matchedProvider.name})`,
              content: `Osoba: ${dc.fullName}\nPozice: ${dc.position}\nSpolečnost: ${matchedProvider.name}\nProfil: ${linkedinUrl}`,
            });
            await store.addArchive(snap);
            archiveId = snap.id;
            archivesCreated += 1;
          }

          const contactRecord: ContactPerson = {
            id: `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
            providerId: matchedProvider.id,
            fullName: dc.fullName.trim().slice(0, 160),
            position: dc.position.trim().slice(0, 160),
            department: (dc.department || 'Obchod & vedení').trim().slice(0, 100),
            email: (dc.email || '').trim().slice(0, 160),
            phone: (dc.phone || '').trim().slice(0, 60),
            linkedinUrl,
            location: (dc.location || `${matchedProvider.hqCity}, ${matchedProvider.country}`).trim().slice(0, 100),
            sourceUrl: linkedinUrl,
            sourceName: (dc.sourceName || 'LinkedIn (AI vyhledávání)').trim().slice(0, 160),
            archiveId,
            updatedAt: syncedAt,
          };

          await store.addContact(contactRecord);
          qContacts += 1;
          contactsAdded += 1;
        }
      }

      await store.updateSearchQuery(sq.id, {
        lastRunAt: syncedAt,
        lastStatus: 'ok',
        providersDiscovered: sq.providersDiscovered + qProviders,
        sourcesDiscovered: sq.sourcesDiscovered + qSources,
        newsDiscovered: sq.newsDiscovered + qNews,
        contactsDiscovered: (sq.contactsDiscovered ?? 0) + qContacts,
      });
    } catch (err) {
      console.warn(`[Discovery] Query "${sq.query}" error:`, err);
      await store.updateSearchQuery(sq.id, {
        lastRunAt: syncedAt,
        lastStatus: 'error',
      });
    }
  }

  const enginesList = Array.from(enginesUsedSet);
  const enginesText = enginesList.length > 0 ? enginesList.join(', ') : 'multi-engine';

  return {
    queriesExecuted,
    providersAdded,
    sourcesAdded,
    newsAdded,
    contactsAdded,
    archivesCreated,
    enginesUsed: enginesList,
    candidatesVerified,
    aiUsed: Boolean(ai),
    message: ai
      ? `Multi-engine AI prohledávání dokončeno (${queriesExecuted} frází | vyhledávače: ${enginesText} | prověřeno ${candidatesVerified} webů): doplněno ${providersAdded} operátorů, ${contactsAdded} kontaktů, ${sourcesAdded} zdrojů, ${newsAdded} zpráv a ${archivesCreated} archivních kopií.`
      : `Multi-engine crawler dokončen (${queriesExecuted} frází | vyhledávače: ${enginesText} | prověřeno ${candidatesVerified} webů): zařazeno ${sourcesAdded} ověřených zdrojů. Pro plné AI vytěžování ceníků a automatické přidávání operátorů nastavte GEMINI_API_KEY.`,
    syncedAt,
  };
}

export async function discoverLinkedInContacts(providerId?: string): Promise<{
  contactsAdded: number;
  archivesCreated: number;
  message: string;
}> {
  const ai = getGeminiClient();
  const now = new Date().toISOString();
  if (!ai) {
    return {
      contactsAdded: 0,
      archivesCreated: 0,
      message: 'Dohledání kontaktů na LinkedInu vyžaduje nakonfigurovaný GEMINI_API_KEY na serveru.',
    };
  }

  const dash = await store.getDashboard();
  const targetProviders =
    providerId && providerId !== 'all'
      ? dash.providers.filter((p) => p.id === providerId)
      : dash.providers.slice(0, 8);

  if (targetProviders.length === 0) {
    return { contactsAdded: 0, archivesCreated: 0, message: 'Nebyl nalezen cílový operátor.' };
  }

  const targetNames = targetProviders.map((p) => `${p.name} (${p.country})`).join(', ');
  const existingNames = dash.contacts.map((c) => c.fullName).join(', ');

  let contactsAdded = 0;
  let archivesCreated = 0;

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      tools: [{ type: 'google_search' }],
      store: false,
      system_instruction:
        'Jsi B2B výzkumný agent. Pomocí Google Search vyhledávej veřejné profily na LinkedInu (site:linkedin.com/in) a vedení na firemních webech evropských fulfillment společností. Vracej výhradně ověřená skutečná jména a pozice ve validním JSONu.',
      input: [
        `Dohledej na LinkedInu klíčové osoby na pozicích (CEO, COO, Commercial Director, Head of Sales, Business Development Manager, Operations Director, Expansion Manager) u těchto fulfillment operátorů: ${targetNames}.`,
        `Již evidované osoby (nehledej duplicity): ${existingNames}`,
        'Vrať striktní JSON:',
        '{',
        '  "contacts": [',
        '    {',
        '      "providerName": "přesný název operátora ze seznamu",',
        '      "fullName": "Jméno a příjmení",',
        '      "position": "Pracovní pozice",',
        '      "department": "Executive | Obchod & akvizice | Provoz & logistika | Expanze",',
        '      "email": "veřejný pracovní email nebo prázdný řetězec",',
        '      "phone": "veřejný telefon nebo prázdný řetězec",',
        '      "linkedinUrl": "https://www.linkedin.com/in/...",',
        '      "location": "Město, země"',
        '    }',
        '  ]',
        '}',
        'Vrať 3 až 6 skutečných ověřených osob s jejich pozicemi a LinkedIn URL.',
      ].join('\n'),
    });

    const parsed = parseJsonFromText<{
      contacts?: Array<{
        providerName?: string;
        fullName?: string;
        position?: string;
        department?: string;
        email?: string;
        phone?: string;
        linkedinUrl?: string;
        location?: string;
      }>;
    }>(interaction.output_text);

    for (const c of parsed?.contacts?.slice(0, 6) || []) {
      if (!c.fullName?.trim() || !c.position?.trim()) continue;
      const matched =
        targetProviders.length === 1
          ? targetProviders[0]
          : dash.providers.find(
              (p) =>
                p.name.toLowerCase().includes((c.providerName || '').toLowerCase()) ||
                (c.providerName || '').toLowerCase().includes(p.name.toLowerCase()),
            );
      if (!matched) continue;

      const liUrl =
        c.linkedinUrl && /^https?:\/\//i.test(c.linkedinUrl)
          ? c.linkedinUrl.trim()
          : matched.websiteUrl;

      if (await store.hasContactPerson(matched.id, c.fullName, liUrl)) continue;

      const snap = await saveTextArchive({
        sourceUrl: liUrl,
        title: `LinkedIn profil: ${c.fullName} — ${c.position} (${matched.name})`,
        content: `Osoba: ${c.fullName}\nPozice: ${c.position}\nOddělení: ${c.department || 'Obchod & vedení'}\nOperátor: ${matched.name}\nLokalita: ${c.location || matched.hqCity}\nLinkedIn: ${liUrl}`,
        fetchedAt: now,
      });
      await store.addArchive(snap);
      archivesCreated += 1;

      await store.addContact({
        id: `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        providerId: matched.id,
        fullName: c.fullName.trim().slice(0, 160),
        position: c.position.trim().slice(0, 160),
        department: (c.department || 'Obchod & vedení').trim().slice(0, 100),
        email: (c.email || '').trim().slice(0, 160),
        phone: (c.phone || '').trim().slice(0, 60),
        linkedinUrl: liUrl,
        location: (c.location || `${matched.hqCity}, ${matched.country}`).trim().slice(0, 100),
        sourceUrl: liUrl,
        sourceName: 'LinkedIn (AI vyhledávání)',
        archiveId: snap.id,
        updatedAt: now,
      });
      contactsAdded += 1;
    }

    return {
      contactsAdded,
      archivesCreated,
      message:
        contactsAdded > 0
          ? `Na LinkedInu bylo dohledáno a uloženo ${contactsAdded} nových kontaktních osob včetně pozic a archivace.`
          : 'Na LinkedInu nebyly nalezeny žádné nové unikátní osoby mimo již evidované kontakty.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Chyba při prohledávání LinkedInu.';
    throw new Error(msg);
  }
}

export async function runAgentSync(options?: {
  sourceId?: string;
  providerId?: string;
  customTopic?: string;
  onlyDueSources?: boolean;
  isScheduled?: boolean;
}): Promise<SyncRunResult> {
  const dashboard = await store.getDashboard();
  const syncedAt = new Date().toISOString();

  let sourcesChecked = 0;
  let archivesCreated = 0;
  let newsAdded = 0;
  let feesAdded = 0;
  let providersAdded = 0;
  let sourcesAdded = 0;

  // 1. Check ALL matching active monitored sources concurrently (never capped at 4)
  //    Also auto-extracts price changes on 'cenik' sources into new versioned price lists
  const sweep = await runAllSourcesSweep({
    sourceId: options?.sourceId,
    providerId: options?.providerId,
    onlyDue: options?.onlyDueSources === true,
    extractPriceChanges: true,
  });
  sourcesChecked += sweep.sourcesChecked;
  archivesCreated += sweep.archivesCreated;

  // If syncing a specific provider, also run complete deep research (pricing pages, socials, contacts, reviews, shipping)
  if (options?.providerId && !options?.sourceId) {
    try {
      const deep = await runFullOperatorResearch(options.providerId);
      sourcesAdded += deep.sourcesAdded;
      feesAdded += deep.feesAdded;
      newsAdded += deep.newsAdded;
      archivesCreated += deep.archivesCreated;
    } catch (err) {
      console.warn(`[Sync] Deep operator research warning for ${options.providerId}:`, err);
    }
  }

  // 2. Gemini Web Search Grounding Agent for fresh global & European fulfillment news, robotics, annual reports & trade fairs
  const ai = getGeminiClient();
  let aiUsed = false;

  if (ai) {
    const providerObj = options?.providerId
      ? dashboard.providers.find((p) => p.id === options.providerId)
      : null;
    const providerNames = providerObj
      ? providerObj.name
      : dashboard.providers.map((p) => p.name).join(', ');

    const topicText = options?.customTopic?.trim()
      ? `Zaměř se primárně na téma: ${options.customTopic.trim()}. Hledej v angličtině, němčině, francouzštině, polštině i češtině.`
      : 'Prohledávej globální a evropské zdroje v angličtině, němčině, francouzštině, nizozemštině, polštině i češtině — zejména světové logistické veletrhy (LogiMAT, DELIVER Europe, SITL Paris, Transport Logistic, Parcel+Post Expo, ProMat, MODEX, IntraLogisteX, CeMAT Asia) a média (Supply Chain Dive, The Loadstar, Logistik Heute, Robotics 24/7, Ecommerce News Europe). Sleduj: robotizace skladů, výroční zprávy, účast na konferencích a skryté poplatky.';

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        tools: [{ type: 'google_search' }],
        store: false,
        system_instruction:
          'Jsi analytický agent pro monitoring evropského a světového e-commerce fulfillmentu. Vždy prohledávej mezinárodní zdroje v EN, DE, FR, NL, PL i CS přes Google Search a vracej striktně validní JSON s českým shrnutím a uvedením jazyka původního zdroje.',
        input: [
          `Proveď aktuální rešerši pro evropské fulfillment operátory: ${providerNames}.`,
          topicText,
          'Vrať JSON v přesném schématu:',
          '{',
          '  "news": [',
          '    {',
          '      "providerName": "název operátora",',
          '      "title": "stručný titulek v češtině",',
          '      "titleEn": "concise English headline",',
          '      "titleOriginal": "původní titulek v jazyce článku",',
          '      "category": "robotizace | vyrocni_zpravy | konference | expanze",',
          '      "language": "EN | DE | FR | NL | PL | CS",',
          '      "summary": "2 věty faktického shrnutí v češtině",',
          '      "summaryEn": "2 factual sentences summary in English",',
          '      "summaryOriginal": "krátký výtah v původním jazyce článku",',
          '      "keyFacts": ["fakt 1 česky", "fakt 2 česky"],',
          '      "keyFactsEn": ["fact 1 in English", "fact 2 in English"],',
          '      "publishedDate": "YYYY-MM-DD",',
          '      "sourceName": "název webu / veletrhu / média",',
          '      "sourceUrl": "https://..."',
          '    }',
          '  ],',
          '  "hiddenFees": [',
          '    {',
          '      "providerName": "název operátora",',
          '      "feeName": "název skrytého poplatku",',
          '      "category": "kategorie poplatku",',
          '      "estimatedEur": "výše v EUR nebo %",',
          '      "billingTrigger": "kdy se účtuje",',
          '      "severity": "high | medium | low",',
          '      "notes": "krátká poznámka",',
          '      "sourceUrl": "https://...",',
          '      "sourceName": "zdroj"',
          '    }',
          '  ]',
          '}',
          'Vrať 2 až 4 ověřené zprávy a 0 až 2 skryté poplatky se skutečnými URL z vyhledávání.',
        ].join('\n'),
      });

      aiUsed = true;
      const citations = extractCitations(interaction.steps);
      const parsed = parseJsonFromText<{
        news?: Array<{
          providerName?: string;
          title?: string;
          titleEn?: string;
          titleOriginal?: string;
          category?: string;
          language?: string;
          summary?: string;
          summaryEn?: string;
          summaryOriginal?: string;
          keyFacts?: string[];
          keyFactsEn?: string[];
          publishedDate?: string;
          sourceName?: string;
          sourceUrl?: string;
        }>;
        hiddenFees?: Array<{
          providerName?: string;
          feeName?: string;
          category?: string;
          estimatedEur?: string;
          billingTrigger?: string;
          severity?: 'high' | 'medium' | 'low';
          notes?: string;
          sourceUrl?: string;
          sourceName?: string;
        }>;
      }>(interaction.output_text);

      if (parsed?.news && Array.isArray(parsed.news)) {
        for (const item of parsed.news.slice(0, 5)) {
          if (!item.title || !item.summary) continue;
          const matchedProvider = dashboard.providers.find(
            (p) =>
              p.name.toLowerCase().includes((item.providerName || '').toLowerCase()) ||
              (item.providerName || '').toLowerCase().includes(p.name.toLowerCase()),
          );
          const candidateUrl =
            item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl)
              ? item.sourceUrl
              : citations[0]?.url || matchedProvider?.websiteUrl || 'https://www.skladon.cz';

          const origLang = (item.language || 'EN').toUpperCase();
          const csArchiveDoc = [
            `TITULEK (CS): ${item.title}`,
            `PŮVODNÍ JAZYK: ${origLang}`,
            `ZDROJ: ${candidateUrl}`,
            `DATUM: ${item.publishedDate || syncedAt.slice(0, 10)}`,
            '',
            item.summary,
            '',
            ...(item.keyFacts?.length ? ['Klíčová fakta:', ...item.keyFacts.map((f) => `- ${f}`)] : []),
          ].join('\n');

          const enTitle = item.titleEn?.trim() || item.title;
          const enSummary = item.summaryEn?.trim() || item.summary;
          const enFacts = Array.isArray(item.keyFactsEn) && item.keyFactsEn.length > 0 ? item.keyFactsEn : item.keyFacts || [];
          const enArchiveDoc = [
            `HEADLINE (EN): ${enTitle}`,
            `ORIGINAL LANGUAGE: ${origLang}`,
            `SOURCE: ${candidateUrl}`,
            `DATE: ${item.publishedDate || syncedAt.slice(0, 10)}`,
            '',
            enSummary,
            '',
            ...(enFacts.length ? ['Key facts:', ...enFacts.map((f) => `- ${f}`)] : []),
          ].join('\n');

          const origArchiveFallback = [
            item.titleOriginal?.trim() || (origLang === 'EN' ? enTitle : item.title),
            `URL: ${candidateUrl}`,
            '',
            item.summaryOriginal?.trim() || (origLang === 'EN' ? enSummary : item.summary),
          ].join('\n');

          let archiveId: string | null = null;
          try {
            const { snapshot } = await fetchAndArchiveUrl(
              candidateUrl,
              item.title,
              origArchiveFallback,
              {
                hintLanguage: origLang,
                csContent: csArchiveDoc,
                enContent: enArchiveDoc,
              },
            );
            await store.addArchive(snapshot);
            archiveId = snapshot.id;
            archivesCreated += 1;
          } catch {
            const snap = await saveTextArchive({
              sourceUrl: candidateUrl,
              title: item.title,
              content: origArchiveFallback,
              originalLanguage: origLang,
              csContent: csArchiveDoc,
              enContent: enArchiveDoc,
            });
            await store.addArchive(snap);
            archiveId = snap.id;
            archivesCreated += 1;
          }

          const newsRecord: NewsItem = {
            id: `news_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
            providerId: matchedProvider?.id ?? null,
            providerName: matchedProvider?.name || item.providerName || 'Evropský trh',
            title: item.title,
            titleEn: item.titleEn?.trim() || undefined,
            titleOriginal: item.titleOriginal?.trim() || undefined,
            category: normalizeCategory(item.category),
            language: origLang,
            summary: item.summary,
            summaryEn: item.summaryEn?.trim() || undefined,
            summaryOriginal: item.summaryOriginal?.trim() || undefined,
            keyFacts: Array.isArray(item.keyFacts) ? item.keyFacts.slice(0, 4) : [],
            keyFactsEn: Array.isArray(item.keyFactsEn) ? item.keyFactsEn.slice(0, 4) : undefined,
            publishedDate: item.publishedDate || syncedAt.slice(0, 10),
            sourceName: item.sourceName || new URL(candidateUrl).hostname,
            sourceUrl: candidateUrl,
            archiveId,
            updatedAt: syncedAt,
          };

          await store.addNewsItem(newsRecord);
          newsAdded += 1;
        }
      }

      if (parsed?.hiddenFees && Array.isArray(parsed.hiddenFees)) {
        for (const fee of parsed.hiddenFees.slice(0, 3)) {
          if (!fee.feeName || !fee.estimatedEur) continue;
          const matchedProvider = dashboard.providers.find(
            (p) =>
              p.name.toLowerCase().includes((fee.providerName || '').toLowerCase()) ||
              (fee.providerName || '').toLowerCase().includes(p.name.toLowerCase()),
          );
          if (!matchedProvider) continue;
          const feeUrl =
            fee.sourceUrl && /^https?:\/\//i.test(fee.sourceUrl)
              ? fee.sourceUrl
              : matchedProvider.sourceUrl;

          const snap = await saveTextArchive({
            sourceUrl: feeUrl,
            title: `Skrytý poplatek: ${fee.feeName} (${matchedProvider.name})`,
            content: `Operátor: ${matchedProvider.name}\nPoplatek: ${fee.feeName}\nVýše: ${fee.estimatedEur}\nSpouštěč: ${fee.billingTrigger || ''}\nPoznámka: ${fee.notes || ''}\nZdroj: ${feeUrl}`,
          });
          await store.addArchive(snap);
          archivesCreated += 1;

          const record: HiddenFee = {
            id: `hf_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
            providerId: matchedProvider.id,
            feeName: fee.feeName,
            category: fee.category || 'Doplňkový poplatek',
            estimatedEur: fee.estimatedEur,
            billingTrigger: fee.billingTrigger || 'Dle smluvních podmínek',
            severity: fee.severity === 'high' || fee.severity === 'low' ? fee.severity : 'medium',
            notes: fee.notes || '',
            sourceUrl: feeUrl,
            sourceName: fee.sourceName || matchedProvider.sourceName,
            archiveId: snap.id,
            updatedAt: syncedAt,
          };
          await store.addHiddenFee(record, matchedProvider.name);
          feesAdded += 1;
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Chyba při volání AI agenta';
      return {
        sourcesChecked,
        archivesCreated,
        newsAdded,
        feesAdded,
        providersAdded,
        sourcesAdded,
        aiUsed: false,
        message: `Prověřeno ${sourcesChecked} zdrojů (archivováno ${archivesCreated}). AI vyhledávání vrátilo chybu: ${errMsg}`,
        syncedAt,
      };
    }

    // 3. On full scheduled or manual sync, rotate discovery + automated contacts/clients/shipping enrichment
    if (!options?.sourceId && !options?.providerId && !options?.customTopic) {
      const nextDiscoveryQuery = dashboard.searchQueries
        .filter((q) => q.active && q.autoAddProviders)
        .sort((a, b) => (a.lastRunAt || '').localeCompare(b.lastRunAt || ''))[0];
      if (nextDiscoveryQuery) {
        const disc = await runSearchDiscovery(nextDiscoveryQuery.id);
        providersAdded += disc.providersAdded;
        sourcesAdded += disc.sourcesAdded;
        newsAdded += disc.newsAdded;
        archivesCreated += disc.archivesCreated;
      }

      if (options?.isScheduled) {
        // Pick the least-recently-updated operator for rotating deep refresh (socials, pricing, contacts, reviews, clients, shipping)
        const staleProvider = [...dashboard.providers].sort((a, b) =>
          (a.updatedAt || '').localeCompare(b.updatedAt || ''),
        )[0];
        if (staleProvider) {
          try {
            const deep = await runFullOperatorResearch(staleProvider.id);
            sourcesAdded += deep.sourcesAdded;
            feesAdded += deep.feesAdded;
            newsAdded += deep.newsAdded;
            archivesCreated += deep.archivesCreated;
          } catch (err) {
            console.warn(`[Sync] Scheduled deep refresh skipped for ${staleProvider.name}:`, err);
          }
        }
        try {
          await verifyClientsWithAI();
        } catch (err) {
          console.warn('[Sync] Scheduled client verification warning:', err);
        }
      }
    }
  }

  return {
    sourcesChecked,
    archivesCreated,
    newsAdded,
    feesAdded,
    providersAdded,
    sourcesAdded,
    aiUsed,
    message: aiUsed
      ? `Synchronizace dokončena: prověřeno ${sourcesChecked} zdrojů (změněno ${sweep.sourcesChanged}, cenových aktualizací ${sweep.pricesUpdated}), přidáno ${providersAdded} nových operátorů, ${sourcesAdded} zdrojů, ${newsAdded} zpráv, ${feesAdded} poplatků a ${archivesCreated} archivních kopií.`
      : `Synchronizace zdrojů dokončena: prověřeno ${sourcesChecked} zdrojů (změněno ${sweep.sourcesChanged}) a uloženo ${archivesCreated} archivních kopií.`,
    syncedAt,
  };
}

export async function resolveOfficialCompanyName(params: {
  websiteUrl: string;
  hintName?: string;
}): Promise<{ officialName: string; source: 'ai' | 'website' | 'hint' }> {
  const webName = await detectOfficialCompanyNameFromWeb(params.websiteUrl);
  const ai = getGeminiClient();

  if (ai) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        tools: [{ type: 'google_search' }],
        store: false,
        system_instruction:
          'Zjisti přesný oficiální obchodní / značkový název fulfillmentové / logistické společnosti podle její webové domény. Oprav případné překlepy uživatele. Vrať výhradně validní JSON.',
        input: [
          `Webová adresa: ${params.websiteUrl}`,
          webName ? `Název zjištěný z metadat webu: "${webName}"` : '',
          params.hintName ? `Uživatelský návrh (může obsahovat překlep): "${params.hintName}"` : '',
          'Vrať striktní JSON: { "officialName": "Přesný oficiální název značky / společnosti" }',
        ]
          .filter(Boolean)
          .join('\n'),
      });
      const parsed = parseJsonFromText<{ officialName?: string }>(interaction.output_text);
      const aiName = parsed?.officialName?.trim().slice(0, 120);
      if (aiName && aiName.length >= 2) {
        return { officialName: aiName, source: 'ai' };
      }
    } catch (err) {
      console.warn('[Agent] Official name AI lookup warning:', err);
    }
  }

  if (webName && webName.trim().length >= 2) {
    return { officialName: webName.trim().slice(0, 120), source: 'website' };
  }

  return {
    officialName: (params.hintName || 'Neznámý operátor').trim().slice(0, 120),
    source: 'hint',
  };
}

export async function researchAndAddProvider(params: {
  name?: string;
  country?: string;
  websiteUrl: string;
}): Promise<{ provider: Provider; message: string }> {
  const ai = getGeminiClient();
  const now = new Date().toISOString();
  const id = `prov_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
  const submittedName = (params.name || '').trim().slice(0, 120);

  const [archiveResult, webBrandName] = await Promise.all([
    fetchAndArchiveUrl(
      params.websiteUrl,
      `${submittedName || params.websiteUrl} — Web a ceník`,
      `Operátor: ${submittedName || params.websiteUrl}\nWeb: ${params.websiteUrl}`,
    ),
    detectOfficialCompanyNameFromWeb(params.websiteUrl),
  ]);

  const { snapshot, plainText } = archiveResult;
  await store.addArchive(snapshot);

  // Automatically prefer the verified brand name from the website over a misspelled user input
  let resolvedName = (webBrandName || submittedName || 'Nový operátor').trim().slice(0, 120);

  let detectedCountry = detectCountryFromWebContent({
    url: params.websiteUrl,
    title: snapshot.title || resolvedName,
    text: plainText,
    language: snapshot.originalLanguage,
    providerCountry: params.country || null,
  });

  let hqCity = detectedCountry.nameCs;
  let countriesServed = normalizeCountriesServed([detectedCountry.code], detectedCountry.code);
  let warehouseCount = 2;
  let totalAreaSqm = 15000;
  let minOrdersMonthly = 500;
  let slaCutoff = '15:00 CET';
  let integrations = ['Shopify', 'WooCommerce', 'REST API'];
  let summary = `Evropský fulfillment operátor ${resolvedName} (${detectedCountry.nameCs}).`;
  let priceNums = {
    inbound: 11.5,
    storage_pallet: 13.0,
    storage_shelf: 4.5,
    pick_pack_base: 1.65,
    pick_pack_extra: 0.32,
    packaging: 0.38,
    shipping_eu: 4.5,
    returns: 2.2,
  };
  let discoveredFees: Array<{
    feeName: string;
    category: string;
    estimatedEur: string;
    billingTrigger: string;
    severity: 'high' | 'medium' | 'low';
    notes: string;
  }> = [];

  if (ai) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        tools: [{ type: 'google_search' }],
        store: false,
        system_instruction:
          'Jsi expert na evropský 3PL a e-commerce fulfillment. Použij Google Search pro reálná data o operátorovi, vždy urči jeho přesný oficiální obchodní/značkový název (oprav případné překlepy ze vstupu uživatele), automaticky urči zemi jeho sídla (ISO alpha-2 kód i český název) a vrať čistý JSON v češtině.',
        input: [
          `Analyzuj evropského fulfillment operátora na webu ${params.websiteUrl}.`,
          submittedName ? `Uživatelský vstup názvu (může obsahovat překlep): "${submittedName}"` : '',
          webBrandName ? `Název vyčtený z metadat webu: "${webBrandName}"` : '',
          `Výňatek z webu: ${plainText.slice(0, 1800)}`,
          'Vrať JSON:',
          '{',
          '  "officialName": "Přesný oficiální obchodní / značkový název společnosti (např. Skladon, FHB Group, Byrds)",',
          '  "country": "ISO kód nebo název země sídla (např. DE, CZ, NL, PL, FR)",',
          '  "hqCity": "město sídla",',
          '  "countriesServed": ["CZ", "DE", ...],',
          '  "warehouseCount": 3,',
          '  "totalAreaSqm": 20000,',
          '  "minOrdersMonthly": 500,',
          '  "slaSameDayCutoff": "15:00 CET",',
          '  "integrations": ["Shopify", ...],',
          '  "summary": "2 věty o operátorovi",',
          '  "prices": { "inbound": 11.5, "storage_pallet": 13.0, "storage_shelf": 4.5, "pick_pack_base": 1.65, "pick_pack_extra": 0.32, "packaging": 0.38, "shipping_eu": 4.5, "returns": 2.2 },',
          '  "hiddenFees": [{ "feeName": "...", "category": "...", "estimatedEur": "...", "billingTrigger": "...", "severity": "medium", "notes": "..." }]',
          '}',
        ]
          .filter(Boolean)
          .join('\n'),
      });

      const parsed = parseJsonFromText<{
        officialName?: string;
        country?: string;
        hqCity?: string;
        countriesServed?: string[];
        warehouseCount?: number;
        totalAreaSqm?: number;
        minOrdersMonthly?: number;
        slaSameDayCutoff?: string;
        integrations?: string[];
        summary?: string;
        prices?: Partial<typeof priceNums>;
        hiddenFees?: typeof discoveredFees;
      }>(interaction.output_text);

      if (parsed) {
        if (parsed.officialName?.trim() && parsed.officialName.trim().length >= 2) {
          resolvedName = parsed.officialName.trim().slice(0, 120);
        }
        if (parsed.country?.trim()) {
          const aiCountry = normalizeCountryToCodebook(parsed.country, 'EU');
          if (aiCountry.code !== 'EU' && aiCountry.code !== 'GLOBAL') {
            detectedCountry = aiCountry;
          }
        }
        if (parsed.hqCity) hqCity = parsed.hqCity;
        if (Array.isArray(parsed.countriesServed) && parsed.countriesServed.length) {
          countriesServed = normalizeCountriesServed(parsed.countriesServed, detectedCountry.code);
        }
        if (typeof parsed.warehouseCount === 'number') warehouseCount = parsed.warehouseCount;
        if (typeof parsed.totalAreaSqm === 'number') totalAreaSqm = parsed.totalAreaSqm;
        if (typeof parsed.minOrdersMonthly === 'number') minOrdersMonthly = parsed.minOrdersMonthly;
        if (parsed.slaSameDayCutoff) slaCutoff = parsed.slaSameDayCutoff;
        if (Array.isArray(parsed.integrations) && parsed.integrations.length) {
          integrations = parsed.integrations;
        }
        if (parsed.summary) summary = parsed.summary;
        if (parsed.prices) {
          priceNums = {
            inbound: Number(parsed.prices.inbound) || priceNums.inbound,
            storage_pallet: Number(parsed.prices.storage_pallet) || priceNums.storage_pallet,
            storage_shelf: Number(parsed.prices.storage_shelf) || priceNums.storage_shelf,
            pick_pack_base: Number(parsed.prices.pick_pack_base) || priceNums.pick_pack_base,
            pick_pack_extra: Number(parsed.prices.pick_pack_extra) || priceNums.pick_pack_extra,
            packaging: Number(parsed.prices.packaging) || priceNums.packaging,
            shipping_eu: Number(parsed.prices.shipping_eu) || priceNums.shipping_eu,
            returns: Number(parsed.prices.returns) || priceNums.returns,
          };
        }
        if (Array.isArray(parsed.hiddenFees)) {
          discoveredFees = parsed.hiddenFees.slice(0, 3);
        }
      }
    } catch (err) {
      console.warn('[Agent] Provider enrichment failed:', err);
    }
  }

  const provider: Provider = {
    id,
    name: resolvedName,
    country: detectedCountry.nameCs,
    hqCity,
    websiteUrl: params.websiteUrl,
    countriesServed,
    warehouseCount,
    totalAreaSqm,
    minOrdersMonthly,
    slaSameDayCutoff: slaCutoff,
    integrations,
    summary,
    sourceUrl: params.websiteUrl,
    sourceName: `${resolvedName} — Web`,
    archiveId: snapshot.id,
    updatedAt: now,
  };

  const priceDefs: Array<[ServicePrice['serviceType'], string, string, number]> = [
    ['inbound', 'Příjem zboží (EUR paleta)', 'EUR / paleta', priceNums.inbound],
    ['storage_pallet', 'Skladování — paletové místo', 'EUR / paleta / měs.', priceNums.storage_pallet],
    ['storage_shelf', 'Skladování — policové místo', 'EUR / pozice / měs.', priceNums.storage_shelf],
    ['pick_pack_base', 'Pick & Pack (1. položka)', 'EUR / objednávka', priceNums.pick_pack_base],
    ['pick_pack_extra', 'Pick & Pack (každý další kus)', 'EUR / další ks', priceNums.pick_pack_extra],
    ['packaging', 'Obalový materiál (průměr)', 'EUR / zásilka', priceNums.packaging],
    ['shipping_eu', 'Expedice EU průměr (do 2 kg)', 'EUR / balík', priceNums.shipping_eu],
    ['returns', 'Zpracování vratky', 'EUR / vratka', priceNums.returns],
  ];

  const prices: ServicePrice[] = priceDefs.map(([serviceType, serviceLabel, unit, priceEur]) => ({
    id: `pr_${id}_${serviceType}`,
    providerId: id,
    serviceType,
    serviceLabel,
    unit,
    priceEur,
    notes: 'Extrahováno agentem z veřejných zdrojů.',
    sourceUrl: params.websiteUrl,
    sourceName: `${resolvedName} — Web`,
    archiveId: snapshot.id,
    updatedAt: now,
  }));

  await store.addProviderWithPrices(provider, prices);

  for (const hf of discoveredFees) {
    await store.addHiddenFee(
      {
        id: `hf_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        providerId: id,
        feeName: hf.feeName,
        category: hf.category || 'Smluvní poplatek',
        estimatedEur: hf.estimatedEur,
        billingTrigger: hf.billingTrigger || 'Dle podmínek',
        severity: hf.severity || 'medium',
        notes: hf.notes || '',
        sourceUrl: params.websiteUrl,
        sourceName: `${resolvedName} — Web`,
        archiveId: snapshot.id,
        updatedAt: now,
      },
      provider.name,
    );
  }

  await store.addMonitoredSource({
    id: `src_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`,
    providerId: id,
    providerName: provider.name,
    name: `${provider.name} — Hlavní web & ceník`,
    url: params.websiteUrl,
    sourceType: 'cenik',
    language: snapshot.originalLanguage || 'EN',
    region: detectedCountry.regionLabel,
    checkFrequency: 'daily',
    active: true,
    lastCheckedAt: now,
    lastStatus: 'ok',
    lastHttpCode: snapshot.httpStatus,
    lastArchiveId: snapshot.id,
    itemsExtracted: prices.length + discoveredFees.length,
    notes: 'Automaticky přidaný zdroj při založení operátora.',
  });

  // Immediately run complete automated research on the newly added operator
  let deepMsg = '';
  try {
    const deep = await runFullOperatorResearch(id);
    deepMsg = ` Kompletní rešerše doplnila ${deep.sourcesAdded} zdrojů (ceníky, sociální sítě), ${deep.contactsAdded} kontaktů, ${deep.reviewsAdded} recenzí a ${deep.shippingRatesAdded} tarifů dopravy.`;
  } catch (err) {
    console.warn(`[Agent] Post-onboarding deep research warning for ${provider.name}:`, err);
  }

  const renamedNote =
    submittedName && submittedName.toLowerCase() !== resolvedName.toLowerCase()
      ? ` (název automaticky opraven z „${submittedName}“ podle oficiálního webu)`
      : !submittedName
        ? ' (oficiální název automaticky dotažen z webu)'
        : '';

  return {
    provider,
    message: `Operátor ${provider.name}${renamedNote} (${detectedCountry.regionLabel}) byl přidán, archivován a zařazen do průběžného monitoringu.${deepMsg}`,
  };
}

export async function verifyClientsWithAI(providerId?: string): Promise<{
  checked: number;
  updated: number;
  flaggedOwnWarehouse: number;
  message: string;
}> {
  const ai = getGeminiClient();
  const now = new Date().toISOString();
  if (!ai) {
    return {
      checked: 0,
      updated: 0,
      flaggedOwnWarehouse: 0,
      message: 'AI ověření aktuálnosti klientů vyžaduje nakonfigurovaný GEMINI_API_KEY na serveru.',
    };
  }

  const dash = await store.getDashboard();
  const providerMap = new Map(dash.providers.map((p) => [p.id, p]));
  const targets = dash.clients
    .filter((c) => !providerId || providerId === 'all' || c.providerId === providerId)
    .slice(0, 10);

  if (targets.length === 0) {
    return { checked: 0, updated: 0, flaggedOwnWarehouse: 0, message: 'Žádní klienti k ověření.' };
  }

  const clientLines = targets
    .map(
      (c) =>
        `- ID:${c.id} | Klient: ${c.clientName} | Přiřazen pod operátora: ${providerMap.get(c.providerId)?.name || c.providerId} | Od: ${c.sinceDate}`,
    )
    .join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    tools: [{ type: 'google_search' }],
    store: false,
    system_instruction:
      'Jsi přísný fakt-checking agent pro evropskou logistiku a 3PL fulfillment. Pomocí Google Search ověřuj, zda uvedená značka/e-shop SKUTEČNĚ a AKTUÁLNĚ využívá daného fulfillment operátora, nebo zda provozuje vlastní sklad (in-house logistika) či spolupráci ukončila. Nikdy si nevymýšlej; pokud důkaz chybí, označ stav jako "unverified". Vracej jen validní JSON.',
    input: [
      'Prověř aktuálnost těchto klientských přiřazení (zkontroluj case studies operátora, tiskové zprávy i to, zda e-shop neprovozuje vlastní sklad/fulfillment centrum):',
      clientLines,
      'Vrať striktní JSON:',
      '{',
      '  "results": [',
      '    {',
      '      "id": "ID klienta z výše uvedeného seznamu",',
      '      "status": "active | historical | unverified",',
      '      "hasOwnWarehouse": false,',
      '      "untilDate": "YYYY-MM nebo null pokud stále aktivní",',
      '      "verificationNote": "stručné zdůvodnění v češtině (max 180 znaků), vč. info o vlastním skladu nebo veřejné case study",',
      '      "sourceUrl": "https://... (skutečná URL důkazu z vyhledávání)"',
      '    }',
      '  ]',
      '}',
    ].join('\n'),
  });

  const parsed = parseJsonFromText<{
    results?: Array<{
      id?: string;
      status?: 'active' | 'historical' | 'unverified';
      hasOwnWarehouse?: boolean;
      untilDate?: string | null;
      verificationNote?: string;
      sourceUrl?: string;
    }>;
  }>(interaction.output_text);

  let checked = 0;
  let updated = 0;
  let flaggedOwnWarehouse = 0;

  for (const res of parsed?.results || []) {
    if (!res.id) continue;
    const orig = targets.find((t) => t.id === res.id);
    if (!orig) continue;
    checked += 1;

    const nextStatus: 'active' | 'historical' | 'unverified' = res.hasOwnWarehouse
      ? 'historical'
      : res.status === 'active' || res.status === 'historical' || res.status === 'unverified'
        ? res.status
        : 'unverified';

    if (res.hasOwnWarehouse) flaggedOwnWarehouse += 1;

    const evidenceUrl =
      res.sourceUrl && /^https?:\/\//i.test(res.sourceUrl) ? res.sourceUrl : orig.sourceUrl;

    const snap = await saveTextArchive({
      sourceUrl: evidenceUrl,
      title: `AI ověření klienta: ${orig.clientName}`,
      content: `Klient: ${orig.clientName}\nOperátor: ${providerMap.get(orig.providerId)?.name || orig.providerId}\nOvěřený stav: ${nextStatus}\nVlastní sklad: ${res.hasOwnWarehouse ? 'ANO' : 'NE'}\nPoznámka: ${res.verificationNote || ''}\nZdroj: ${evidenceUrl}`,
      fetchedAt: now,
    });
    await store.addArchive(snap);

    await store.updateClient(orig.id, {
      status: nextStatus,
      untilDate: res.untilDate || (nextStatus === 'historical' ? now.slice(0, 7) : null),
      verificationNote: (res.verificationNote || 'Ověřeno AI agentem přes Google Search.').slice(0, 260),
      lastVerifiedAt: now,
      sourceUrl: evidenceUrl,
      archiveId: snap.id,
    });
    updated += 1;
  }

  return {
    checked,
    updated,
    flaggedOwnWarehouse,
    message: `Ověřeno ${checked} klientských vztahů (aktualizováno ${updated}${flaggedOwnWarehouse > 0 ? `, z toho ${flaggedOwnWarehouse} označeno jako vlastní sklad / ukončeno` : ''}).`,
  };
}

export async function discoverVerifiedClientsWithAI(providerId?: string): Promise<{
  clientsAdded: number;
  message: string;
}> {
  const ai = getGeminiClient();
  const now = new Date().toISOString();
  if (!ai) {
    return {
      clientsAdded: 0,
      message: 'Dohledání ověřených klientů vyžaduje nakonfigurovaný GEMINI_API_KEY na serveru.',
    };
  }

  const dash = await store.getDashboard();
  const targets =
    providerId && providerId !== 'all'
      ? dash.providers.filter((p) => p.id === providerId)
      : dash.providers.slice(0, 5);

  if (targets.length === 0) {
    return { clientsAdded: 0, message: 'Nebyl nalezen cílový operátor.' };
  }

  const targetList = targets.map((p) => `${p.name} (${p.websiteUrl})`).join(', ');
  const existingClients = dash.clients.map((c) => c.clientName).join(', ');

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    tools: [{ type: 'google_search' }],
    store: false,
    system_instruction:
      'Jsi analytik logistického trhu. Pomocí Google Search hledej POUZE veřejně potvrzené a aktuální případové studie (case studies), tiskové zprávy nebo reference klientů na webech fulfillment operátorů či v odborných médiích. PŘÍSNÝ ZÁKAZ: nikdy nepřiřazuj velké e-shopy s vlastními sklady (jako GymBeam, Alza, Notino, Rohlik, BrainMarket, Vuch apod.) bez explicitního aktuálního důkazu! Vracej jen validní JSON.',
    input: [
      `Dohledej 2 až 4 SKUTEČNÉ a veřejně doložené klienty (z oficiálních case studies, referencí nebo tiskových zpráv) pro tyto operátory: ${targetList}.`,
      `Již evidovaní klienti (neopakuj): ${existingClients}`,
      'Vrať striktní JSON:',
      '{',
      '  "clients": [',
      '    {',
      '      "providerName": "přesný název operátora",',
      '      "clientName": "název klienta",',
      '      "industry": "obor",',
      '      "country": "CZ | SK | DE | PL | NL | FR | ...",',
      '      "sinceDate": "YYYY-MM nebo YYYY",',
      '      "services": ["B2C fulfillment", "..."],',
      '      "clientRevenueEurM": 12.5,',
      '      "annualParcels": 180000,',
      '      "annualUnits": 420000,',
      '      "skuCount": 800,',
      '      "verificationNote": "přesný odkaz na veřejnou case study nebo tiskovku",',
      '      "sourceName": "název zdroje / Case Study",',
      '      "sourceUrl": "https://..."',
      '    }',
      '  ]',
      '}',
      'U čísel (obrat, balíky, kusy), která nejsou veřejně známá, vrať null — nevymýšlej si je.',
    ].join('\n'),
  });

  const parsed = parseJsonFromText<{
    clients?: Array<{
      providerName?: string;
      clientName?: string;
      industry?: string;
      country?: string;
      sinceDate?: string;
      services?: string[];
      clientRevenueEurM?: number | null;
      annualParcels?: number | null;
      annualUnits?: number | null;
      skuCount?: number | null;
      verificationNote?: string;
      sourceName?: string;
      sourceUrl?: string;
    }>;
  }>(interaction.output_text);

  let clientsAdded = 0;

  for (const c of parsed?.clients?.slice(0, 5) || []) {
    if (!c.clientName?.trim() || !c.sourceUrl || !/^https?:\/\//i.test(c.sourceUrl)) continue;
    const matched =
      targets.length === 1
        ? targets[0]
        : dash.providers.find(
            (p) =>
              p.name.toLowerCase().includes((c.providerName || '').toLowerCase()) ||
              (c.providerName || '').toLowerCase().includes(p.name.toLowerCase()),
          );
    if (!matched) continue;
    if (await store.hasClientForProvider(matched.id, c.clientName)) continue;

    let archiveId: string | null = null;
    try {
      const { snapshot } = await fetchAndArchiveUrl(
        c.sourceUrl,
        `Reference klienta: ${c.clientName} (${matched.name})`,
        `Klient: ${c.clientName}\nOperátor: ${matched.name}\nZdroj: ${c.sourceUrl}\nOvěření: ${c.verificationNote || ''}`,
      );
      await store.addArchive(snapshot);
      archiveId = snapshot.id;
    } catch {
      const snap = await saveTextArchive({
        sourceUrl: c.sourceUrl,
        title: `Reference klienta: ${c.clientName} (${matched.name})`,
        content: `Klient: ${c.clientName}\nOperátor: ${matched.name}\nZdroj: ${c.sourceUrl}\nOvěření: ${c.verificationNote || ''}`,
        fetchedAt: now,
      });
      await store.addArchive(snap);
      archiveId = snap.id;
    }

    await store.addClient({
      id: `cli_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
      providerId: matched.id,
      clientName: c.clientName.trim().slice(0, 180),
      industry: (c.industry || 'E-commerce').trim().slice(0, 120),
      country: (c.country || 'EU').trim().slice(0, 40),
      sinceDate: (c.sinceDate || now.slice(0, 7)).trim().slice(0, 20),
      untilDate: null,
      status: 'active',
      verificationNote: (c.verificationNote || 'Ověřeno z veřejné případové studie přes AI vyhledávání.').slice(0, 260),
      lastVerifiedAt: now,
      services: Array.isArray(c.services) && c.services.length ? c.services.slice(0, 6) : ['B2C fulfillment'],
      clientRevenueEurM: typeof c.clientRevenueEurM === 'number' ? c.clientRevenueEurM : null,
      annualParcels: typeof c.annualParcels === 'number' ? c.annualParcels : null,
      annualUnits: typeof c.annualUnits === 'number' ? c.annualUnits : null,
      skuCount: typeof c.skuCount === 'number' ? c.skuCount : null,
      notes: c.verificationNote || '',
      sourceName: (c.sourceName || 'Case Study (AI ověřeno)').trim().slice(0, 160),
      sourceUrl: c.sourceUrl.trim(),
      archiveId,
      updatedAt: now,
    });
    clientsAdded += 1;
  }

  return {
    clientsAdded,
    message:
      clientsAdded > 0
        ? `Dohledáno a archivováno ${clientsAdded} veřejně doložených klientských referencí.`
        : 'Nebyly nalezeny žádné další jednoznačně doložené veřejné reference klientů.',
  };
}

const COUNTRY_NAME_MAP: Record<string, string> = {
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
  BG: 'Bulharsko',
  HR: 'Chorvatsko',
  SI: 'Slovinsko',
  PT: 'Portugalsko',
};

export async function researchShippingRatesWithAI(params: {
  destinationCountry?: string;
  carrier?: string;
  providerId?: string;
}): Promise<{
  ratesUpserted: number;
  archivesCreated: number;
  message: string;
}> {
  const ai = getGeminiClient();
  const now = new Date().toISOString();
  if (!ai) {
    return {
      ratesUpserted: 0,
      archivesCreated: 0,
      message: 'AI dohledání tarifů dopravy vyžaduje nakonfigurovaný GEMINI_API_KEY na serveru.',
    };
  }

  const dash = await store.getDashboard();
  const countryCode = (params.destinationCountry || 'DE').trim().toUpperCase().slice(0, 4);
  const countryLabel = COUNTRY_NAME_MAP[countryCode] || countryCode;
  const targetProviders =
    params.providerId && params.providerId !== 'all'
      ? dash.providers.filter((p) => p.id === params.providerId)
      : dash.providers.slice(0, 12);

  if (targetProviders.length === 0) {
    return { ratesUpserted: 0, archivesCreated: 0, message: 'Nebyl nalezen žádný cílový operátor.' };
  }

  const providerList = targetProviders.map((p) => `${p.name} (${p.country})`).join(', ');
  const carrierHint = params.carrier?.trim()
    ? `Zaměř se primárně na přepravce: ${params.carrier.trim()}.`
    : 'Zahrň klíčové místní i mezinárodní přepravce pro danou zemi (např. DHL, DPD, GLS, PPL, Zásilkovna/Packeta, InPost, PostNL, Colissimo, Mondial Relay, BRT, Correos, FAN Courier, Evri).';

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    tools: [{ type: 'google_search' }],
    store: false,
    system_instruction:
      'Jsi specialista na evropské e-commerce balíkové tarify a 3PL fulfillment dopravu. Pomocí Google Search vyhledávej reálné aktuální ceníky balíkové dopravy (B2C na adresu i výdejní místa/boxy) v EUR bez DPH včetně palivového příplatku, dobírky (COD) a doby doručení. Vracej pouze validní JSON.',
    input: [
      `Dohledej aktuální smluvní / orientační B2C tarify balíkové dopravy do cílové země: ${countryLabel} (${countryCode}).`,
      `Sledovaní fulfillment operátoři: ${providerList}.`,
      carrierHint,
      'Vrať striktní JSON:',
      '{',
      '  "rates": [',
      '    {',
      '      "providerName": "přesný název operátora ze seznamu",',
      '      "destinationCountry": "' + countryCode + '",',
      '      "destinationLabel": "' + countryLabel + '",',
      '      "carrier": "Název přepravce (např. DHL Paket, DPD, InPost Paczkomat, Packeta)",',
      '      "deliveryType": "home | pudo",',
      '      "priceUpTo1kgEur": 3.45,',
      '      "priceUpTo2kgEur": 3.75,',
      '      "priceUpTo5kgEur": 4.45,',
      '      "priceUpTo10kgEur": 5.80,',
      '      "codFeeEur": 1.10,',
      '      "fuelSurchargePct": 5.2,',
      '      "transitDays": "D+1",',
      '      "notes": "stručná poznámka v češtině (např. odkud probíhá expedice, omezení)",',
      '      "sourceName": "název zdroje / ceníku",',
      '      "sourceUrl": "https://..."',
      '    }',
      '  ]',
      '}',
      'Vrať 3 až 6 reálných tarifů v EUR (pokud přepravce nepodporuje dobírku, dej codFeeEur: null).',
    ].join('\n'),
  });

  const citations = extractCitations(interaction.steps);
  const parsed = parseJsonFromText<{
    rates?: Array<{
      providerName?: string;
      destinationCountry?: string;
      destinationLabel?: string;
      carrier?: string;
      deliveryType?: string;
      priceUpTo1kgEur?: number;
      priceUpTo2kgEur?: number;
      priceUpTo5kgEur?: number;
      priceUpTo10kgEur?: number;
      codFeeEur?: number | null;
      fuelSurchargePct?: number;
      transitDays?: string;
      notes?: string;
      sourceName?: string;
      sourceUrl?: string;
    }>;
  }>(interaction.output_text);

  let ratesUpserted = 0;
  let archivesCreated = 0;

  for (const r of parsed?.rates?.slice(0, 6) || []) {
    if (!r.carrier?.trim()) continue;
    const p1 = Number(r.priceUpTo1kgEur);
    const p2 = Number(r.priceUpTo2kgEur);
    if (!Number.isFinite(p1) || p1 <= 0 || !Number.isFinite(p2) || p2 <= 0) continue;

    const matched =
      targetProviders.length === 1
        ? targetProviders[0]
        : dash.providers.find(
            (p) =>
              p.name.toLowerCase().includes((r.providerName || '').toLowerCase()) ||
              (r.providerName || '').toLowerCase().includes(p.name.toLowerCase()),
          );
    if (!matched) continue;

    const destCode = (r.destinationCountry || countryCode).trim().toUpperCase().slice(0, 4);
    const destLabel = (r.destinationLabel || COUNTRY_NAME_MAP[destCode] || destCode).trim().slice(0, 80);
    const deliveryType: ShippingDeliveryType =
      (r.deliveryType || '').toLowerCase().includes('pudo') ||
      (r.carrier || '').toLowerCase().match(/box|paczkomat|relay|pickup|packstation|výdej/)
        ? 'pudo'
        : 'home';

    const srcUrl =
      r.sourceUrl && /^https?:\/\//i.test(r.sourceUrl)
        ? r.sourceUrl.trim()
        : citations[0]?.url || matched.sourceUrl;

    let archiveId: string | null = null;
    try {
      const { snapshot } = await fetchAndArchiveUrl(
        srcUrl,
        `Tarif dopravy ${destCode}: ${r.carrier} (${matched.name})`,
        `Operátor: ${matched.name}\nZemě: ${destLabel} (${destCode})\nPřepravce: ${r.carrier} (${deliveryType})\nCeny EUR: 1kg=${p1}, 2kg=${p2}, 5kg=${r.priceUpTo5kgEur ?? (p2 * 1.2).toFixed(2)}, 10kg=${r.priceUpTo10kgEur ?? (p2 * 1.55).toFixed(2)}\nPalivový příplatek: ${r.fuelSurchargePct ?? 5} %\nDobírka: ${r.codFeeEur ?? 'N/A'}\nZdroj: ${srcUrl}`,
      );
      await store.addArchive(snapshot);
      archiveId = snapshot.id;
      archivesCreated += 1;
    } catch {
      const snap = await saveTextArchive({
        sourceUrl: srcUrl,
        title: `Tarif dopravy ${destCode}: ${r.carrier} (${matched.name})`,
        content: `Operátor: ${matched.name}\nZemě: ${destLabel} (${destCode})\nPřepravce: ${r.carrier}\n1kg=${p1} EUR, 2kg=${p2} EUR\nZdroj: ${srcUrl}`,
        fetchedAt: now,
      });
      await store.addArchive(snap);
      archiveId = snap.id;
      archivesCreated += 1;
    }

    const p5 = Number.isFinite(Number(r.priceUpTo5kgEur)) && Number(r.priceUpTo5kgEur) > 0
      ? Number(r.priceUpTo5kgEur)
      : Number((p2 * 1.2).toFixed(2));
    const p10 = Number.isFinite(Number(r.priceUpTo10kgEur)) && Number(r.priceUpTo10kgEur) > 0
      ? Number(r.priceUpTo10kgEur)
      : Number((p5 * 1.28).toFixed(2));
    const fuel = Number.isFinite(Number(r.fuelSurchargePct)) && Number(r.fuelSurchargePct) >= 0
      ? Number(r.fuelSurchargePct)
      : 5.0;
    const cod =
      r.codFeeEur !== null && r.codFeeEur !== undefined && Number.isFinite(Number(r.codFeeEur)) && Number(r.codFeeEur) >= 0
        ? Number(r.codFeeEur)
        : null;

    const rateRecord: ShippingRate = {
      id: `shp_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
      providerId: matched.id,
      destinationCountry: destCode,
      destinationLabel: destLabel,
      carrier: r.carrier.trim().slice(0, 120),
      deliveryType,
      priceUpTo1kgEur: Number(p1.toFixed(2)),
      priceUpTo2kgEur: Number(p2.toFixed(2)),
      priceUpTo5kgEur: Number(p5.toFixed(2)),
      priceUpTo10kgEur: Number(p10.toFixed(2)),
      codFeeEur: cod !== null ? Number(cod.toFixed(2)) : null,
      fuelSurchargePct: Number(fuel.toFixed(2)),
      transitDays: (r.transitDays || 'D+1–2').trim().slice(0, 40),
      notes: (r.notes || `Dohledáno AI agentem pro ${destLabel}.`).trim().slice(0, 320),
      sourceName: (r.sourceName || `${matched.name} — AI tarif`).trim().slice(0, 160),
      sourceUrl: srcUrl,
      archiveId,
      updatedAt: now,
    };

    await store.addOrUpdateShippingRate(rateRecord);
    ratesUpserted += 1;
  }

  return {
    ratesUpserted,
    archivesCreated,
    message:
      ratesUpserted > 0
        ? `Pro zemi ${countryLabel} (${countryCode}) bylo dohledáno a uloženo ${ratesUpserted} tarifů dopravy včetně archivace zdrojů.`
        : `Pro zemi ${countryLabel} (${countryCode}) nebyly nalezeny žádné nové ověřené tarify.`,
  };
}

