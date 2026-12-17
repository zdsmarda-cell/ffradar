import { stripHtmlToReadableText, validateSafePublicUrl } from './archiver.ts';

export interface CrawledSocialLink {
  platform: 'LinkedIn' | 'Facebook' | 'YouTube' | 'X' | 'Instagram';
  url: string;
}

export interface OperatorWebsiteDiscovery {
  homepageUrl: string;
  homepageText: string;
  pricingUrls: string[];
  pricingText: string;
  contactUrls: string[];
  contactText: string;
  newsUrls: string[];
  socialLinks: CrawledSocialLink[];
  emails: string[];
  phones: string[];
}

const MAX_HTML_BYTES = 1_500_000;

async function fetchHtmlSafe(rawUrl: string): Promise<{ url: string; html: string; text: string } | null> {
  try {
    const parsed = await validateSafePublicUrl(rawUrl);
    const response = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; FulfillRadarEU/1.0; +https://fulfillradar.eu)',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
      },
    });
    if (!response.ok) return null;
    const ct = (response.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('html') && !ct.includes('text') && !ct.includes('xml')) return null;

    const buf = Buffer.from(await response.arrayBuffer());
    const sliced = buf.byteLength > MAX_HTML_BYTES ? buf.subarray(0, MAX_HTML_BYTES) : buf;
    const html = sliced.toString('utf8');
    const text = stripHtmlToReadableText(html).slice(0, 18000);
    return { url: response.url || parsed.toString(), html, text };
  } catch {
    return null;
  }
}

function extractHrefs(html: string, baseUrl: string): string[] {
  const out = new Set<string>();
  const regex = /href=["']([^"'#]+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const raw = match[1].trim();
    if (!raw || /^(mailto:|tel:|javascript:|data:)/i.test(raw)) continue;
    try {
      const resolved = new URL(raw, baseUrl);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
        resolved.hash = '';
        out.add(resolved.toString());
      }
    } catch {
      // ignore malformed links
    }
  }
  return Array.from(out);
}

function extractEmailsAndPhones(text: string, html: string): { emails: string[]; phones: string[] } {
  const combined = `${text}\n${html.slice(0, 60000)}`;
  const emailSet = new Set<string>();
  const emailRegex = /\b([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,10})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = emailRegex.exec(combined)) !== null) {
    const email = m[1].toLowerCase();
    if (
      email.endsWith('.png') ||
      email.endsWith('.jpg') ||
      email.endsWith('.jpeg') ||
      email.endsWith('.svg') ||
      email.endsWith('.webp') ||
      email.includes('example.') ||
      email.includes('sentry.') ||
      email.includes('wixpress.') ||
      email.includes('noreply') ||
      email.includes('no-reply')
    ) {
      continue;
    }
    emailSet.add(email);
    if (emailSet.size >= 6) break;
  }

  const phoneSet = new Set<string>();
  const phoneRegex = /(\+\d{2,3}[\s.-]?\(?\d{1,4}\)?[\s.-]?\d{2,4}[\s.-]?\d{2,4}(?:[\s.-]?\d{2,4})?)/g;
  while ((m = phoneRegex.exec(text)) !== null) {
    const cleaned = m[1].replace(/\s+/g, ' ').trim();
    const digits = cleaned.replace(/\D/g, '');
    if (digits.length >= 9 && digits.length <= 15) {
      phoneSet.add(cleaned);
      if (phoneSet.size >= 4) break;
    }
  }

  return {
    emails: Array.from(emailSet),
    phones: Array.from(phoneSet),
  };
}

function classifySocialUrl(rawUrl: string): CrawledSocialLink | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const p = u.pathname.toLowerCase();
    if (p === '/' || p.length < 2) return null;
    if (p.includes('/sharer') || p.includes('/share') || p.includes('/intent/')) return null;

    if (host === 'linkedin.com' && (p.startsWith('/company/') || p.startsWith('/in/'))) {
      return { platform: 'LinkedIn', url: `${u.origin}${u.pathname.replace(/\/$/, '')}` };
    }
    if (host === 'facebook.com' || host === 'fb.com') {
      return { platform: 'Facebook', url: `${u.origin}${u.pathname.replace(/\/$/, '')}` };
    }
    if (host === 'youtube.com' && (p.startsWith('/@') || p.startsWith('/c/') || p.startsWith('/channel/') || p.startsWith('/user/'))) {
      return { platform: 'YouTube', url: `${u.origin}${u.pathname.replace(/\/$/, '')}` };
    }
    if (host === 'x.com' || host === 'twitter.com') {
      return { platform: 'X', url: `${u.origin}${u.pathname.replace(/\/$/, '')}` };
    }
    if (host === 'instagram.com') {
      return { platform: 'Instagram', url: `${u.origin}${u.pathname.replace(/\/$/, '')}` };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Safely crawls a fulfillment operator's website (homepage + discovered pricing & contact pages)
 * to extract pricing links/text, contact pages, news/blog links, social media profiles, emails, and phones.
 */
export async function crawlOperatorWebsite(homepageUrl: string): Promise<OperatorWebsiteDiscovery> {
  const empty: OperatorWebsiteDiscovery = {
    homepageUrl,
    homepageText: '',
    pricingUrls: [],
    pricingText: '',
    contactUrls: [],
    contactText: '',
    newsUrls: [],
    socialLinks: [],
    emails: [],
    phones: [],
  };

  const home = await fetchHtmlSafe(homepageUrl);
  if (!home) return empty;

  let baseHost = '';
  try {
    baseHost = new URL(home.url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return empty;
  }

  const allLinks = extractHrefs(home.html, home.url);
  const pricingUrls: string[] = [];
  const contactUrls: string[] = [];
  const newsUrls: string[] = [];
  const socialMap = new Map<string, CrawledSocialLink>();

  const pricingPattern =
    /\/(pricing|prices|price-list|pricelist|cenik|cennik|preise|preisliste|tarifs|tarif|tarieven|kosten|rates|calculator|kalkulacka|rechner)\b/i;
  const contactPattern =
    /\/(contact|kontakt|kontakty|about|o-nas|ueber-uns|uber-uns|team|impressum|company|chi-siamo|contacto|over-ons)\b/i;
  const newsPattern =
    /\/(news|blog|press|presse|aktuality|novinky|magazine|magazin|insights|resources)\b/i;

  for (const link of allLinks) {
    const social = classifySocialUrl(link);
    if (social && !socialMap.has(social.platform)) {
      socialMap.set(social.platform, social);
      continue;
    }

    try {
      const u = new URL(link);
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      if (host !== baseHost && !host.endsWith(`.${baseHost}`)) continue;
      const pathLower = u.pathname.toLowerCase();

      if (pricingPattern.test(pathLower) && pricingUrls.length < 3 && !pricingUrls.includes(link)) {
        pricingUrls.push(link);
      } else if (contactPattern.test(pathLower) && contactUrls.length < 2 && !contactUrls.includes(link)) {
        contactUrls.push(link);
      } else if (newsPattern.test(pathLower) && newsUrls.length < 2 && !newsUrls.includes(link)) {
        newsUrls.push(link);
      }
    } catch {
      // ignore
    }
  }

  // Fetch discovered primary pricing page and contact page in parallel (bounded, safe)
  const [pricingPage, contactPage] = await Promise.all([
    pricingUrls[0] ? fetchHtmlSafe(pricingUrls[0]) : Promise.resolve(null),
    contactUrls[0] ? fetchHtmlSafe(contactUrls[0]) : Promise.resolve(null),
  ]);

  // Also check social links & emails/phones on the contact page
  if (contactPage) {
    for (const link of extractHrefs(contactPage.html, contactPage.url)) {
      const social = classifySocialUrl(link);
      if (social && !socialMap.has(social.platform)) {
        socialMap.set(social.platform, social);
      }
    }
  }

  const combinedText = [home.text, contactPage?.text || '', pricingPage?.text || ''].join('\n');
  const combinedHtml = [home.html.slice(0, 40000), contactPage?.html.slice(0, 30000) || ''].join('\n');
  const { emails, phones } = extractEmailsAndPhones(combinedText, combinedHtml);

  return {
    homepageUrl: home.url,
    homepageText: home.text,
    pricingUrls,
    pricingText: pricingPage?.text || '',
    contactUrls,
    contactText: contactPage?.text || '',
    newsUrls,
    socialLinks: Array.from(socialMap.values()),
    emails,
    phones,
  };
}
