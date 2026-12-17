export interface NewsTranslationPatch {
  titleEn: string;
  summaryEn: string;
  keyFactsEn: string[];
  titleOriginal?: string;
  summaryOriginal?: string;
  originalLanguage?: string;
}

export const SEED_NEWS_TRANSLATIONS: Record<string, NewsTranslationPatch> = {
  news_1: {
    originalLanguage: 'CS',
    titleOriginal: 'Skladon rozšiřuje automatizaci v Ostravě-Mošnově o 24 AMR robotů a novou třídicí linku',
    titleEn: 'Skladon expands Ostrava-Mošnov automation with 24 AMR robots and a new sorting line',
    summaryEn:
      'A €2.8M investment raises daily dispatch capacity at the fulfillment center to 38,000 parcels while keeping error rates below 0.04%.',
    keyFactsEn: [
      '24 new autonomous mobile robots (AMR)',
      '€2.8M investment into goods-to-person zone',
      'Dispatch capacity of 38,000 parcels/day',
    ],
  },
  news_2: {
    originalLanguage: 'EN',
    titleOriginal: 'FHB Group deploys 3D box-on-demand packaging machines and 14,500 parcels/h cross-belt sorter',
    titleEn: 'FHB Group deploys 3D packaging machines and a 14,500 parcels/h cross-belt sorter',
    summaryEn:
      'New on-demand box-sizing lines in Senec reduce empty air volume in parcels by 34% and significantly cut volumetric shipping costs.',
    keyFactsEn: [
      'Cross-belt sorter: 14,500 parcels per hour',
      '34% reduction in box volume and void fill',
      'Fully automated weighing, scanning, and labeling',
    ],
  },
  news_3: {
    originalLanguage: 'DE',
    titleOriginal: 'FIEGE Geschäftsbericht: Konzernumsatz überschreitet 2,08 Mrd. EUR, E-Commerce als Wachstumstreiber',
    summaryOriginal:
      'Die FIEGE Gruppe bestätigt im Geschäftsbericht einen Umsatz von 2,08 Mrd. EUR und ein EBITDA von 148 Mio. EUR, getragen von +14 % Wachstum im E-Commerce-Fulfillment.',
    titleEn: 'FIEGE Annual Report: Group revenue exceeds €2.08B driven by e-commerce growth',
    summaryEn:
      'The omnichannel and fashion fulfillment division grew 14% YoY and handled over 92M parcels across 16 European countries.',
    keyFactsEn: [
      'Total revenue €2.08B (+7.8% YoY)',
      'EBITDA €148M',
      '92M e-commerce parcels annually',
    ],
  },
  news_4: {
    originalLanguage: 'CS',
    titleOriginal: 'Skladon zveřejnil účetní závěrku v Justice.cz: obrat 18,4 mil. EUR a zisk 1,18 mil. EUR',
    titleEn: 'Skladon files financial statements on Justice.cz: €18.4M revenue and €1.18M net profit',
    summaryEn:
      'The published annual report confirms 24.5% YoY revenue growth and an increase in dispatched volume to 4.8M parcels.',
    keyFactsEn: [
      'Revenue €18.4M (+24.5% YoY)',
      'EBITDA €2.15M',
      '4.8M dispatched parcels',
    ],
  },
  news_5: {
    originalLanguage: 'CS',
    titleOriginal: 'Mailstep a Skladon na Czech On-line Expo & LogiMAT: D+1 doručení do Německa a Rakouska',
    titleEn: 'Mailstep and Skladon at Czech On-line Expo & LogiMAT: D+1 delivery into Germany and Austria',
    summaryEn:
      'Speakers presented case studies on multi-warehouse inventory placement and reverse logistics cost optimization across the DACH region.',
    keyFactsEn: [
      'Main stage panel at Czech On-line Expo Prague',
      'Exhibitor booth at LogiMAT Stuttgart',
      'D+1 delivery benchmark into Germany',
    ],
  },
  news_6: {
    originalLanguage: 'EN',
    titleOriginal: 'byrd and Hive at E-commerce Berlin Expo & DELIVER Europe: AI order routing & green packaging',
    titleEn: 'byrd and Hive at E-commerce Berlin Expo & DELIVER Europe: AI order routing',
    summaryEn:
      'Both operators demonstrated real-time automatic warehouse selection based on stock availability, carrier pricing, and carbon footprint.',
    keyFactsEn: [
      'Keynote at DELIVER Europe (Amsterdam)',
      'Joint showcase at E-commerce Berlin Expo',
      '11% reduction in average last-mile shipping cost',
    ],
  },
  news_7: {
    originalLanguage: 'DE',
    titleOriginal: 'LogiMAT Stuttgart: Arvato und Monta zeigen neue AutoStore R5 Pro Generation & KI-Kommissionierarme',
    summaryOriginal:
      'Auf der LogiMAT in Stuttgart präsentierten führende europäische 3PL-Anbieter eine Senkung der Kommissionierkosten um 22 % durch die Kombination aus AutoStore R5 Pro und KI-Vision-Armen.',
    titleEn: 'LogiMAT Stuttgart: Arvato and Monta unveil next-gen AutoStore R5 Pro and AI picking arms',
    summaryEn:
      'At Europe’s flagship intralogistics trade fair in Stuttgart, operators revealed a 22% drop in unit picking costs combining AutoStore R5 Pro with AI vision picking arms.',
    keyFactsEn: [
      'Source: LogiMAT Stuttgart (DE/EN)',
      '22% reduction in Pick & Pack unit cost',
      'Exotec Skypod & AutoStore R5 Pro deployments',
    ],
  },
  news_8: {
    originalLanguage: 'FR',
    titleOriginal: 'SITL Paris : Bigblue et DHL présentent la livraison zéro émission et la consolidation IA des retours en Europe de l’Ouest',
    summaryOriginal:
      'Le salon SITL à Paris a annoncé de nouveaux partenariats entre prestataires 3PL et transporteurs électriques locaux dans 18 métropoles européennes.',
    titleEn: 'SITL Paris: Bigblue and DHL unveil zero-emission delivery and AI returns consolidation in Western Europe',
    summaryEn:
      'The Paris logistics exhibition announced new partnerships between 3PL operators and local electric last-mile carriers across 18 European metropolitan areas.',
    keyFactsEn: [
      'Source: SITL Paris (FR/EN)',
      'Coverage across 18 metros in FR, DE, NL, ES',
      'Automated returns consolidation cuts costs by 16%',
    ],
  },
  news_9: {
    originalLanguage: 'EN',
    titleOriginal: 'ProMat & MODEX benchmark: Locus Robotics and Hai Robotics accelerate deployments in DHL and ShipBob European hubs',
    titleEn: 'ProMat & MODEX benchmark: Locus Robotics and Hai Robotics accelerate deployments in DHL and ShipBob EU hubs',
    summaryEn:
      'Automation technologies debuted at ProMat (Chicago) and MODEX (Atlanta) are scaling rapidly across European fulfillment centers in Poland, Germany, and the Netherlands.',
    keyFactsEn: [
      'Global trade fairs ProMat / MODEX (USA)',
      'Over 5,000 AMR robots across DHL’s European network',
      'Payback period under 18 months',
    ],
  },
  news_10: {
    originalLanguage: 'EN',
    titleOriginal: 'Parcel+Post Expo: Connecting fulfillment warehouses with automated parcel lockers accelerates cross-border in CEE',
    titleEn: 'Parcel+Post Expo: Connecting fulfillment hubs with automated parcel lockers accelerates CEE cross-border',
    summaryEn:
      'Parcel+Post Expo highlighted out-of-home (PUDO/locker) shipping surging to 41% of all B2C parcels dispatched from European 3PL fulfillment hubs in the CEE region.',
    keyFactsEn: [
      'Global trade fair Parcel+Post Expo (EN)',
      '41% of CEE parcels routed to lockers & PUDO points',
      'Automated sorting integrations for Packeta & InPost',
    ],
  },
  news_11: {
    originalLanguage: 'EN',
    titleOriginal: 'Supply Chain Dive: 60% of European 3PLs introduced stricter ASN penalties and Q4 peak surcharges (+9% to +15%)',
    titleEn: 'Supply Chain Dive: 60% of European 3PLs enforce stricter ASN penalties and Q4 peak surcharges (+9% to +15%)',
    summaryEn:
      'International pricing analysis reveals a shift from flat unit rates to multi-part tariffs with mandatory SaaS licenses, lot-tracking fees, and non-compliant ASN penalties.',
    keyFactsEn: [
      'Source: Supply Chain Dive & The Loadstar (EN)',
      'Average Q4 peak surcharge +11.8%',
      'Rising penalties for non-compliant ASN inbound notices',
    ],
  },
  news_12: {
    originalLanguage: 'NL',
    titleOriginal: 'LinkedIn & YouTube: Monta toont nachtelijke 24/7 werking van nieuwe AutoStore-lijn met eOperator-robotarmen',
    summaryOriginal:
      'Op LinkedIn en YouTube presenteerde Monta de continue nachtelijke inzet van eOperator-pickrobots, waarmee bestellingen tot 23:59 uur dezelfde avond worden verwerkt.',
    titleEn: 'LinkedIn & YouTube: Monta showcases live footage of new AutoStore line with eOperator robotic arms',
    summaryEn:
      'On its official LinkedIn and YouTube channels, Dutch operator Monta demonstrated lights-out overnight robotic picking supporting same-day dispatch cut-offs up to 23:59.',
    keyFactsEn: [
      'Source: LinkedIn / YouTube Monta',
      'Lights-out overnight picking without manual operators',
      '35% higher peak-season throughput',
    ],
  },
  news_13: {
    originalLanguage: 'CS',
    titleOriginal: 'Facebook & LinkedIn: Skladon a Mailstep zveřejnily předvánoční SLA cut-off časy a nábor na pozice logistických specialistů',
    titleEn: 'Facebook & LinkedIn: Skladon and Mailstep publish pre-Christmas SLA cut-off times and logistics hiring updates',
    summaryEn:
      'Official social channels of Czech fulfillment operators deliver the earliest operational signals on expanded weekend shifts, new carrier line-hauls, and commercial team changes.',
    keyFactsEn: [
      'Source: Facebook & LinkedIn (Skladon, Mailstep)',
      'Extended weekend shifts for Q4 peak volumes',
      'Actively announced new e-commerce client wins',
    ],
  },
};

export const SEED_ARCHIVE_EN_TEXTS: Record<string, { originalLanguage: string; enContent: string }> = {
  arch_skladon_web: {
    originalLanguage: 'CS',
    enContent: [
      'SOURCE: https://www.skladon.cz/cenik-fulfillmentu',
      'ORIGINAL LANGUAGE: CS | LANGUAGE EDITION: English (EN)',
      '---',
      'Skladon (Ostrava-Mošnov distribution center, 16,000 m2).',
      'Inbound receiving: from €10.50 / EUR pallet, SKU & EAN inspection and putaway.',
      'Storage: €11.80 / pallet location / month; shelf bin €4.20 / month.',
      'Pick & Pack: €1.35 / order (1st unit), each additional unit +€0.28.',
      'Packaging material: from €0.32 / parcel (cardboard box or mailer + void fill).',
      'Returns handling: €1.95 / returned parcel including quality check and restocking.',
      'Contractual fees: Minimum monthly billing €650, ERP/WMS onboarding from €490 one-time, Q4 Peak Season surcharge (Nov–Dec) +12% on Pick & Pack.',
    ].join('\n'),
  },
  arch_mailstep_web: {
    originalLanguage: 'CS',
    enContent: [
      'SOURCE: https://www.mailstep.cz/sluzby/fulfillment',
      'ORIGINAL LANGUAGE: CS | LANGUAGE EDITION: English (EN)',
      '---',
      'Mailstep operates fulfillment centers in Prague-Horní Počernice and a network of partner warehouses in DE, IT, ES, UK, and PL (Mailship).',
      'Inbound: €11.20 / pallet; piece receiving €0.14 / unit.',
      'Storage: €12.40 / pallet / month; shelf position €4.50 / month.',
      'Pick & Pack: €1.45 / order + €0.30 each additional unit.',
      'Integration via Mailship API, same-day dispatch cut-off 15:00 CET.',
      'Additional / hidden fees: Mailship platform monthly license €89, relabeling unlabeled goods without EAN €0.25 / unit, Q4 seasonal surcharge 10%.',
    ].join('\n'),
  },
  arch_fulfillmentcz_web: {
    originalLanguage: 'CS',
    enContent: [
      'SOURCE: https://www.fulfillment.cz/cenik',
      'ORIGINAL LANGUAGE: CS | LANGUAGE EDITION: English (EN)',
      '---',
      'Fulfillment.cz (Zdiby near Prague, 11,500 m2) offers transparent pricing for mid-sized and growing e-shops.',
      'Inbound: €9.80 / pallet. Storage: €10.90 / pallet / month.',
      'Pick & Pack: €1.28 / order + €0.25 per extra unit. Returns: €1.75 / parcel.',
      'Additional fees: minimum monthly spend €450, annual physical stocktake €29 / hour, long-term slow-moving stock (>180 days) +25% storage surcharge.',
    ].join('\n'),
  },
  arch_fhb_web: {
    originalLanguage: 'EN',
    enContent: [
      'SOURCE: https://www.fhbgroup.com/en/fulfillment-services',
      'ORIGINAL LANGUAGE: EN | LANGUAGE EDITION: English (EN)',
      '---',
      'FHB Group — largest independent fulfillment operator in CEE (Slovakia, 35,000 m2 warehouse space, own daily line-haul routes to 14 EU countries).',
      'Inbound: €9.40 / pallet. Storage: €10.20 / pallet / month.',
      'Pick & Pack: €1.18 / order + €0.22 extra item (automated sorting and 3D box lines).',
      'Notes: Minimum 1,200 orders/month, local return consolidation addresses in DE/IT/RO at €45/country/month, variable fuel & road-toll surcharge 4–7%.',
    ].join('\n'),
  },
  arch_byrd_web: {
    originalLanguage: 'EN',
    enContent: [
      'SOURCE: https://getbyrd.com/en/pricing',
      'ORIGINAL LANGUAGE: EN | LANGUAGE EDITION: English (EN)',
      '---',
      'byrd (Vienna / Berlin) operates a cloud network of 25+ partner warehouses across DE, AT, FR, UK, NL, IT, ES.',
      'Inbound: €14.50 / pallet. Storage: €15.80 / pallet / month. Pick & Pack: €2.15 / order + €0.42 extra unit. Returns: €2.90 / parcel.',
      'Contractual fees: €149/month software & account management fee, €35/delivery penalty for non-compliant ASN, surcharge for multi-box packaging.',
    ].join('\n'),
  },
  arch_hive_web: {
    originalLanguage: 'EN',
    enContent: [
      'SOURCE: https://www.hive.app/pricing',
      'ORIGINAL LANGUAGE: EN | LANGUAGE EDITION: English (EN)',
      '---',
      'Hive operates its own tech-enabled fulfillment centers in Germany, France, Italy, Spain, and Poland.',
      'Inbound: €13.20 / pallet. Storage: €14.90 / pallet / month. Pick & Pack: €1.95 / order + €0.38 extra unit. Returns: €2.65 / parcel (with branded return portal).',
      'Additional fees: Hive App SaaS fee €129/month, batch & expiry tracking (FEFO) +€0.12/pick, Q4 Peak surcharge +€0.25/order.',
    ].join('\n'),
  },
  arch_fiege_web: {
    originalLanguage: 'DE',
    enContent: [
      'SOURCE: https://www.fiege.com/en/solutions/ecommerce-fulfillment',
      'ORIGINAL LANGUAGE: DE | LANGUAGE EDITION: English (EN)',
      '---',
      'FIEGE (Greven, DE) — leading European contract logistics & omnichannel fulfillment provider (136 locations across 16 countries, 4.5M m2).',
      'Indicative enterprise rates (10,000+ parcels/month): inbound €12.00/pallet, storage €13.10/pallet/month, pick & pack €1.72/order.',
      'Contractual terms: EDI/SAP integration €4,500–€15,000, 24–36 month lock-in, annual German wage & inflation indexation.',
    ].join('\n'),
  },
};
