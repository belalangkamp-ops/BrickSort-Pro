import type { BuildingInstructionBooklet } from '../types/bricks';

const LEGO_SEARCH_ENDPOINT =
  'https://services.slingshot.lego.com/api/v4/lego_historic_product_read/_search';
const LEGO_PUBLIC_KEY = 'p0OKLXd8US1YsquudM1Ov9Ja7H91jhamak9EMrRB';

export interface LegoRawInstructionEntry {
  id?: string;
  description?: string;
  type?: string;
  sequence?: {
    element?: number;
    total?: number;
  };
  image?: {
    url?: string;
  };
  file?: {
    url?: string;
    size?: number;
  };
}

export interface LegoInstructionsResult {
  coverImageUrl: string | null;
  booklets: BuildingInstructionBooklet[];
  officialPageUrl: string;
}

export function extractBaseSetNumber(setNum: string): string {
  const cleaned = setNum.trim().toUpperCase();
  const hyphenIdx = cleaned.indexOf('-');
  return hyphenIdx > 0 ? cleaned.slice(0, hyphenIdx) : cleaned;
}

export function getOfficialLegoInstructionsPageUrl(setNum: string): string {
  const baseNum = extractBaseSetNumber(setNum);
  return `https://www.lego.com/de-de/service/buildinginstructions/${encodeURIComponent(baseNum)}`;
}

export function parseLegoInstructionsResponse(
  rawJson: unknown,
  setNum: string
): LegoInstructionsResult {
  const officialPageUrl = getOfficialLegoInstructionsPageUrl(setNum);
  if (!rawJson || typeof rawJson !== 'object') {
    return { coverImageUrl: null, booklets: [], officialPageUrl };
  }

  const hits = (rawJson as {
    hits?: {
      hits?: Array<{
        _source?: {
          product_versions?: Array<{
            building_instructions?: LegoRawInstructionEntry[];
          }>;
        };
      }>;
    };
  })?.hits?.hits;

  const versions = hits?.[0]?._source?.product_versions;
  if (!Array.isArray(versions) || versions.length === 0) {
    return { coverImageUrl: null, booklets: [], officialPageUrl };
  }

  // Prefer European/international version (V29) if multiple versions exist, otherwise first version with instructions
  const versionsWithInstructions = versions.filter(
    (v) =>
      Array.isArray(v.building_instructions) &&
      v.building_instructions.length > 0
  );
  if (versionsWithInstructions.length === 0) {
    return { coverImageUrl: null, booklets: [], officialPageUrl };
  }

  const preferredVersion =
    versionsWithInstructions.find((v) =>
      v.building_instructions?.some((b) =>
        (b.description || '').toUpperCase().includes('V29')
      )
    ) || versionsWithInstructions[0];

  const seenPdf = new Set<string>();
  const booklets: BuildingInstructionBooklet[] = [];

  for (const entry of preferredVersion.building_instructions || []) {
    const pdfUrl = entry.file?.url?.trim();
    if (!pdfUrl || seenPdf.has(pdfUrl)) continue;
    seenPdf.add(pdfUrl);

    const isExtra = Boolean(
      entry.type && entry.type !== 'product.bi.core'
    );
    booklets.push({
      id: entry.id || pdfUrl,
      description: entry.description || 'LEGO Bauanleitung',
      imageUrl: entry.image?.url?.trim() || null,
      pdfUrl,
      sequenceElement: entry.sequence?.element ?? 1,
      sequenceTotal: entry.sequence?.total ?? 1,
      fileSize: entry.file?.size,
      isExtra,
    });
  }

  booklets.sort((a, b) => {
    if (Boolean(a.isExtra) !== Boolean(b.isExtra)) {
      return a.isExtra ? 1 : -1;
    }
    return a.sequenceElement - b.sequenceElement;
  });

  const primaryBooklet =
    booklets.find((b) => !b.isExtra && b.imageUrl) ||
    booklets.find((b) => b.imageUrl) ||
    null;

  return {
    coverImageUrl: primaryBooklet?.imageUrl || null,
    booklets,
    officialPageUrl,
  };
}

export async function fetchLegoBuildingInstructions(
  setNum: string,
  useCorsProxyFallback = true
): Promise<LegoInstructionsResult> {
  const baseNum = extractBaseSetNumber(setNum);
  const officialPageUrl = getOfficialLegoInstructionsPageUrl(setNum);
  if (!baseNum) {
    return { coverImageUrl: null, booklets: [], officialPageUrl };
  }

  const body = JSON.stringify({
    _source: ['product_number', 'product_versions.building_instructions'],
    from: 0,
    size: 1,
    query: {
      bool: {
        must: [{ term: { product_number: baseNum } }],
      },
    },
  });

  const headers: HeadersInit = {
    'content-type': 'application/json',
    'x-api-key': LEGO_PUBLIC_KEY,
  };

  try {
    const res = await fetch(LEGO_SEARCH_ENDPOINT, {
      method: 'POST',
      headers,
      body,
    });
    if (res.ok) {
      const json = await res.json();
      return parseLegoInstructionsResponse(json, setNum);
    }
  } catch (err) {
    if (useCorsProxyFallback) {
      try {
        const proxied = `https://corsproxy.io/?${encodeURIComponent(
          LEGO_SEARCH_ENDPOINT
        )}`;
        const proxyRes = await fetch(proxied, {
          method: 'POST',
          headers,
          body,
        });
        if (proxyRes.ok) {
          const json = await proxyRes.json();
          return parseLegoInstructionsResponse(json, setNum);
        }
      } catch {
        // Fallback cleanly to empty instructions with officialPageUrl
      }
    }
    void err;
  }

  return { coverImageUrl: null, booklets: [], officialPageUrl };
}

export function formatFileSizeMb(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1).replace('.', ',')} MB`;
}
