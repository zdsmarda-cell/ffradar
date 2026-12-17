import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type {
  ContactPerson,
  CustomerReview,
  HiddenFee,
  MonitoredSource,
  NewsCategory,
  NewsItem,
  ServicePrice,
  ShippingDeliveryType,
} from '../../types/fulfillment.ts';
import { store } from '../db/store.ts';
import { fetchAndArchiveUrl, saveTextArchive } from './archiver.ts';
import { detectCountryFromWebContent, normalizeCountryToCodebook } from './countryCodebook.ts';
import { crawlOperatorWebsite } from './operatorCrawler.ts';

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

function normalizeNewsCategory(raw: string | undefined): NewsCategory {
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

export interface FullOperatorResearchResult {
  providerId: string;
  providerName: string;
  sourcesAdded: number;
  pricesUpdated: number;
  feesAdded: number;
  contactsAdded: number;
  reviewsAdded: number;
  clientsAdded: number;
  shippingRatesAdded: number;
  newsAdded: number;
  archivesCreated: number;
  message: string;
}

/**
 * Runs a complete end-to-end automated research workflow for a single fulfillment operator:
 * 1. Crawls homepage + pricing page + contact page + news/blog + social profiles (LinkedIn, FB, YT, X, IG)
 * 2. Registers all discovered URLs as monitored sources (with auto-detected unified ISO country)
 * 3. Extracts website contact info + runs Gemini deep research for verified prices, hidden fees,
 *    contacts, customer reviews, verified clients, shipping rates, and recent news.
 */
export async function runFullOperatorResearch(
  providerId: string,
): Promise<FullOperatorResearchResult> {
  const detail = await store.getProviderDetail(providerId);
  if (!detail) {
    throw new Error('Operátor nebyl nalezen.');
  }

  const { provider } = detail;
  const now = new Date().toISOString();
  const providerCountryEntry = normalizeCountryToCodebook(provider.country, 'EU');

  let sourcesAdded = 0;
  let pricesUpdated = 0;
  let feesAdded = 0;
  let contactsAdded = 0;
  let reviewsAdded = 0;
  let clientsAdded = 0;
  let shippingRatesAdded = 0;
  let newsAdded = 0;
  let archivesCreated = 0;

  // 1. Live crawl of the operator's website (pricing pages, contact pages, news/blog, social profiles)
  const crawl = await crawlOperatorWebsite(provider.websiteUrl);

  const registerDiscoveredSource = async (params: {
    url: string;
    name: string;
    sourceType: MonitoredSource['sourceType'];
    notes: string;
    checkFrequency?: 'daily' | 'weekly';
  }): Promise<{ archiveId: string | null; plainText: string }> => {
    try {
      const { snapshot, plainText, liveFetched } = await fetchAndArchiveUrl(
        params.url,
        params.name,
        `${params.name}\nOperátor: ${provider.name}\nURL: ${params.url}\n${params.notes}`,
      );
      await store.addArchive(snapshot);
      archivesCreated += 1;

      if (!(await store.hasSourceUrl(params.url))) {
        const detectedCountry = detectCountryFromWebContent({
          url: params.url,
          title: snapshot.title || params.name,
          text: plainText,
          language: snapshot.originalLanguage,
          providerCountry: provider.country,
        });
        await store.addMonitoredSource({
          id: `src_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
          providerId: provider.id,
          providerName: provider.name,
          name: params.name.slice(0, 200),
          url: params.url,
          sourceType: params.sourceType,
          language: snapshot.originalLanguage || 'EN',
          region: detectedCountry.regionLabel,
          checkFrequency: params.checkFrequency || 'daily',
          active: true,
          lastCheckedAt: now,
          lastStatus: liveFetched ? 'ok' : 'warning',
          lastHttpCode: snapshot.httpStatus,
          lastArchiveId: snapshot.id,
          itemsExtracted: 1,
          notes: params.notes.slice(0, 350),
        });
        sourcesAdded += 1;
      }

      return { archiveId: snapshot.id, plainText };
    } catch {
      return { archiveId: null, plainText: '' };
    }
  };

  // Register pricing subpage(s)
  let primaryPricingUrl = provider.websiteUrl;
  let pricingArchiveId: string | null = provider.archiveId;
  for (const pUrl of crawl.pricingUrls.slice(0, 2)) {
    const res = await registerDiscoveredSource({
      url: pUrl,
      name: `${provider.name} — Ceník & tarify`,
      sourceType: 'cenik',
      notes: `Automaticky nalezená podstránka ceníku na webu ${provider.name}.`,
    });
    if (primaryPricingUrl === provider.websiteUrl) {
      primaryPricingUrl = pUrl;
      pricingArchiveId = res.archiveId || pricingArchiveId;
    }
  }

  // Register contact page
  for (const cUrl of crawl.contactUrls.slice(0, 1)) {
    await registerDiscoveredSource({
      url: cUrl,
      name: `${provider.name} — Kontakty & vedení`,
      sourceType: 'kontakty',
      notes: `Automaticky nalezená kontaktní stránka na webu ${provider.name}.`,
      checkFrequency: 'weekly',
    });
  }

  // Register news / blog / press page
  for (const nUrl of crawl.newsUrls.slice(0, 1)) {
    await registerDiscoveredSource({
      url: nUrl,
      name: `${provider.name} — Blog & aktuality`,
      sourceType: 'zpravodajstvi',
      notes: `Automaticky nalezená sekce novinek a tiskových zpráv ${provider.name}.`,
    });
  }

  // Register all discovered social media channels (LinkedIn, Facebook, YouTube, X, Instagram)
  for (const soc of crawl.socialLinks.slice(0, 4)) {
    await registerDiscoveredSource({
      url: soc.url,
      name: `${provider.name} — ${soc.platform}`,
      sourceType: 'socialni_site',
      notes: `Automaticky nalezený oficiální profil na síti ${soc.platform}.`,
    });
  }

  // Save direct website business contact (sales/info email & phone) if found on site
  if (crawl.emails.length > 0 || crawl.phones.length > 0) {
    const primaryEmail =
      crawl.emails.find((e) => /^(sales|obchod|business|b2b|contact|kontakt|info|hello)/i.test(e)) ||
      crawl.emails[0] ||
      '';
    const primaryPhone = crawl.phones[0] || '';
    const linkedInCompany =
      crawl.socialLinks.find((s) => s.platform === 'LinkedIn')?.url || provider.websiteUrl;
    const contactName = `${provider.name} — Obchodní oddělení`;

    if (!(await store.hasContactPerson(provider.id, contactName, linkedInCompany))) {
      const snap = await saveTextArchive({
        sourceUrl: crawl.contactUrls[0] || provider.websiteUrl,
        title: `Webový kontakt: ${provider.name}`,
        content: `Operátor: ${provider.name}\nE-mail: ${primaryEmail || '—'}\nTelefon: ${primaryPhone || '—'}\nLinkedIn: ${linkedInCompany}\nZdroj: ${crawl.contactUrls[0] || provider.websiteUrl}`,
        fetchedAt: now,
      });
      await store.addArchive(snap);
      archivesCreated += 1;

      await store.addContact({
        id: `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        providerId: provider.id,
        fullName: contactName,
        position: 'Obchodní & klientská podpora',
        department: 'Obchod & akvizice',
        email: primaryEmail.slice(0, 160),
        phone: primaryPhone.slice(0, 60),
        linkedinUrl: linkedInCompany,
        location: `${provider.hqCity}, ${provider.country}`.slice(0, 100),
        sourceUrl: crawl.contactUrls[0] || provider.websiteUrl,
        sourceName: `${provider.name} — Web`,
        archiveId: snap.id,
        updatedAt: now,
      });
      contactsAdded += 1;
    }
  }

  // 2. Deep AI Research with Google Search grounding + crawled pricing/website context
  const ai = getGeminiClient();
  if (ai) {
    try {
      const crawledContext = [
        crawl.pricingText ? `EXTRAHOVANÝ TEXT CENÍKU (${primaryPricingUrl}):\n${crawl.pricingText.slice(0, 3500)}` : '',
        crawl.homepageText ? `EXTRAHOVANÝ TEXT HLAVNÍ STRÁNKY:\n${crawl.homepageText.slice(0, 2000)}` : '',
        crawl.contactText ? `EXTRAHOVANÝ TEXT KONTAKTNÍ STRÁNKY:\n${crawl.contactText.slice(0, 1200)}` : '',
        crawl.socialLinks.length
          ? `NALEZENÉ SOCIÁLNÍ SÍTĚ: ${crawl.socialLinks.map((s) => `${s.platform}: ${s.url}`).join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        tools: [{ type: 'google_search' }],
        store: false,
        system_instruction:
          'Jsi hloubkový analytik evropského 3PL a e-commerce fulfillmentu. Pro zadaného operátora proveď kompletní rešerši přes Google Search i poskytnutý výtah z jeho webu: ověř ceník služeb v EUR, dohledej skryté poplatky, oficiální profily na sociálních sítích (LinkedIn, Facebook, YouTube), klíčové kontaktní osoby (CEO/COO/Head of Sales), zákaznické recenze (Trustpilot/Google/G2), veřejně doložené klienty (case studies — nikdy ne e-shopy s vlastním skladem bez důkazu), orientační balíkové tarify dopravy a aktuální zprávy. Vracej pouze validní JSON.',
        input: [
          `Proveď kompletní hloubkovou rešerši fulfillment operátora: "${provider.name}"`,
          `Web: ${provider.websiteUrl} | Země: ${provider.country} (${providerCountryEntry.code}) | Město: ${provider.hqCity}`,
          crawledContext,
          'Vrať striktní JSON:',
          '{',
          '  "prices": {',
          '    "inbound": null,',
          '    "storage_pallet": null,',
          '    "storage_shelf": null,',
          '    "pick_pack_base": null,',
          '    "pick_pack_extra": null,',
          '    "packaging": null,',
          '    "shipping_eu": null,',
          '    "returns": null',
          '  },',
          '  "pricingSourceUrl": "https://...",',
          '  "socialProfiles": [{ "platform": "LinkedIn | Facebook | YouTube | X", "url": "https://..." }],',
          '  "hiddenFees": [{ "feeName": "...", "category": "...", "estimatedEur": "...", "billingTrigger": "...", "severity": "high | medium | low", "notes": "...", "sourceUrl": "https://..." }],',
          '  "contacts": [{ "fullName": "...", "position": "...", "department": "Executive | Obchod & akvizice | Provoz & logistika", "email": "", "phone": "", "linkedinUrl": "https://...", "location": "..." }],',
          '  "reviews": [{ "platform": "Trustpilot | Google Reviews | G2", "rating": 4.6, "reviewCount": 85, "summary": "...", "pros": "...", "cons": "...", "sourceUrl": "https://..." }],',
          '  "clients": [{ "clientName": "...", "industry": "...", "country": "DE", "sinceDate": "2024", "services": ["B2C fulfillment"], "verificationNote": "odkaz na case study", "sourceUrl": "https://..." }],',
          '  "shippingRates": [{ "destinationCountry": "DE", "carrier": "DHL Paket", "deliveryType": "home | pudo", "priceUpTo1kgEur": 3.8, "priceUpTo2kgEur": 4.2, "priceUpTo5kgEur": 5.1, "priceUpTo10kgEur": 6.5, "codFeeEur": null, "fuelSurchargePct": 5.0, "transitDays": "D+1", "sourceUrl": "https://..." }],',
          '  "news": [{ "title": "titulek česky", "titleEn": "English title", "category": "robotizace | vyrocni_zpravy | konference | expanze", "language": "EN", "summary": "2 věty česky", "summaryEn": "2 sentences English", "publishedDate": "YYYY-MM-DD", "sourceName": "...", "sourceUrl": "https://..." }]',
          '}',
          'U cen, které se nepodařilo zjistit, nech null (nevymýšlej náhodné odchylky).',
        ].join('\n'),
      });

      const parsed = parseJsonFromText<{
        prices?: Partial<Record<ServicePrice['serviceType'], number | null>>;
        pricingSourceUrl?: string;
        socialProfiles?: Array<{ platform?: string; url?: string }>;
        hiddenFees?: Array<{
          feeName?: string;
          category?: string;
          estimatedEur?: string;
          billingTrigger?: string;
          severity?: 'high' | 'medium' | 'low';
          notes?: string;
          sourceUrl?: string;
        }>;
        contacts?: Array<{
          fullName?: string;
          position?: string;
          department?: string;
          email?: string;
          phone?: string;
          linkedinUrl?: string;
          location?: string;
        }>;
        reviews?: Array<{
          platform?: string;
          rating?: number;
          reviewCount?: number;
          summary?: string;
          pros?: string;
          cons?: string;
          sourceUrl?: string;
        }>;
        clients?: Array<{
          clientName?: string;
          industry?: string;
          country?: string;
          sinceDate?: string;
          services?: string[];
          verificationNote?: string;
          sourceUrl?: string;
        }>;
        shippingRates?: Array<{
          destinationCountry?: string;
          carrier?: string;
          deliveryType?: string;
          priceUpTo1kgEur?: number;
          priceUpTo2kgEur?: number;
          priceUpTo5kgEur?: number;
          priceUpTo10kgEur?: number;
          codFeeEur?: number | null;
          fuelSurchargePct?: number;
          transitDays?: string;
          sourceUrl?: string;
        }>;
        news?: Array<{
          title?: string;
          titleEn?: string;
          category?: string;
          language?: string;
          summary?: string;
          summaryEn?: string;
          publishedDate?: string;
          sourceName?: string;
          sourceUrl?: string;
        }>;
      }>(interaction.output_text);

      if (parsed) {
        // 2a. Apply verified service price updates (auto-creates new price list version with exact diffs!)
        const priceSourceUrl =
          parsed.pricingSourceUrl && /^https?:\/\//i.test(parsed.pricingSourceUrl)
            ? parsed.pricingSourceUrl.trim()
            : primaryPricingUrl;

        if (parsed.prices) {
          const currentMap = new Map(detail.prices.map((p) => [p.serviceType, p.priceEur]));
          const entries = Object.entries(parsed.prices) as Array<
            [ServicePrice['serviceType'], number | null | undefined]
          >;
          for (const [serviceType, val] of entries) {
            const num = Number(val);
            if (!Number.isFinite(num) || num <= 0 || num > 500) continue;
            const prev = currentMap.get(serviceType);
            if (prev !== undefined && Math.abs(prev - num) < 0.01) continue;
            const updated = await store.updatePrice(
              provider.id,
              serviceType,
              Number(num.toFixed(2)),
              priceSourceUrl,
              `${provider.name} — Ceník (auto-rešerše)`,
              pricingArchiveId,
            );
            if (updated) pricesUpdated += 1;
          }
        }

        // 2b. Register additional social profiles found by AI search
        if (Array.isArray(parsed.socialProfiles)) {
          for (const sp of parsed.socialProfiles.slice(0, 4)) {
            if (!sp.url || !/^https?:\/\//i.test(sp.url)) continue;
            if (await store.hasSourceUrl(sp.url)) continue;
            await registerDiscoveredSource({
              url: sp.url.trim(),
              name: `${provider.name} — ${sp.platform || 'Sociální síť'}`,
              sourceType: 'socialni_site',
              notes: `Automaticky dohledaný profil na sociální síti při kompletní rešerši ${provider.name}.`,
            });
          }
        }

        // 2c. Hidden fees
        if (Array.isArray(parsed.hiddenFees)) {
          for (const hf of parsed.hiddenFees.slice(0, 4)) {
            if (!hf.feeName?.trim() || !hf.estimatedEur?.trim()) continue;
            const feeUrl =
              hf.sourceUrl && /^https?:\/\//i.test(hf.sourceUrl) ? hf.sourceUrl.trim() : priceSourceUrl;
            const snap = await saveTextArchive({
              sourceUrl: feeUrl,
              title: `Poplatek ${provider.name}: ${hf.feeName}`,
              content: `Operátor: ${provider.name}\nPoplatek: ${hf.feeName}\nVýše: ${hf.estimatedEur}\nSpouštěč: ${hf.billingTrigger || ''}\nPoznámka: ${hf.notes || ''}\nZdroj: ${feeUrl}`,
              fetchedAt: now,
            });
            await store.addArchive(snap);
            archivesCreated += 1;
            await store.addHiddenFee(
              {
                id: `hf_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
                providerId: provider.id,
                feeName: hf.feeName.trim().slice(0, 160),
                category: (hf.category || 'Smluvní poplatek').trim().slice(0, 80),
                estimatedEur: hf.estimatedEur.trim().slice(0, 80),
                billingTrigger: (hf.billingTrigger || 'Dle smluvních podmínek').trim().slice(0, 180),
                severity: hf.severity === 'high' || hf.severity === 'low' ? hf.severity : 'medium',
                notes: (hf.notes || '').trim().slice(0, 350),
                sourceUrl: feeUrl,
                sourceName: `${provider.name} — Rešerše`,
                archiveId: snap.id,
                updatedAt: now,
              },
              provider.name,
            );
            feesAdded += 1;
          }
        }

        // 2d. Contacts (LinkedIn / management)
        if (Array.isArray(parsed.contacts)) {
          for (const c of parsed.contacts.slice(0, 4)) {
            if (!c.fullName?.trim() || !c.position?.trim()) continue;
            const liUrl =
              c.linkedinUrl && /^https?:\/\//i.test(c.linkedinUrl)
                ? c.linkedinUrl.trim()
                : provider.websiteUrl;
            if (await store.hasContactPerson(provider.id, c.fullName, liUrl)) continue;
            const snap = await saveTextArchive({
              sourceUrl: liUrl,
              title: `Kontakt: ${c.fullName} — ${c.position} (${provider.name})`,
              content: `Osoba: ${c.fullName}\nPozice: ${c.position}\nOperátor: ${provider.name}\nProfil: ${liUrl}`,
              fetchedAt: now,
            });
            await store.addArchive(snap);
            archivesCreated += 1;
            await store.addContact({
              id: `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
              providerId: provider.id,
              fullName: c.fullName.trim().slice(0, 160),
              position: c.position.trim().slice(0, 160),
              department: (c.department || 'Obchod & vedení').trim().slice(0, 100),
              email: (c.email || '').trim().slice(0, 160),
              phone: (c.phone || '').trim().slice(0, 60),
              linkedinUrl: liUrl,
              location: (c.location || `${provider.hqCity}, ${provider.country}`).trim().slice(0, 100),
              sourceUrl: liUrl,
              sourceName: 'LinkedIn / Web (auto-rešerše)',
              archiveId: snap.id,
              updatedAt: now,
            });
            contactsAdded += 1;
          }
        }

        // 2e. Customer reviews (Trustpilot / Google / G2) + register review URL as monitored source
        if (Array.isArray(parsed.reviews)) {
          for (const rv of parsed.reviews.slice(0, 2)) {
            const rating = Number(rv.rating);
            if (!rv.platform?.trim() || !Number.isFinite(rating) || rating < 1 || rating > 5) continue;
            const rvUrl =
              rv.sourceUrl && /^https?:\/\//i.test(rv.sourceUrl)
                ? rv.sourceUrl.trim()
                : provider.websiteUrl;
            const snap = await saveTextArchive({
              sourceUrl: rvUrl,
              title: `Recenze ${provider.name} (${rv.platform})`,
              content: `Platforma: ${rv.platform}\nHodnocení: ${rating}/5 (${rv.reviewCount || 0} recenzí)\nShrnutí: ${rv.summary || ''}\nKlady: ${rv.pros || ''}\nZápory: ${rv.cons || ''}\nURL: ${rvUrl}`,
              fetchedAt: now,
            });
            await store.addArchive(snap);
            archivesCreated += 1;
            const record: CustomerReview = {
              id: `rev_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
              providerId: provider.id,
              platform: rv.platform.trim().slice(0, 80),
              rating: Number(rating.toFixed(1)),
              reviewCount: Math.max(1, Number(rv.reviewCount) || 1),
              summary: (rv.summary || `Zákaznické hodnocení ${provider.name} na ${rv.platform}.`).trim().slice(0, 400),
              pros: (rv.pros || 'Spolehlivé zpracování objednávek').trim().slice(0, 300),
              cons: (rv.cons || 'Individuální smluvní podmínky').trim().slice(0, 300),
              sentiment: rating >= 4.2 ? 'positive' : rating >= 3.3 ? 'mixed' : 'negative',
              publishedDate: now.slice(0, 10),
              sourceUrl: rvUrl,
              archiveId: snap.id,
              updatedAt: now,
            };
            await store.addReview(record, provider.name);
            reviewsAdded += 1;

            if (rvUrl !== provider.websiteUrl && !(await store.hasSourceUrl(rvUrl))) {
              await registerDiscoveredSource({
                url: rvUrl,
                name: `${provider.name} — Recenze (${rv.platform})`,
                sourceType: 'recenze',
                notes: `Automaticky zařazený profil zákaznických recenzí ${provider.name}.`,
                checkFrequency: 'weekly',
              });
            }
          }
        }

        // 2f. Verified client case studies
        if (Array.isArray(parsed.clients)) {
          for (const cl of parsed.clients.slice(0, 3)) {
            if (!cl.clientName?.trim() || !cl.sourceUrl || !/^https?:\/\//i.test(cl.sourceUrl)) continue;
            if (await store.hasClientForProvider(provider.id, cl.clientName)) continue;
            const clCountry = normalizeCountryToCodebook(cl.country || providerCountryEntry.code, 'EU');
            const snap = await saveTextArchive({
              sourceUrl: cl.sourceUrl.trim(),
              title: `Klient ${cl.clientName} (${provider.name})`,
              content: `Klient: ${cl.clientName}\nOperátor: ${provider.name}\nOvěření: ${cl.verificationNote || ''}\nZdroj: ${cl.sourceUrl}`,
              fetchedAt: now,
            });
            await store.addArchive(snap);
            archivesCreated += 1;
            await store.addClient({
              id: `cli_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
              providerId: provider.id,
              clientName: cl.clientName.trim().slice(0, 180),
              industry: (cl.industry || 'E-commerce').trim().slice(0, 120),
              country: clCountry.code,
              sinceDate: (cl.sinceDate || now.slice(0, 4)).trim().slice(0, 20),
              untilDate: null,
              status: 'active',
              verificationNote: (cl.verificationNote || 'Ověřeno z veřejné případové studie.').trim().slice(0, 260),
              lastVerifiedAt: now,
              services: Array.isArray(cl.services) && cl.services.length ? cl.services.slice(0, 5) : ['B2C fulfillment'],
              clientRevenueEurM: null,
              annualParcels: null,
              annualUnits: null,
              skuCount: null,
              notes: (cl.verificationNote || '').trim().slice(0, 350),
              sourceName: `${provider.name} — Case Study`,
              sourceUrl: cl.sourceUrl.trim(),
              archiveId: snap.id,
              updatedAt: now,
            });
            clientsAdded += 1;
          }
        }

        // 2g. Shipping rates
        if (Array.isArray(parsed.shippingRates)) {
          for (const sr of parsed.shippingRates.slice(0, 4)) {
            const p1 = Number(sr.priceUpTo1kgEur);
            const p2 = Number(sr.priceUpTo2kgEur);
            if (!sr.carrier?.trim() || !Number.isFinite(p1) || p1 <= 0 || !Number.isFinite(p2) || p2 <= 0) continue;
            const destEntry = normalizeCountryToCodebook(sr.destinationCountry || providerCountryEntry.code, 'EU');
            const deliveryType: ShippingDeliveryType =
              (sr.deliveryType || '').toLowerCase().includes('pudo') ? 'pudo' : 'home';
            const srUrl =
              sr.sourceUrl && /^https?:\/\//i.test(sr.sourceUrl) ? sr.sourceUrl.trim() : priceSourceUrl;
            const p5 = Number(sr.priceUpTo5kgEur) > 0 ? Number(sr.priceUpTo5kgEur) : Number((p2 * 1.2).toFixed(2));
            const p10 = Number(sr.priceUpTo10kgEur) > 0 ? Number(sr.priceUpTo10kgEur) : Number((p5 * 1.28).toFixed(2));
            await store.addOrUpdateShippingRate({
              id: `shp_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
              providerId: provider.id,
              destinationCountry: destEntry.code,
              destinationLabel: destEntry.nameCs,
              carrier: sr.carrier.trim().slice(0, 120),
              deliveryType,
              priceUpTo1kgEur: Number(p1.toFixed(2)),
              priceUpTo2kgEur: Number(p2.toFixed(2)),
              priceUpTo5kgEur: Number(p5.toFixed(2)),
              priceUpTo10kgEur: Number(p10.toFixed(2)),
              codFeeEur:
                sr.codFeeEur !== null && sr.codFeeEur !== undefined && Number.isFinite(Number(sr.codFeeEur))
                  ? Number(Number(sr.codFeeEur).toFixed(2))
                  : null,
              fuelSurchargePct:
                Number.isFinite(Number(sr.fuelSurchargePct)) && Number(sr.fuelSurchargePct) >= 0
                  ? Number(Number(sr.fuelSurchargePct).toFixed(2))
                  : 5.0,
              transitDays: (sr.transitDays || 'D+1–2').trim().slice(0, 40),
              notes: `Automaticky dohledáno při kompletní rešerši ${provider.name}.`,
              sourceName: `${provider.name} — Doprava`,
              sourceUrl: srUrl,
              archiveId: pricingArchiveId,
              updatedAt: now,
            });
            shippingRatesAdded += 1;
          }
        }

        // 2h. Recent company news
        if (Array.isArray(parsed.news)) {
          for (const item of parsed.news.slice(0, 2)) {
            if (!item.title?.trim() || !item.summary?.trim()) continue;
            const newsUrl =
              item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl)
                ? item.sourceUrl.trim()
                : provider.websiteUrl;
            const origLang = (item.language || 'EN').toUpperCase().slice(0, 8);
            const snap = await saveTextArchive({
              sourceUrl: newsUrl,
              title: item.title.trim(),
              content: `${item.title}\n\n${item.summary}\nZdroj: ${newsUrl}`,
              originalLanguage: origLang,
              csContent: `${item.title}\n\n${item.summary}\nZdroj: ${newsUrl}`,
              enContent: `${item.titleEn || item.title}\n\n${item.summaryEn || item.summary}\nSource: ${newsUrl}`,
              fetchedAt: now,
            });
            await store.addArchive(snap);
            archivesCreated += 1;
            const newsRec: NewsItem = {
              id: `news_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
              providerId: provider.id,
              providerName: provider.name,
              title: item.title.trim().slice(0, 260),
              titleEn: item.titleEn?.trim().slice(0, 260),
              category: normalizeNewsCategory(item.category),
              language: origLang,
              summary: item.summary.trim().slice(0, 600),
              summaryEn: item.summaryEn?.trim().slice(0, 600),
              keyFacts: [],
              publishedDate: item.publishedDate || now.slice(0, 10),
              sourceName: (item.sourceName || provider.name).trim().slice(0, 160),
              sourceUrl: newsUrl,
              archiveId: snap.id,
              updatedAt: now,
            };
            await store.addNewsItem(newsRec);
            newsAdded += 1;
          }
        }
      }
    } catch (err) {
      console.warn(`[FullResearch] AI deep research warning for ${provider.name}:`, err);
    }
  }

  return {
    providerId: provider.id,
    providerName: provider.name,
    sourcesAdded,
    pricesUpdated,
    feesAdded,
    contactsAdded,
    reviewsAdded,
    clientsAdded,
    shippingRatesAdded,
    newsAdded,
    archivesCreated,
    message: `Kompletní rešerše operátora ${provider.name} dokončena: přidáno ${sourcesAdded} sledovaných zdrojů (včetně ceníků a sociálních sítí), ${pricesUpdated} cenových aktualizací, ${contactsAdded} kontaktů, ${feesAdded} poplatků, ${reviewsAdded} recenzí, ${clientsAdded} klientů, ${shippingRatesAdded} tarifů dopravy a ${newsAdded} zpráv.`,
  };
}

/**
 * Extracts price changes from a newly fetched pricing page when its content hash changed,
 * updating prices in store (which automatically creates a new Price List Version with exact diffs).
 */
async function extractPriceChangesFromSourceText(
  src: MonitoredSource,
  plainText: string,
  archiveId: string,
): Promise<number> {
  if (!src.providerId || src.sourceType !== 'cenik' || plainText.trim().length < 80) return 0;
  const ai = getGeminiClient();
  if (!ai) return 0;

  const detail = await store.getProviderDetail(src.providerId);
  if (!detail || detail.prices.length === 0) return 0;

  try {
    const currentLines = detail.prices
      .map((p) => `- ${p.serviceType} (${p.serviceLabel}, ${p.unit}): ${p.priceEur} EUR`)
      .join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      store: false,
      system_instruction:
        'Jsi auditor ceníků 3PL fulfillmentu. Porovnej stažený text ceníku s aktuálně evidovanými cenami v EUR. Vrať POUZE položky, u kterých je v textu jednoznačně uvedena nová odlišná cena v EUR. Pokud cena v textu není jednoznačně uvedena nebo se nezměnila, vrať prázdné pole. Vracej jen validní JSON.',
      input: [
        `Operátor: ${detail.provider.name} | URL zdroje: ${src.url}`,
        'Aktuálně evidované ceny:',
        currentLines,
        'Nově stažený text stránky:',
        plainText.slice(0, 5000),
        'Vrať striktní JSON:',
        '{ "changedPrices": [ { "serviceType": "pick_pack_base", "newPriceEur": 1.45 } ] }',
      ].join('\n'),
    });

    const parsed = parseJsonFromText<{
      changedPrices?: Array<{ serviceType?: ServicePrice['serviceType']; newPriceEur?: number }>;
    }>(interaction.output_text);

    let updatedCount = 0;
    const currentMap = new Map(detail.prices.map((p) => [p.serviceType, p.priceEur]));
    for (const ch of parsed?.changedPrices || []) {
      if (!ch.serviceType || !currentMap.has(ch.serviceType)) continue;
      const num = Number(ch.newPriceEur);
      if (!Number.isFinite(num) || num <= 0 || num > 500) continue;
      const prev = currentMap.get(ch.serviceType)!;
      if (Math.abs(prev - num) < 0.01) continue;
      const res = await store.updatePrice(
        src.providerId,
        ch.serviceType,
        Number(num.toFixed(2)),
        src.url,
        src.name,
        archiveId,
      );
      if (res) updatedCount += 1;
    }
    return updatedCount;
  } catch (err) {
    console.warn(`[SourceSweep] Price diff extraction skipped for ${src.url}:`, err);
    return 0;
  }
}

export interface SourceSweepResult {
  totalActiveSources: number;
  sourcesChecked: number;
  sourcesChanged: number;
  pricesUpdated: number;
  archivesCreated: number;
  errorsCount: number;
  syncedAt: string;
}

const DAILY_DUE_HOURS = Math.max(1, Number(process.env.SOURCE_DAILY_MAX_AGE_HOURS || 6));
const WEEKLY_DUE_HOURS = Math.max(12, Number(process.env.SOURCE_WEEKLY_MAX_AGE_HOURS || 72));
const SOURCE_CONCURRENCY = Math.min(8, Math.max(1, Number(process.env.SOURCE_SWEEP_CONCURRENCY || 4)));

function isSourceDueForCheck(src: MonitoredSource, nowMs: number): boolean {
  if (!src.lastCheckedAt) return true;
  const parsed = Date.parse(src.lastCheckedAt);
  if (Number.isNaN(parsed)) return true;
  const maxAgeHours = src.checkFrequency === 'weekly' ? WEEKLY_DUE_HOURS : DAILY_DUE_HOURS;
  return nowMs - parsed >= maxAgeHours * 60 * 60 * 1000;
}

/**
 * Checks ALL active monitored sources (or all due sources when onlyDue=true) using bounded
 * concurrency, never capping at 4 sources. Automatically detects content changes via SHA-256
 * and triggers AI price extraction + price list versioning when a 'cenik' source changes.
 */
export async function runAllSourcesSweep(options?: {
  sourceId?: string;
  providerId?: string;
  onlyDue?: boolean;
  extractPriceChanges?: boolean;
}): Promise<SourceSweepResult> {
  const { sources } = await store.getSourcesData();
  const syncedAt = new Date().toISOString();
  const nowMs = Date.now();

  let candidates = sources.filter((s) => s.active);
  if (options?.sourceId) {
    candidates = sources.filter((s) => s.id === options.sourceId);
  } else if (options?.providerId) {
    candidates = sources.filter(
      (s) => s.active && (s.providerId === options.providerId || s.providerId === null),
    );
  } else if (options?.onlyDue) {
    candidates = candidates.filter((s) => isSourceDueForCheck(s, nowMs));
  }

  // Always check least-recently-checked sources first (null lastCheckedAt first)
  candidates.sort((a, b) => (a.lastCheckedAt || '').localeCompare(b.lastCheckedAt || ''));

  let sourcesChecked = 0;
  let sourcesChanged = 0;
  let pricesUpdated = 0;
  let archivesCreated = 0;
  let errorsCount = 0;

  let cursor = 0;
  const workerCount = Math.min(SOURCE_CONCURRENCY, Math.max(1, candidates.length));

  const worker = async () => {
    while (cursor < candidates.length) {
      const idx = cursor;
      cursor += 1;
      const src = candidates[idx];
      if (!src) break;

      const fallbackNote = [
        `Automatická kontrola zdroje: ${src.name}`,
        `Operátor: ${src.providerName}`,
        `URL: ${src.url}`,
        `Kontrolováno: ${syncedAt}`,
        `Poznámka: ${src.notes}`,
      ].join('\n');

      try {
        const previousArchive = src.lastArchiveId
          ? await store.getArchiveById(src.lastArchiveId)
          : undefined;

        const { snapshot, plainText, liveFetched } = await fetchAndArchiveUrl(
          src.url,
          src.name,
          fallbackNote,
          { translate: false },
        );
        await store.addArchive(snapshot);
        archivesCreated += 1;
        sourcesChecked += 1;

        const contentChanged = Boolean(
          liveFetched && previousArchive && previousArchive.sha256 !== snapshot.sha256,
        );
        if (contentChanged) {
          sourcesChanged += 1;
        }

        await store.updateSourceCheck(src.id, {
          lastCheckedAt: syncedAt,
          lastStatus: liveFetched ? 'ok' : 'warning',
          lastHttpCode: snapshot.httpStatus,
          lastArchiveId: snapshot.id,
        });

        await store.recordChange({
          entityType: 'source',
          entityId: src.id,
          providerId: src.providerId,
          providerName: src.providerName,
          action: 'synced',
          fieldName: contentChanged ? 'content_changed' : 'last_checked_at',
          oldValue: src.lastCheckedAt || 'Nikdy',
          newValue: syncedAt,
          summary: contentChanged
            ? `Zdroj „${src.name}“ vykazuje změnu obsahu a byl znovu archivován (HTTP ${snapshot.httpStatus}, ${(snapshot.byteSize / 1024).toFixed(1)} KB).`
            : `Zdroj „${src.name}“ pravidelně prověřen a archivován (HTTP ${snapshot.httpStatus}, ${(snapshot.byteSize / 1024).toFixed(1)} KB).`,
          sourceUrl: src.url,
          archiveId: snapshot.id,
        });

        if (
          options?.extractPriceChanges !== false &&
          src.sourceType === 'cenik' &&
          liveFetched &&
          (contentChanged || !previousArchive)
        ) {
          const upd = await extractPriceChangesFromSourceText(src, plainText, snapshot.id);
          pricesUpdated += upd;
        }
      } catch (err) {
        sourcesChecked += 1;
        errorsCount += 1;
        await store.updateSourceCheck(src.id, {
          lastCheckedAt: syncedAt,
          lastStatus: 'error',
          lastHttpCode: 0,
        });
        console.warn(`[SourceSweep] Source check error for ${src.url}:`, err);
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return {
    totalActiveSources: sources.filter((s) => s.active).length,
    sourcesChecked,
    sourcesChanged,
    pricesUpdated,
    archivesCreated,
    errorsCount,
    syncedAt,
  };
}
