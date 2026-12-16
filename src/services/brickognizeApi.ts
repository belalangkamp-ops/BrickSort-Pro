import type { BrickognizeItem } from '../types/bricks';

interface BrickognizeRawResponse {
  listing_id?: string;
  items?: Array<{
    id?: string | number;
    name?: string;
    img_url?: string | null;
    score?: number;
    category?: string;
  }>;
}

const BRICKOGNIZE_ENDPOINTS = [
  'https://api.brickognize.com/predict/parts/',
  'https://api.brickognize.com/predict/',
  'https://brickognize.com/predict/',
];

export async function recognizeBrickImage(
  imageBlob: Blob,
  useCorsProxyFallback = true
): Promise<BrickognizeItem[]> {
  let lastError: unknown = null;

  for (const endpoint of BRICKOGNIZE_ENDPOINTS) {
    const formData = new FormData();
    formData.append('query_image', imageBlob, 'scan.jpg');

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
        },
        body: formData,
      });

      if (!response.ok) {
        lastError = new Error(`Brickognize HTTP ${response.status}`);
        continue;
      }

      const data = (await response.json()) as BrickognizeRawResponse;
      return normalizeBrickognizeItems(data);
    } catch (err) {
      lastError = err;
      if (useCorsProxyFallback) {
        try {
          const proxiedUrl = `https://corsproxy.io/?${encodeURIComponent(endpoint)}`;
          const proxyForm = new FormData();
          proxyForm.append('query_image', imageBlob, 'scan.jpg');

          const proxyRes = await fetch(proxiedUrl, {
            method: 'POST',
            headers: {
              Accept: 'application/json',
            },
            body: proxyForm,
          });

          if (proxyRes.ok) {
            const data = (await proxyRes.json()) as BrickognizeRawResponse;
            return normalizeBrickognizeItems(data);
          }
        } catch (proxyErr) {
          lastError = proxyErr;
        }
      }
    }
  }

  throw new Error(
    lastError instanceof Error
      ? `Brickognize-Erkennung fehlgeschlagen: ${lastError.message}`
      : 'Brickognize API konnte nicht erreicht werden.'
  );
}

function normalizeBrickognizeItems(
  data: BrickognizeRawResponse
): BrickognizeItem[] {
  const rawItems = Array.isArray(data.items) ? data.items : [];
  return rawItems
    .filter((item) => item.id != null && String(item.id).trim() !== '')
    .map((item) => ({
      id: String(item.id).trim(),
      name: item.name ? String(item.name) : `Teil ${item.id}`,
      img_url: item.img_url ? String(item.img_url) : null,
      score: typeof item.score === 'number' ? item.score : 0,
      category: item.category ? String(item.category) : undefined,
    }))
    .sort((a, b) => b.score - a.score);
}
