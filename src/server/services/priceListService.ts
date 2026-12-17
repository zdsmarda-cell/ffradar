import crypto from 'node:crypto';
import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import type {
  AppLanguage,
  ChangeHistoryEntry,
  PriceListDiffItem,
  PriceListItemSnapshot,
  PriceListVersion,
  Provider,
  ServicePrice,
} from '../../types/fulfillment.ts';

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

export function pricesToSnapshots(prices: ServicePrice[]): PriceListItemSnapshot[] {
  return [...prices]
    .sort((a, b) => a.serviceType.localeCompare(b.serviceType))
    .map((p) => ({
      serviceType: p.serviceType,
      serviceLabel: p.serviceLabel,
      unit: p.unit,
      priceEur: Number(p.priceEur),
      notes: p.notes || '',
    }));
}

export function computePriceListDiffs(
  previousItems: PriceListItemSnapshot[],
  currentItems: PriceListItemSnapshot[],
): PriceListDiffItem[] {
  const prevByType = new Map<string, PriceListItemSnapshot>();
  for (const item of previousItems) {
    prevByType.set(item.serviceType, item);
  }
  const currByType = new Map<string, PriceListItemSnapshot>();
  for (const item of currentItems) {
    currByType.set(item.serviceType, item);
  }

  const diffs: PriceListDiffItem[] = [];

  for (const curr of currentItems) {
    const prev = prevByType.get(curr.serviceType);
    if (!prev) {
      diffs.push({
        serviceType: curr.serviceType,
        serviceLabel: curr.serviceLabel,
        unit: curr.unit,
        oldPriceEur: null,
        newPriceEur: curr.priceEur,
        deltaEur: null,
        deltaPct: null,
        changeType: 'added',
      });
      continue;
    }
    const delta = Number((curr.priceEur - prev.priceEur).toFixed(4));
    if (Math.abs(delta) >= 0.001) {
      const pct =
        prev.priceEur > 0 ? Number(((delta / prev.priceEur) * 100).toFixed(2)) : null;
      diffs.push({
        serviceType: curr.serviceType,
        serviceLabel: curr.serviceLabel,
        unit: curr.unit,
        oldPriceEur: prev.priceEur,
        newPriceEur: curr.priceEur,
        deltaEur: Number(delta.toFixed(2)),
        deltaPct: pct,
        changeType: delta > 0 ? 'increased' : 'decreased',
      });
    }
  }

  for (const prev of previousItems) {
    if (!currByType.has(prev.serviceType)) {
      diffs.push({
        serviceType: prev.serviceType,
        serviceLabel: prev.serviceLabel,
        unit: prev.unit,
        oldPriceEur: prev.priceEur,
        newPriceEur: null,
        deltaEur: null,
        deltaPct: null,
        changeType: 'removed',
      });
    }
  }

  return diffs;
}

export function formatDiffSummary(diffs: PriceListDiffItem[], fallbackNote = ''): string {
  if (diffs.length === 0) {
    return fallbackNote || 'Výchozí ověřená verze ceníku.';
  }
  const parts = diffs.slice(0, 4).map((d) => {
    if (d.changeType === 'added') {
      return `${d.serviceLabel}: +${d.newPriceEur?.toFixed(2)} EUR`;
    }
    if (d.changeType === 'removed') {
      return `${d.serviceLabel}: odebráno`;
    }
    const sign = (d.deltaEur ?? 0) > 0 ? '+' : '';
    const pctStr = d.deltaPct !== null ? ` (${sign}${d.deltaPct.toFixed(1)} %)` : '';
    return `${d.serviceLabel}: ${d.oldPriceEur?.toFixed(2)} -> ${d.newPriceEur?.toFixed(2)} EUR${pctStr}`;
  });
  if (diffs.length > 4) {
    parts.push(`a dalších ${diffs.length - 4} změn`);
  }
  return parts.join(' | ');
}

function parseLeadingEurNumber(raw: string): number | null {
  const m = raw.replace(/\s+/g, '').replace(',', '.').match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const val = Number(m[0]);
  return Number.isFinite(val) && val >= 0 ? val : null;
}

/**
 * Reconstructs initial price list versions for a provider using its current prices
 * and any recorded price mutations in change_history (so real past changes show as v1 -> v2 with exact diffs).
 */
export function buildInitialPriceListVersions(
  provider: Provider,
  prices: ServicePrice[],
  historyEntries: ChangeHistoryEntry[],
): PriceListVersion[] {
  if (prices.length === 0) return [];

  const currentItems = pricesToSnapshots(prices);
  const priceChanges = historyEntries
    .filter((h) => h.providerId === provider.id && h.entityType === 'price' && h.action === 'updated')
    .sort((a, b) => a.changedAt.localeCompare(b.changedAt));

  if (priceChanges.length === 0) {
    const effective = (prices[0]?.updatedAt || provider.updatedAt || new Date().toISOString()).slice(0, 10);
    return [
      {
        id: `plv_${provider.id}_v1`,
        providerId: provider.id,
        versionNumber: 1,
        versionLabel: `v1 · ${effective}`,
        effectiveDate: effective,
        sourceUrl: prices[0]?.sourceUrl || provider.sourceUrl,
        sourceName: prices[0]?.sourceName || provider.sourceName,
        archiveId: prices[0]?.archiveId || provider.archiveId,
        items: currentItems,
        diffsFromPrevious: [],
        changeSummary: 'Výchozí archivovaná verze ceníku.',
        createdAt: prices[0]?.updatedAt || provider.updatedAt || new Date().toISOString(),
      },
    ];
  }

  // Reconstruct baseline v1 by reverting the oldest recorded price change(s)
  const baselineItems: PriceListItemSnapshot[] = currentItems.map((it) => ({ ...it }));
  let revertedAny = false;
  for (let i = priceChanges.length - 1; i >= 0; i -= 1) {
    const ch = priceChanges[i];
    const oldNum = parseLeadingEurNumber(ch.oldValue);
    if (oldNum === null) continue;
    const target = baselineItems.find(
      (it) =>
        it.serviceType === ch.fieldName ||
        it.serviceLabel.toLowerCase() === ch.fieldName.toLowerCase() ||
        ch.entityId.includes(it.serviceType),
    );
    if (target && Math.abs(target.priceEur - oldNum) >= 0.001) {
      target.priceEur = oldNum;
      revertedAny = true;
    }
  }

  if (!revertedAny) {
    const effective = (prices[0]?.updatedAt || provider.updatedAt || new Date().toISOString()).slice(0, 10);
    return [
      {
        id: `plv_${provider.id}_v1`,
        providerId: provider.id,
        versionNumber: 1,
        versionLabel: `v1 · ${effective}`,
        effectiveDate: effective,
        sourceUrl: prices[0]?.sourceUrl || provider.sourceUrl,
        sourceName: prices[0]?.sourceName || provider.sourceName,
        archiveId: prices[0]?.archiveId || provider.archiveId,
        items: currentItems,
        diffsFromPrevious: [],
        changeSummary: 'Výchozí archivovaná verze ceníku.',
        createdAt: prices[0]?.updatedAt || provider.updatedAt || new Date().toISOString(),
      },
    ];
  }

  const firstChangeDate = new Date(priceChanges[0].changedAt);
  const v1DateObj = Number.isNaN(firstChangeDate.getTime())
    ? new Date(Date.now() - 45 * 86400000)
    : new Date(firstChangeDate.getTime() - 30 * 86400000);
  const v1Iso = v1DateObj.toISOString();
  const v1Effective = v1Iso.slice(0, 10);

  const latestChange = priceChanges[priceChanges.length - 1];
  const v2Iso = latestChange.changedAt || prices[0]?.updatedAt || new Date().toISOString();
  const v2Effective = v2Iso.slice(0, 10);
  const diffs = computePriceListDiffs(baselineItems, currentItems);

  return [
    {
      id: `plv_${provider.id}_v1`,
      providerId: provider.id,
      versionNumber: 1,
      versionLabel: `v1 · ${v1Effective}`,
      effectiveDate: v1Effective,
      sourceUrl: prices[0]?.sourceUrl || provider.sourceUrl,
      sourceName: prices[0]?.sourceName || provider.sourceName,
      archiveId: prices[0]?.archiveId || provider.archiveId,
      items: baselineItems,
      diffsFromPrevious: [],
      changeSummary: 'Předchozí historická verze ceníku (před úpravou sazeb).',
      createdAt: v1Iso,
    },
    {
      id: `plv_${provider.id}_v2`,
      providerId: provider.id,
      versionNumber: 2,
      versionLabel: `v2 · ${v2Effective}`,
      effectiveDate: v2Effective,
      sourceUrl: latestChange.sourceUrl || prices[0]?.sourceUrl || provider.sourceUrl,
      sourceName: prices[0]?.sourceName || provider.sourceName,
      archiveId: latestChange.archiveId || prices[0]?.archiveId || provider.archiveId,
      items: currentItems,
      diffsFromPrevious: diffs,
      changeSummary: latestChange.summary || formatDiffSummary(diffs),
      createdAt: v2Iso,
    },
  ];
}

export function buildNextPriceListVersion(params: {
  providerId: string;
  previousVersion: PriceListVersion | undefined;
  currentPrices: ServicePrice[];
  sourceUrl: string;
  sourceName: string;
  archiveId: string | null;
  note?: string;
}): PriceListVersion {
  const now = new Date().toISOString();
  const effectiveDate = now.slice(0, 10);
  const nextNumber = (params.previousVersion?.versionNumber || 0) + 1;
  const items = pricesToSnapshots(params.currentPrices);
  const diffs = params.previousVersion
    ? computePriceListDiffs(params.previousVersion.items, items)
    : [];
  const summary = params.note?.trim() || formatDiffSummary(diffs);

  return {
    id: `plv_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
    providerId: params.providerId,
    versionNumber: nextNumber,
    versionLabel: `v${nextNumber} · ${effectiveDate}`,
    effectiveDate,
    sourceUrl: params.sourceUrl,
    sourceName: params.sourceName,
    archiveId: params.archiveId,
    items,
    diffsFromPrevious: diffs,
    changeSummary: summary,
    createdAt: now,
  };
}

function escapeCsvCell(val: string | number | null | undefined): string {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generatePriceListCsv(
  provider: Provider,
  version: PriceListVersion,
  lang: AppLanguage = 'cs',
): string {
  const isEn = lang === 'en';
  const diffByType = new Map<string, PriceListDiffItem>();
  for (const d of version.diffsFromPrevious) {
    diffByType.set(d.serviceType, d);
  }

  const lines: string[] = [
    `# ${provider.name} — ${isEn ? 'Price List' : 'Ceník'} (${version.versionLabel})`,
    `# ${isEn ? 'Effective date' : 'Datum platnosti'}: ${version.effectiveDate}`,
    `# ${isEn ? 'Source' : 'Zdroj'}: ${version.sourceUrl}`,
    `# ${isEn ? 'Summary' : 'Shrnutí změn'}: ${version.changeSummary}`,
    '',
    isEn
      ? 'Service Type;Service Label;Unit;Price (EUR);Previous Version (EUR);Delta (EUR);Delta (%);Change Type;Notes'
      : 'Typ služby;Název položky;Jednotka;Cena (EUR);Předchozí verze (EUR);Rozdíl (EUR);Rozdíl (%);Typ změny;Poznámka',
  ];

  for (const item of version.items) {
    const diff = diffByType.get(item.serviceType);
    const oldStr = diff?.oldPriceEur !== null && diff?.oldPriceEur !== undefined
      ? diff.oldPriceEur.toFixed(2)
      : version.versionNumber > 1
        ? item.priceEur.toFixed(2)
        : '';
    const deltaStr = diff?.deltaEur !== null && diff?.deltaEur !== undefined
      ? `${diff.deltaEur > 0 ? '+' : ''}${diff.deltaEur.toFixed(2)}`
      : version.versionNumber > 1
        ? '0.00'
        : '';
    const pctStr = diff?.deltaPct !== null && diff?.deltaPct !== undefined
      ? `${diff.deltaPct > 0 ? '+' : ''}${diff.deltaPct.toFixed(2)}%`
      : version.versionNumber > 1
        ? '0.00%'
        : '';
    const changeLabel = diff
      ? diff.changeType
      : version.versionNumber > 1
        ? 'unchanged'
        : 'baseline';

    lines.push(
      [
        item.serviceType,
        item.serviceLabel,
        item.unit,
        item.priceEur.toFixed(2),
        oldStr,
        deltaStr,
        pctStr,
        changeLabel,
        item.notes,
      ]
        .map(escapeCsvCell)
        .join(';'),
    );
  }

  // UTF-8 BOM so Excel opens Czech/EU characters cleanly
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export async function generatePriceListPdfBuffer(
  provider: Provider,
  version: PriceListVersion,
  lang: AppLanguage = 'cs',
): Promise<Buffer> {
  const isEn = lang === 'en';
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 44, bottom: 44, left: 42, right: 42 },
  });

  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));

  const regFont = findExistingFont(FONT_CANDIDATES.regular);
  const boldFont = findExistingFont(FONT_CANDIDATES.bold);
  const monoFont = findExistingFont(FONT_CANDIDATES.mono);

  const fRegular = regFont ? 'AppRegular' : 'Helvetica';
  const fBold = boldFont ? 'AppBold' : 'Helvetica-Bold';
  const fMono = monoFont ? 'AppMono' : 'Courier';

  if (regFont) doc.registerFont('AppRegular', regFont);
  if (boldFont) doc.registerFont('AppBold', boldFont);
  if (monoFont) doc.registerFont('AppMono', monoFont);

  // Header
  doc.font(fBold).fontSize(17).fillColor('#0F172A').text(`${provider.name} — ${isEn ? 'Price List' : 'Ceník služeb'}`);
  doc.moveDown(0.25);
  doc
    .font(fRegular)
    .fontSize(9.5)
    .fillColor('#475569')
    .text(
      `${isEn ? 'Version' : 'Verze'}: ${version.versionLabel}   |   ${isEn ? 'HQ' : 'Sídlo'}: ${provider.hqCity}, ${provider.country}   |   ${isEn ? 'Generated' : 'Vygenerováno'}: ${new Date().toISOString().slice(0, 10)}`,
    );
  doc.font(fRegular).fontSize(8.5).fillColor('#1D4ED8').text(`${isEn ? 'Source' : 'Zdroj'}: ${version.sourceUrl}`);
  doc.moveDown(0.7);

  // Summary strip
  doc
    .rect(42, doc.y, 511, 32)
    .fillAndStroke('#F8FAFC', '#CBD5E1');
  doc
    .font(fRegular)
    .fontSize(8.5)
    .fillColor('#334155')
    .text(
      `${isEn ? 'Version summary' : 'Shrnutí verze'}: ${version.changeSummary}`,
      50,
      doc.y + 8,
      { width: 495, height: 20, ellipsis: true },
    );
  doc.y += 42;

  // Main Price Table
  doc.font(fBold).fontSize(11).fillColor('#0F172A').text(isEn ? '1. Service Rates (EUR excl. VAT)' : '1. Sazebník fulfillmentových služeb (EUR bez DPH)');
  doc.moveDown(0.35);

  const diffMap = new Map<string, PriceListDiffItem>();
  for (const d of version.diffsFromPrevious) diffMap.set(d.serviceType, d);

  const colX = [42, 230, 345, 420, 485];
  const headerY = doc.y;
  doc.rect(42, headerY, 511, 20).fill('#0F172A');
  doc.font(fBold).fontSize(8.5).fillColor('#FFFFFF');
  doc.text(isEn ? 'Service Item' : 'Položka služby', colX[0] + 6, headerY + 5, { width: 180 });
  doc.text(isEn ? 'Unit' : 'Jednotka', colX[1] + 4, headerY + 5, { width: 110 });
  doc.text(isEn ? 'Price EUR' : 'Cena EUR', colX[2] + 4, headerY + 5, { width: 70 });
  doc.text(isEn ? 'Prev EUR' : 'Předchozí', colX[3] + 4, headerY + 5, { width: 60 });
  doc.text(isEn ? 'Diff' : 'Rozdíl', colX[4] + 4, headerY + 5, { width: 65 });
  doc.y = headerY + 20;

  version.items.forEach((item, idx) => {
    const rowY = doc.y;
    const diff = diffMap.get(item.serviceType);
    const bg = diff
      ? diff.changeType === 'increased'
        ? '#FEF2F2'
        : '#ECFDF5'
      : idx % 2 === 1
        ? '#F8FAFC'
        : '#FFFFFF';
    doc.rect(42, rowY, 511, 22).fillAndStroke(bg, '#E2E8F0');
    doc.font(fRegular).fontSize(8.5).fillColor('#0F172A');
    doc.text(item.serviceLabel, colX[0] + 6, rowY + 6, { width: 182, ellipsis: true });
    doc.fillColor('#475569').text(item.unit, colX[1] + 4, rowY + 6, { width: 110, ellipsis: true });
    doc.font(fMono).fillColor('#0F172A').text(`${item.priceEur.toFixed(2)} €`, colX[2] + 4, rowY + 6, { width: 70 });

    const prevText =
      diff?.oldPriceEur !== null && diff?.oldPriceEur !== undefined
        ? `${diff.oldPriceEur.toFixed(2)} €`
        : version.versionNumber > 1
          ? `${item.priceEur.toFixed(2)} €`
          : '—';
    doc.fillColor('#64748B').text(prevText, colX[3] + 4, rowY + 6, { width: 60 });

    if (diff && diff.deltaEur !== null) {
      const sign = diff.deltaEur > 0 ? '+' : '';
      const pct = diff.deltaPct !== null ? ` (${sign}${diff.deltaPct.toFixed(1)}%)` : '';
      doc
        .font(fBold)
        .fillColor(diff.deltaEur > 0 ? '#B91C1C' : '#047857')
        .text(`${sign}${diff.deltaEur.toFixed(2)}€${pct}`, colX[4] + 2, rowY + 6, { width: 68 });
    } else {
      doc.font(fRegular).fillColor('#94A3B8').text(version.versionNumber > 1 ? '0 %' : '—', colX[4] + 4, rowY + 6);
    }
    doc.y = rowY + 22;
  });

  doc.moveDown(1);

  // Explicit Diff Section vs Previous Version
  doc
    .font(fBold)
    .fontSize(11)
    .fillColor('#0F172A')
    .text(
      isEn
        ? `2. Exact Changes vs. Previous Version (v${Math.max(1, version.versionNumber - 1)} -> v${version.versionNumber})`
        : `2. Přesné rozdíly oproti předchozí verzi (v${Math.max(1, version.versionNumber - 1)} -> v${version.versionNumber})`,
    );
  doc.moveDown(0.35);

  if (version.versionNumber === 1 || version.diffsFromPrevious.length === 0) {
    doc
      .font(fRegular)
      .fontSize(9)
      .fillColor('#475569')
      .text(
        version.versionNumber === 1
          ? isEn
            ? 'This is the initial archived baseline price list for this operator (no previous version to compare).'
            : 'Jedná se o výchozí archivovanou verzi ceníku tohoto operátora (neexistuje starší verze k porovnání).'
          : isEn
            ? 'No numeric price changes compared to the immediately preceding version.'
            : 'Oproti bezprostředně předchozí verzi nebyly zaznamenány žádné změny sazeb.',
      );
  } else {
    for (const d of version.diffsFromPrevious) {
      const sign = (d.deltaEur ?? 0) > 0 ? '+' : '';
      const pct = d.deltaPct !== null ? ` (${sign}${d.deltaPct.toFixed(1)} %)` : '';
      const color = d.changeType === 'increased' ? '#B91C1C' : d.changeType === 'decreased' ? '#047857' : '#1D4ED8';
      const line =
        d.changeType === 'added'
          ? `• ${d.serviceLabel} (${d.unit}): ${isEn ? 'Added' : 'Nová položka'} ${d.newPriceEur?.toFixed(2)} EUR`
          : d.changeType === 'removed'
            ? `• ${d.serviceLabel} (${d.unit}): ${isEn ? 'Removed (was' : 'Odebráno (dříve'} ${d.oldPriceEur?.toFixed(2)} EUR)`
            : `• ${d.serviceLabel} (${d.unit}): ${d.oldPriceEur?.toFixed(2)} EUR  →  ${d.newPriceEur?.toFixed(2)} EUR  [${sign}${d.deltaEur?.toFixed(2)} EUR${pct}]`;
      doc.font(fRegular).fontSize(9).fillColor(color).text(line, { width: 511 });
      doc.moveDown(0.2);
    }
  }

  doc.moveDown(1);
  doc
    .font(fRegular)
    .fontSize(8)
    .fillColor('#94A3B8')
    .text(`FulfillRadar EU — ${provider.name} (${provider.websiteUrl})`);

  return await new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}
