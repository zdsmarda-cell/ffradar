import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import type {
  AppLanguage,
  ChangeHistoryEntry,
  NewsCategory,
  WeeklyReportRecord,
} from '../../types/fulfillment.ts';
import { store } from '../db/store.ts';
import { ensureStorageDirs, getReportsRoot, resolveConfinedFile } from './archiver.ts';

const FONT_CANDIDATES = {
  regular: [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
  ],
  bold: [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  ],
  mono: [
    '/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-Regular.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
  ],
};

function findExistingFont(candidates: string[]): string | null {
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function getIsoWeekLabel(date: Date): string {
  const temp = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = temp.getUTCDay() || 7;
  temp.setUTCDate(temp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(temp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((temp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${temp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function formatDateLocale(iso: string | null, lang: AppLanguage): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(lang === 'en' ? 'en-GB' : 'cs-CZ', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatDateTimeLocale(iso: string | null, lang: AppLanguage): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(lang === 'en' ? 'en-GB' : 'cs-CZ', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function categoryLabel(cat: NewsCategory, lang: AppLanguage): string {
  if (lang === 'en') {
    switch (cat) {
      case 'robotizace':
        return 'Robotics';
      case 'vyrocni_zpravy':
        return 'Annual Reports';
      case 'konference':
        return 'Conferences';
      default:
        return 'Expansion & Market';
    }
  }
  switch (cat) {
    case 'robotizace':
      return 'Robotizace';
    case 'vyrocni_zpravy':
      return 'Výroční zprávy';
    case 'konference':
      return 'Konference';
    default:
      return 'Expanze & trh';
  }
}

function entityLabel(type: ChangeHistoryEntry['entityType'], lang: AppLanguage): string {
  const cs: Record<ChangeHistoryEntry['entityType'], string> = {
    price: 'Cena služby',
    shipping: 'Doprava',
    hidden_fee: 'Skrytý poplatek',
    news: 'Zpráva',
    review: 'Recenze',
    contact: 'Kontakt',
    financial: 'Finance',
    client: 'Klient',
    source: 'Zdroj',
    provider: 'Operátor',
    report: 'PDF report',
  };
  const en: Record<ChangeHistoryEntry['entityType'], string> = {
    price: 'Service Price',
    shipping: 'Shipping Tariff',
    hidden_fee: 'Hidden Fee',
    news: 'News',
    review: 'Review',
    contact: 'Contact',
    financial: 'Financials',
    client: 'Client',
    source: 'Source',
    provider: 'Operator',
    report: 'PDF Report',
  };
  return lang === 'en' ? en[type] || type : cs[type] || type;
}

function isWithinWindow(iso: string | null | undefined, cutoffMs: number): boolean {
  if (!iso) return false;
  const ts = new Date(iso).getTime();
  return !Number.isNaN(ts) && ts >= cutoffMs;
}

export async function generateWeeklyPdfReport(
  generatedBy: 'auto_weekly' | 'manual' = 'manual',
  lang: AppLanguage = 'cs',
): Promise<WeeklyReportRecord> {
  await ensureStorageDirs();
  const data = await store.getDashboard();

  const now = new Date();
  const cutoffMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const weekAgo = new Date(cutoffMs);
  const weekLabel = getIsoWeekLabel(now);
  const periodStart = weekAgo.toISOString().slice(0, 10);
  const periodEnd = now.toISOString().slice(0, 10);

  const id = `rep_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const fileName = `fulfillradar_${weekLabel}_${lang}_${id}.pdf`;
  const targetPath = resolveConfinedFile(getReportsRoot(), fileName);

  const t = (csText: string, enText: string) => (lang === 'en' ? enText : csText);
  const providerMap = new Map(data.providers.map((p) => [p.id, p]));

  // Filter ALL weekly updates across every entity (last 7 days)
  const weeklyChanges = data.changeHistory.filter((ch) => isWithinWindow(ch.changedAt, cutoffMs));
  const weeklyNews = data.news.filter(
    (n) => isWithinWindow(n.updatedAt, cutoffMs) || n.publishedDate >= periodStart,
  );
  const weeklyPrices = data.prices.filter((p) => isWithinWindow(p.updatedAt, cutoffMs));
  const weeklyShipping = data.shippingRates.filter((r) => isWithinWindow(r.updatedAt, cutoffMs));
  const weeklyFees = data.hiddenFees.filter((f) => isWithinWindow(f.updatedAt, cutoffMs));
  const weeklyFinancials = data.financials.filter((f) => isWithinWindow(f.updatedAt, cutoffMs));
  const weeklyClients = data.clients.filter(
    (c) => isWithinWindow(c.updatedAt, cutoffMs) || isWithinWindow(c.lastVerifiedAt, cutoffMs),
  );
  const weeklyContacts = data.contacts.filter((c) => isWithinWindow(c.updatedAt, cutoffMs));
  const weeklySources = data.sources.filter((s) => isWithinWindow(s.lastCheckedAt, cutoffMs));
  const weeklyArchives = data.archives.filter((a) => isWithinWindow(a.fetchedAt, cutoffMs));

  const pickPrices = data.prices.filter((p) => p.serviceType === 'pick_pack_base');
  const avgPick =
    pickPrices.length > 0
      ? pickPrices.reduce((sum, p) => sum + p.priceEur, 0) / pickPrices.length
      : 0;

  const highlights: string[] = [
    t(
      `Za posledních 7 dní (${formatDateLocale(periodStart, lang)} – ${formatDateLocale(periodEnd, lang)}) proběhlo ${weeklyChanges.length} evidovaných změn a ${weeklyArchives.length} nově archivovaných zdrojů (CZ + EN + originál).`,
      `In the last 7 days (${formatDateLocale(periodStart, lang)} – ${formatDateLocale(periodEnd, lang)}), ${weeklyChanges.length} tracked updates were recorded and ${weeklyArchives.length} source snapshots were archived (CS + EN + original).`,
    ),
    t(
      `Týdenní zpravodajství: ${weeklyNews.length} nových či aktualizovaných článků (${weeklyNews.filter((n) => n.category === 'robotizace').length}× Robotizace, ${weeklyNews.filter((n) => n.category === 'vyrocni_zpravy').length}× Výroční zprávy, ${weeklyNews.filter((n) => n.category === 'konference').length}× Konference).`,
      `Weekly press digest: ${weeklyNews.length} new/updated articles (${weeklyNews.filter((n) => n.category === 'robotizace').length}× Robotics, ${weeklyNews.filter((n) => n.category === 'vyrocni_zpravy').length}× Annual Reports, ${weeklyNews.filter((n) => n.category === 'konference').length}× Conferences).`,
    ),
    t(
      `Ceníky a doprava za týden: ${weeklyPrices.length} aktualizací cen služeb, ${weeklyShipping.length} tarifů dopravy, ${weeklyFees.length} skrytých poplatků (průměr Pick & Pack: ${avgPick.toFixed(2)} EUR).`,
      `Pricing & shipping updates (7d): ${weeklyPrices.length} service rates, ${weeklyShipping.length} shipping tariffs, ${weeklyFees.length} hidden fees (avg Pick & Pack: €${avgPick.toFixed(2)}).`,
    ),
    t(
      `Prověřené entity za týden: ${weeklySources.length} zkontrolovaných zdrojů, ${weeklyClients.length} ověřených/upravených klientů, ${weeklyContacts.length} kontaktů a ${weeklyFinancials.length} finančních záznamů.`,
      `Entities verified this week: ${weeklySources.length} sources checked, ${weeklyClients.length} clients verified/updated, ${weeklyContacts.length} contacts, and ${weeklyFinancials.length} financial filings.`,
    ),
  ];

  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 48, bottom: 48, left: 48, right: 48 },
      info: {
        Title: t(
          `FulfillRadar EU — Týdenní přehled aktualizací ${weekLabel}`,
          `FulfillRadar EU — Weekly Updates Summary ${weekLabel}`,
        ),
        Author: 'FulfillRadar EU Intelligence',
      },
    });

    const stream = fs.createWriteStream(targetPath);
    doc.pipe(stream);

    const fontRegular = findExistingFont(FONT_CANDIDATES.regular);
    const fontBold = findExistingFont(FONT_CANDIDATES.bold);
    const fontMono = findExistingFont(FONT_CANDIDATES.mono);

    if (fontRegular) doc.registerFont('Body', fontRegular);
    if (fontBold) doc.registerFont('Bold', fontBold);
    if (fontMono) doc.registerFont('Mono', fontMono);

    const fBody = fontRegular ? 'Body' : 'Helvetica';
    const fBold = fontBold ? 'Bold' : 'Helvetica-Bold';
    const fMono = fontMono ? 'Mono' : 'Courier';

    const ensureSpace = (minRemaining = 90) => {
      if (doc.y > 792 - minRemaining) {
        doc.addPage();
      }
    };

    const sectionTitle = (title: string, subtitle?: string) => {
      ensureSpace(95);
      doc.fillColor('#0F172A').font(fBold).fontSize(12).text(title);
      if (subtitle) {
        doc.fillColor('#64748B').font(fBody).fontSize(8.2).text(subtitle);
      }
      doc.moveDown(0.35);
    };

    // Header Banner
    doc.rect(48, 44, 499, 78).fill('#0F172A');

    doc
      .fillColor('#FFFFFF')
      .font(fBold)
      .fontSize(17)
      .text(
        t(
          'FulfillRadar EU — Týdenní přehled aktualizací',
          'FulfillRadar EU — Weekly Updates Summary',
        ),
        64,
        56,
      );

    doc
      .fillColor('#CBD5E1')
      .font(fBody)
      .fontSize(9)
      .text(
        t(
          `Období: ${formatDateLocale(periodStart, lang)} – ${formatDateLocale(periodEnd, lang)} (${weekLabel})  |  Vygenerováno: ${formatDateLocale(now.toISOString(), lang)}  |  Jazyk: CS  |  ${generatedBy === 'auto_weekly' ? 'Automatický běh' : 'Na vyžádání'}`,
          `Period: ${formatDateLocale(periodStart, lang)} – ${formatDateLocale(periodEnd, lang)} (${weekLabel})  |  Generated: ${formatDateLocale(now.toISOString(), lang)}  |  Edition: EN  |  ${generatedBy === 'auto_weekly' ? 'Scheduled weekly' : 'On-demand'}`,
        ),
        64,
        84,
        { width: 468 },
      );

    doc.y = 136;

    // Executive Weekly Highlights
    sectionTitle(
      t('1. Přehled týdne a klíčové metriky', '1. Weekly Highlights & Key Metrics'),
    );
    for (const h of highlights) {
      doc.fillColor('#334155').font(fBody).fontSize(9).text(`•  ${h}`, { lineGap: 2.5 });
    }

    doc.moveDown(0.75);
    doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#E2E8F0').stroke();
    doc.moveDown(0.65);

    // Comparison Matrix right at the start (as requested)
    sectionTitle(
      t(
        '2. Srovnávací tabulka fulfillment operátorů (EUR)',
        '2. European Fulfillment Comparison Matrix (EUR)',
      ),
      t(
        `Aktuální stav ${data.providers.length} sledovaných operátorů k ${formatDateLocale(periodEnd, lang)}.`,
        `Current benchmark of ${data.providers.length} tracked operators as of ${formatDateLocale(periodEnd, lang)}.`,
      ),
    );

    const colX = [48, 160, 224, 288, 350, 412, 476];
    const headers =
      lang === 'en'
        ? ['Operator', 'Inbound', 'Storage', 'Pick 1st', 'Return', 'Hidden fees', 'Rating']
        : ['Operátor', 'Příjem', 'Sklad', 'Pick 1.ks', 'Vratka', 'Skryté pop.', 'Hodnocení'];

    const drawMatrixHeader = () => {
      const hy = doc.y;
      doc.rect(48, hy - 3, 499, 17).fill('#F1F5F9');
      doc.fillColor('#334155').font(fBold).fontSize(7.8);
      headers.forEach((label, idx) => {
        doc.text(label, colX[idx] + 3, hy + 2, { width: idx === 0 ? 108 : 60 });
      });
      doc.y = hy + 18;
    };

    drawMatrixHeader();

    for (const prov of data.providers) {
      if (doc.y > 750) {
        doc.addPage();
        drawMatrixHeader();
      }
      const pPrices = data.prices.filter((p) => p.providerId === prov.id);
      const getVal = (st: string) => pPrices.find((p) => p.serviceType === st)?.priceEur;
      const feeCount = data.hiddenFees.filter((f) => f.providerId === prov.id).length;
      const rev = data.reviews.find((r) => r.providerId === prov.id);

      const curY = doc.y;
      doc.fillColor('#0F172A').font(fBold).fontSize(8.2).text(prov.name, colX[0] + 3, curY, {
        width: 108,
      });
      doc.fillColor('#334155').font(fMono).fontSize(8);
      doc.text(getVal('inbound') !== undefined ? getVal('inbound')!.toFixed(2) : '—', colX[1] + 3, curY);
      doc.text(getVal('storage_pallet') !== undefined ? getVal('storage_pallet')!.toFixed(2) : '—', colX[2] + 3, curY);
      doc.text(getVal('pick_pack_base') !== undefined ? getVal('pick_pack_base')!.toFixed(2) : '—', colX[3] + 3, curY);
      doc.text(getVal('returns') !== undefined ? getVal('returns')!.toFixed(2) : '—', colX[4] + 3, curY);
      doc.text(t(`${feeCount} pol.`, `${feeCount} items`), colX[5] + 3, curY);
      doc.text(rev ? `${rev.rating.toFixed(1)} / 5` : '—', colX[6] + 3, curY);

      doc.y = curY + 14;
      doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#F1F5F9').stroke();
      doc.y += 3;
    }

    // =========================================================================
    // PRIMARY FOCUS: ALL UPDATES FROM THE LAST 7 DAYS
    // =========================================================================
    doc.addPage();

    // Section 3: Complete Weekly Changelog (all events in last 7 days)
    sectionTitle(
      t(
        `3. Veškeré zaznamenané změny a aktualizace za posledních 7 dní (${weeklyChanges.length})`,
        `3. All Recorded Updates & Changes in the Last 7 Days (${weeklyChanges.length})`,
      ),
      t(
        'Chronologický výpis všech úprav ceníků, dopravy, poplatků, klientů, kontaktů, zpráv a prověřených zdrojů v týdenním okně.',
        'Chronological log of every service price, shipping tariff, hidden fee, client, contact, news, and source check event within the 7-day window.',
      ),
    );

    if (weeklyChanges.length === 0) {
      doc
        .fillColor('#64748B')
        .font(fBody)
        .fontSize(8.8)
        .text(
          t(
            'Za posledních 7 dní nebyla v historii změn zaznamenána žádná nová událost.',
            'No new database change events were recorded within the last 7 days.',
          ),
        );
      doc.moveDown(0.6);
    } else {
      for (const ch of weeklyChanges) {
        ensureSpace(72);
        doc
          .fillColor('#1D4ED8')
          .font(fBold)
          .fontSize(7.8)
          .text(
            `${formatDateTimeLocale(ch.changedAt, lang)}  ·  ${entityLabel(ch.entityType, lang).toUpperCase()}  ·  ${ch.providerName}  ·  ${ch.fieldName}`,
          );
        doc.fillColor('#0F172A').font(fBody).fontSize(8.6).text(ch.summary, { lineGap: 1.5 });
        if (ch.oldValue !== '—' || ch.newValue !== '—') {
          doc
            .fillColor('#334155')
            .font(fMono)
            .fontSize(7.6)
            .text(`${t('Změna', 'Change')}: ${ch.oldValue}  ->  ${ch.newValue}`);
        }
        doc
          .fillColor('#64748B')
          .font(fMono)
          .fontSize(7.2)
          .text(
            `${t('Zdroj', 'Source')}: ${ch.sourceUrl}${ch.archiveId ? `  |  ${t('Archiv', 'Archive')}: ${ch.archiveId}` : ''}`,
          );
        doc.moveDown(0.45);
      }
    }

    doc.moveDown(0.4);
    doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#E2E8F0').stroke();
    doc.moveDown(0.65);

    // Section 4: Weekly News & Press Updates (Last 7 Days)
    sectionTitle(
      t(
        `4. Nové a aktualizované zprávy z trhu za posledních 7 dní (${weeklyNews.length})`,
        `4. New & Updated Market News in the Last 7 Days (${weeklyNews.length})`,
      ),
      t(
        'Kategorizovaný výběr zpráv (robotizace, výroční zprávy, konference, expanze) vydaných nebo aktualizovaných v uplynulém týdnu.',
        'Categorized articles (robotics, annual reports, conferences, expansion) published or updated during the past week.',
      ),
    );

    if (weeklyNews.length === 0) {
      doc
        .fillColor('#64748B')
        .font(fBody)
        .fontSize(8.8)
        .text(
          t(
            'Za posledních 7 dní nebyly přidány žádné nové články.',
            'No new articles were added or updated during the last 7 days.',
          ),
        );
      doc.moveDown(0.6);
    } else {
      for (const item of weeklyNews) {
        ensureSpace(90);
        const headline = lang === 'en' ? item.titleEn || item.title : item.title;
        const summary = lang === 'en' ? item.summaryEn || item.summary : item.summary;
        const facts =
          lang === 'en' && item.keyFactsEn && item.keyFactsEn.length > 0
            ? item.keyFactsEn
            : item.keyFacts;

        doc
          .fillColor('#1D4ED8')
          .font(fBold)
          .fontSize(7.8)
          .text(
            `${categoryLabel(item.category, lang).toUpperCase()}  ·  ${item.providerName}  ·  ${item.publishedDate}  ·  ${t('Originál', 'Orig')}: ${item.language || 'EN'}`,
          );
        doc.fillColor('#0F172A').font(fBold).fontSize(9.4).text(headline);
        doc.fillColor('#334155').font(fBody).fontSize(8.4).text(summary, { lineGap: 1.8 });
        if (facts.length > 0) {
          doc
            .fillColor('#475569')
            .font(fBody)
            .fontSize(8)
            .text(`${t('Klíčová fakta', 'Key facts')}: ${facts.join(' · ')}`);
        }
        doc
          .fillColor('#64748B')
          .font(fMono)
          .fontSize(7.2)
          .text(
            `${t('Zdroj', 'Source')}: ${item.sourceName} (${item.sourceUrl})  |  ${t('Aktualizováno', 'Updated')}: ${formatDateLocale(item.updatedAt, lang)}${item.archiveId ? `  |  ${item.archiveId}` : ''}`,
          );
        doc.moveDown(0.5);
      }
    }

    doc.moveDown(0.35);
    doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#E2E8F0').stroke();
    doc.moveDown(0.65);

    // Section 5: Pricing, Shipping & Hidden Fees Updated in Last 7 Days
    sectionTitle(
      t(
        `5. Aktualizace ceníků, dopravy a skrytých poplatků za posledních 7 dní (${weeklyPrices.length + weeklyShipping.length + weeklyFees.length})`,
        `5. Service Prices, Shipping Tariffs & Hidden Fees Updated (Last 7 Days: ${weeklyPrices.length + weeklyShipping.length + weeklyFees.length})`,
      ),
    );

    if (weeklyPrices.length === 0 && weeklyShipping.length === 0 && weeklyFees.length === 0) {
      doc
        .fillColor('#64748B')
        .font(fBody)
        .fontSize(8.8)
        .text(
          t(
            'V uplynulém týdnu nedošlo k žádné přímé změně cen služeb, tarifů dopravy ani skrytých poplatků.',
            'No service prices, shipping tariffs, or hidden fees were added or changed in the last 7 days.',
          ),
        );
      doc.moveDown(0.5);
    } else {
      if (weeklyPrices.length > 0) {
        doc
          .fillColor('#0F172A')
          .font(fBold)
          .fontSize(9.2)
          .text(t(`Ceny služeb (${weeklyPrices.length})`, `Service Prices (${weeklyPrices.length})`));
        doc.moveDown(0.2);
        for (const pr of weeklyPrices) {
          ensureSpace(46);
          const pName = providerMap.get(pr.providerId)?.name || pr.providerId;
          doc
            .fillColor('#0F172A')
            .font(fBody)
            .fontSize(8.3)
            .text(
              `•  ${pName} — ${pr.serviceLabel}: ${pr.priceEur.toFixed(2)} ${pr.unit}  (${formatDateLocale(pr.updatedAt, lang)})`,
            );
          doc
            .fillColor('#64748B')
            .font(fMono)
            .fontSize(7.2)
            .text(`   ${pr.sourceName} · ${pr.sourceUrl}`);
        }
        doc.moveDown(0.45);
      }

      if (weeklyShipping.length > 0) {
        ensureSpace(70);
        doc
          .fillColor('#0F172A')
          .font(fBold)
          .fontSize(9.2)
          .text(t(`Tarify dopravy (${weeklyShipping.length})`, `Shipping Tariffs (${weeklyShipping.length})`));
        doc.moveDown(0.2);
        for (const sr of weeklyShipping) {
          ensureSpace(48);
          const pName = providerMap.get(sr.providerId)?.name || sr.providerId;
          doc
            .fillColor('#0F172A')
            .font(fBody)
            .fontSize(8.3)
            .text(
              `•  ${sr.destinationCountry} (${sr.destinationLabel}) · ${sr.carrier} [${sr.deliveryType === 'pudo' ? 'PUDO' : t('Adresa', 'Home')}] — ${pName}: 1kg €${sr.priceUpTo1kgEur.toFixed(2)} | 2kg €${sr.priceUpTo2kgEur.toFixed(2)} | 5kg €${sr.priceUpTo5kgEur.toFixed(2)} | 10kg €${sr.priceUpTo10kgEur.toFixed(2)} (${t('palivo', 'fuel')} ${sr.fuelSurchargePct.toFixed(1)}%, ${sr.transitDays})`,
            );
          doc
            .fillColor('#64748B')
            .font(fMono)
            .fontSize(7.2)
            .text(`   ${sr.sourceName} · ${sr.sourceUrl} · ${formatDateLocale(sr.updatedAt, lang)}`);
        }
        doc.moveDown(0.45);
      }

      if (weeklyFees.length > 0) {
        ensureSpace(70);
        doc
          .fillColor('#0F172A')
          .font(fBold)
          .fontSize(9.2)
          .text(t(`Skryté a smluvní poplatky (${weeklyFees.length})`, `Hidden & Contractual Fees (${weeklyFees.length})`));
        doc.moveDown(0.2);
        for (const hf of weeklyFees) {
          ensureSpace(50);
          const pName = providerMap.get(hf.providerId)?.name || hf.providerId;
          doc
            .fillColor('#0F172A')
            .font(fBody)
            .fontSize(8.3)
            .text(
              `•  ${pName} — ${hf.feeName} (${hf.estimatedEur}, ${hf.severity.toUpperCase()}): ${hf.billingTrigger}`,
            );
          doc
            .fillColor('#64748B')
            .font(fMono)
            .fontSize(7.2)
            .text(`   ${hf.sourceName} · ${hf.sourceUrl} · ${formatDateLocale(hf.updatedAt, lang)}`);
        }
        doc.moveDown(0.45);
      }
    }

    doc.moveDown(0.3);
    doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#E2E8F0').stroke();
    doc.moveDown(0.65);

    // Section 6: Financials, Verified Clients, Contacts & Source Checks (Last 7 Days)
    sectionTitle(
      t(
        '6. Finanční výsledky, klienti, kontakty a prověřené zdroje za posledních 7 dní',
        '6. Financials, Verified Clients, Contacts & Checked Sources (Last 7 Days)',
      ),
    );

    if (weeklyFinancials.length > 0) {
      doc
        .fillColor('#0F172A')
        .font(fBold)
        .fontSize(9.2)
        .text(t(`Finanční výsledky (${weeklyFinancials.length})`, `Financial Reports (${weeklyFinancials.length})`));
      doc.moveDown(0.2);
      for (const fin of weeklyFinancials) {
        ensureSpace(52);
        const provName = providerMap.get(fin.providerId)?.name || fin.providerId;
        doc
          .fillColor('#0F172A')
          .font(fBody)
          .fontSize(8.4)
          .text(
            `•  ${provName} (${fin.fiscalYear}) — ${t('Obrat', 'Revenue')}: €${fin.revenueEurM.toFixed(2)}M | EBITDA: ${fin.ebitdaEurM !== null ? `€${fin.ebitdaEurM.toFixed(2)}M` : '—'} | ${t('Zásilky', 'Parcels')}: ${fin.annualParcelsM !== null ? `${fin.annualParcelsM.toFixed(1)}M/yr` : '—'}`,
          );
        doc
          .fillColor('#64748B')
          .font(fMono)
          .fontSize(7.2)
          .text(`   ${fin.reportTitle} · ${fin.sourceUrl} · ${formatDateLocale(fin.updatedAt, lang)}`);
      }
      doc.moveDown(0.45);
    }

    if (weeklyClients.length > 0) {
      ensureSpace(70);
      doc
        .fillColor('#0F172A')
        .font(fBold)
        .fontSize(9.2)
        .text(t(`Aktualizovaní a ověření klienti (${weeklyClients.length})`, `Updated & Verified Clients (${weeklyClients.length})`));
      doc.moveDown(0.2);
      for (const cl of weeklyClients) {
        ensureSpace(58);
        const provName = providerMap.get(cl.providerId)?.name || cl.providerId;
        const parcels = cl.annualParcels
          ? `${cl.annualParcels.toLocaleString(lang === 'en' ? 'en-GB' : 'cs-CZ')} ${t('balíků/rok', 'parcels/yr')}`
          : '—';
        doc
          .fillColor('#0F172A')
          .font(fBody)
          .fontSize(8.4)
          .text(
            `•  ${cl.clientName} (${provName}, ${t('od', 'since')} ${cl.sinceDate}, ${cl.status || 'active'}) — ${cl.services.join(', ')} | ${parcels}`,
          );
        if (cl.verificationNote) {
          doc.fillColor('#334155').font(fBody).fontSize(7.8).text(`   ${cl.verificationNote}`);
        }
        doc
          .fillColor('#64748B')
          .font(fMono)
          .fontSize(7.2)
          .text(`   ${cl.sourceName} · ${cl.sourceUrl} · ${formatDateLocale(cl.lastVerifiedAt || cl.updatedAt, lang)}`);
      }
      doc.moveDown(0.45);
    }

    if (weeklyContacts.length > 0) {
      ensureSpace(65);
      doc
        .fillColor('#0F172A')
        .font(fBold)
        .fontSize(9.2)
        .text(t(`Nové / aktualizované kontakty (${weeklyContacts.length})`, `New / Updated Contacts (${weeklyContacts.length})`));
      doc.moveDown(0.2);
      for (const c of weeklyContacts) {
        ensureSpace(44);
        const provName = providerMap.get(c.providerId)?.name || c.providerId;
        doc
          .fillColor('#0F172A')
          .font(fBody)
          .fontSize(8.3)
          .text(`•  ${c.fullName} — ${c.position} (${provName}, ${c.location})`);
        doc
          .fillColor('#64748B')
          .font(fMono)
          .fontSize(7.2)
          .text(`   ${c.linkedinUrl || c.sourceUrl} · ${formatDateLocale(c.updatedAt, lang)}`);
      }
      doc.moveDown(0.45);
    }

    ensureSpace(65);
    doc
      .fillColor('#0F172A')
      .font(fBold)
      .fontSize(9.2)
      .text(
        t(
          `Audit prověřených zdrojů za posledních 7 dní (${weeklySources.length} z ${data.sources.length})`,
          `Monitored Sources Checked in Last 7 Days (${weeklySources.length} of ${data.sources.length})`,
        ),
      );
    doc.moveDown(0.2);
    if (weeklySources.length === 0) {
      doc
        .fillColor('#64748B')
        .font(fBody)
        .fontSize(8.4)
        .text(t('V posledních 7 dnech nebyl prověřen žádný zdroj.', 'No sources were checked in the last 7 days.'));
    } else {
      for (const src of weeklySources) {
        ensureSpace(34);
        doc
          .fillColor('#334155')
          .font(fMono)
          .fontSize(7.4)
          .text(
            `•  [${src.lastStatus.toUpperCase()} HTTP ${src.lastHttpCode ?? '—'}] ${src.name} (${src.language || 'EN'}) — ${formatDateTimeLocale(src.lastCheckedAt, lang)} — ${src.url}`,
          );
      }
    }

    doc.end();
    stream.on('finish', resolve);
    stream.on('error', reject);
  });

  const stat = await fsp.stat(targetPath);
  const record: WeeklyReportRecord = {
    id,
    weekLabel,
    periodStart,
    periodEnd,
    fileName,
    byteSize: stat.size,
    summaryHighlights: highlights,
    generatedBy,
    createdAt: now.toISOString(),
  };

  await store.addWeeklyReport(record);
  return record;
}

export async function getReportFilePath(fileName: string): Promise<string> {
  return resolveConfinedFile(getReportsRoot(), fileName);
}

export function getSchemaSqlPath(): string {
  return path.resolve(process.cwd(), 'src/server/db/schema.sql');
}
