import type {
  AppLanguage,
  ChangeHistoryEntry,
  HiddenFeeSeverity,
  NewsCategory,
  SourceType,
} from '../types/fulfillment';

export function isSafeHttpUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function formatDateCz(
  iso: string | null | undefined,
  lang: AppLanguage = 'cs',
): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(lang === 'en' ? 'en-GB' : 'cs-CZ', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function formatDateTimeCz(
  iso: string | null | undefined,
  lang: AppLanguage = 'cs',
): string {
  if (!iso) return lang === 'en' ? 'Never' : 'Nikdy';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(lang === 'en' ? 'en-GB' : 'cs-CZ', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatEur(
  value: number | null | undefined,
  digits = 2,
  lang: AppLanguage = 'cs',
): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  const formatted = value.toLocaleString(lang === 'en' ? 'en-GB' : 'cs-CZ', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return lang === 'en' ? `€${formatted}` : `${formatted} €`;
}

export function formatInt(
  value: number | null | undefined,
  lang: AppLanguage = 'cs',
): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return Math.round(value).toLocaleString(lang === 'en' ? 'en-GB' : 'cs-CZ');
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function newsCategoryLabel(
  cat: NewsCategory,
  lang: AppLanguage = 'cs',
): string {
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
      return 'Expanze a trh';
  }
}

export function newsCategoryColor(cat: NewsCategory): string {
  switch (cat) {
    case 'robotizace':
      return 'text-[#1D4ED8]';
    case 'vyrocni_zpravy':
      return 'text-[#0F766E]';
    case 'konference':
      return 'text-[#7C3AED]';
    default:
      return 'text-[#475569]';
  }
}

export function severityLabel(
  sev: HiddenFeeSeverity,
  lang: AppLanguage = 'cs',
): string {
  if (lang === 'en') {
    if (sev === 'high') return 'High impact';
    if (sev === 'medium') return 'Medium impact';
    return 'Low impact';
  }
  if (sev === 'high') return 'Vysoký dopad';
  if (sev === 'medium') return 'Střední dopad';
  return 'Nízký dopad';
}

export function severityColor(sev: HiddenFeeSeverity): string {
  if (sev === 'high') return 'text-[#B91C1C]';
  if (sev === 'medium') return 'text-[#B45309]';
  return 'text-[#15803D]';
}

export function sourceTypeLabel(
  type: SourceType,
  lang: AppLanguage = 'cs',
): string {
  if (lang === 'en') {
    switch (type) {
      case 'cenik':
        return 'Pricing & SLA';
      case 'vyrocni_zprava':
        return 'Annual Report / Registry';
      case 'zpravodajstvi':
        return 'Industry News';
      case 'recenze':
        return 'Review Portal';
      case 'konference':
        return 'Conferences & Trade Fairs';
      case 'socialni_site':
        return 'Social Media (LI / FB / YT / X)';
      case 'kontakty':
        return 'Contacts & Leadership';
    }
  }
  switch (type) {
    case 'cenik':
      return 'Ceník a SLA';
    case 'vyrocni_zprava':
      return 'Výroční zpráva / rejstřík';
    case 'zpravodajstvi':
      return 'Zpravodajství';
    case 'recenze':
      return 'Recenzní portál';
    case 'konference':
      return 'Konference a veletrhy';
    case 'socialni_site':
      return 'Sociální sítě (LI / FB / YT / X)';
    case 'kontakty':
      return 'Kontakty a vedení';
  }
}

export function entityTypeLabel(
  type: ChangeHistoryEntry['entityType'],
  lang: AppLanguage = 'cs',
): string {
  if (lang === 'en') {
    switch (type) {
      case 'provider':
        return 'Operator';
      case 'price':
        return 'Service Price';
      case 'shipping':
        return 'Shipping Tariff';
      case 'hidden_fee':
        return 'Hidden Fee';
      case 'review':
        return 'Review';
      case 'news':
        return 'News';
      case 'contact':
        return 'Contact';
      case 'financial':
        return 'Annual Report';
      case 'client':
        return 'Client';
      case 'source':
        return 'Source Sync';
      case 'report':
        return 'PDF Report';
    }
  }
  switch (type) {
    case 'provider':
      return 'Operátor';
    case 'price':
      return 'Ceník';
    case 'shipping':
      return 'Tarif dopravy';
    case 'hidden_fee':
      return 'Skrytý poplatek';
    case 'review':
      return 'Recenze';
    case 'news':
      return 'Zpráva';
    case 'contact':
      return 'Kontakt';
    case 'financial':
      return 'Výroční zpráva';
    case 'client':
      return 'Klient';
    case 'source':
      return 'Synchronizace zdroje';
    case 'report':
      return 'PDF report';
  }
}
