import { GoogleGenAI } from '@google/genai';

let cachedTranslatorAi: GoogleGenAI | null = null;

function getTranslatorAi(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!cachedTranslatorAi) {
    cachedTranslatorAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedTranslatorAi;
}

export function detectLanguageCode(text: string, url = ''): string {
  const sample = `${text.slice(0, 2500)}`.toLowerCase();
  const lowerUrl = url.toLowerCase();

  if (/[ěščřžůďťň]/.test(sample) || lowerUrl.includes('.cz/')) return 'CS';
  if (/[ľĺŕôä]/.test(sample) || lowerUrl.includes('.sk/')) return 'SK';
  if (/[äöüß]/.test(sample) && /\b(und|der|die|das|für|mit|lager|versand)\b/.test(sample)) return 'DE';
  if (/[àâçéèêëîïôùûü]/.test(sample) && /\b(les|des|pour|avec|logistique|livraison)\b/.test(sample)) return 'FR';
  if (/[ąćęłńóśźż]/.test(sample) || lowerUrl.includes('.pl/')) return 'PL';
  if (/\b(voor|het|een|van|magazijn|verzending)\b/.test(sample) || lowerUrl.includes('.nl/')) return 'NL';
  if (/\b(para|con|envío|almacén|logística)\b/.test(sample) || lowerUrl.includes('.es/')) return 'ES';
  if (/\b(della|per|spedizione|magazzino|logistica)\b/.test(sample) || lowerUrl.includes('.it/')) return 'IT';
  return 'EN';
}

export interface MultilingualArchiveTranslation {
  originalLanguage: string;
  csText: string | null;
  enText: string | null;
  translatedByAi: boolean;
}

export async function translateSourceToMultilingual(params: {
  title: string;
  plainText: string;
  sourceUrl: string;
  hintLanguage?: string;
}): Promise<MultilingualArchiveTranslation> {
  const detected = (params.hintLanguage || detectLanguageCode(params.plainText, params.sourceUrl))
    .trim()
    .toUpperCase()
    .slice(0, 8);

  const trimmed = params.plainText.trim().slice(0, 7500);
  if (!trimmed) {
    return {
      originalLanguage: detected,
      csText: null,
      enText: null,
      translatedByAi: false,
    };
  }

  const ai = getTranslatorAi();
  if (!ai) {
    return {
      originalLanguage: detected,
      csText: detected === 'CS' ? trimmed : null,
      enText: detected === 'EN' ? trimmed : null,
      translatedByAi: false,
    };
  }

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      store: false,
      generation_config: { thinking_level: 'low' },
      system_instruction:
        'You are a precise European logistics and e-commerce fulfillment translator. Given scraped source text (which may be in CS, EN, DE, FR, PL, NL, SK, IT, or ES), detect its exact original ISO language code (e.g., CS, EN, DE, FR, PL, NL, SK, IT, ES) and produce faithful, clean, structured full-text translations in BOTH Czech (csText) and English (enText). Keep all numbers, prices, EUR values, company names, URLs, and dates intact. Return strictly JSON.',
      input: [
        `Source URL: ${params.sourceUrl}`,
        `Document title: ${params.title}`,
        `Detected language hint: ${detected}`,
        '--- SOURCE TEXT START ---',
        trimmed,
        '--- SOURCE TEXT END ---',
      ].join('\n'),
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            originalLanguage: { type: 'string' },
            csText: { type: 'string' },
            enText: { type: 'string' },
          },
          required: ['originalLanguage', 'csText', 'enText'],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      return {
        originalLanguage: detected,
        csText: detected === 'CS' ? trimmed : null,
        enText: detected === 'EN' ? trimmed : null,
        translatedByAi: false,
      };
    }

    const parsed = JSON.parse(raw) as {
      originalLanguage?: string;
      csText?: string;
      enText?: string;
    };

    const origLang = (parsed.originalLanguage || detected).trim().toUpperCase().slice(0, 8);
    const headerCs = `ZDROJ: ${params.sourceUrl}\nPŮVODNÍ JAZYK: ${origLang}\nJAZYKOVÁ MUTACE: Čeština (CS)\n---\n`;
    const headerEn = `SOURCE: ${params.sourceUrl}\nORIGINAL LANGUAGE: ${origLang}\nLANGUAGE EDITION: English (EN)\n---\n`;

    return {
      originalLanguage: origLang,
      csText: parsed.csText?.trim()
        ? (parsed.csText.startsWith('ZDROJ:') ? parsed.csText.trim() : headerCs + parsed.csText.trim())
        : detected === 'CS'
          ? trimmed
          : null,
      enText: parsed.enText?.trim()
        ? (parsed.enText.startsWith('SOURCE:') ? parsed.enText.trim() : headerEn + parsed.enText.trim())
        : detected === 'EN'
          ? trimmed
          : null,
      translatedByAi: true,
    };
  } catch (err) {
    console.warn('[Translator] AI translation skipped:', err instanceof Error ? err.message : err);
    return {
      originalLanguage: detected,
      csText: detected === 'CS' ? trimmed : null,
      enText: detected === 'EN' ? trimmed : null,
      translatedByAi: false,
    };
  }
}
