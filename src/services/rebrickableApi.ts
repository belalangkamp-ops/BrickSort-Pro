import {
  getCachedSetTemplate,
  saveCachedSetTemplate,
} from '../db/storage';
import type { CachedSetTemplate, SetPartProgress } from '../types/bricks';
import { getStoredRebrickableApiKey } from '../utils/keyCrypto';
import { normalizeSetNumber } from '../utils/sortingLogic';
import { fetchLegoBuildingInstructions } from './legoInstructionsApi';

interface RebrickableSetResponse {
  set_num: string;
  name: string;
  year: number;
  num_parts: number;
  set_img_url: string | null;
}

interface RebrickablePartEntry {
  part: {
    part_num: string;
    name: string;
    part_img_url: string | null;
  };
  color: {
    id: number;
    name: string;
    rgb: string;
  };
  quantity: number;
  element_id: string | null;
  is_spare: boolean;
}

interface RebrickablePartsResponse {
  count: number;
  next: string | null;
  results: RebrickablePartEntry[];
}

async function fetchWithCorsFallback(
  url: string,
  apiKey: string,
  useCorsProxyFallback: boolean
): Promise<Response> {
  const headers: HeadersInit = {
    Authorization: `key ${apiKey}`,
    Accept: 'application/json',
  };

  try {
    const directRes = await fetch(url, { headers });
    return directRes;
  } catch (directError) {
    if (!useCorsProxyFallback) {
      throw directError;
    }
    const proxiedUrl = `https://corsproxy.io/?${encodeURIComponent(url)}`;
    const proxiedRes = await fetch(proxiedUrl, { headers });
    return proxiedRes;
  }
}

export async function fetchRebrickableSetTemplate(params: {
  rawSetNumber: string;
  customApiKey?: string;
  useCorsProxyFallback?: boolean;
  forceRefresh?: boolean;
}): Promise<{ template: CachedSetTemplate; fromCache: boolean }> {
  const setNum = normalizeSetNumber(params.rawSetNumber);
  if (!setNum) {
    throw new Error('Bitte eine gültige Set-Nummer eingeben (z. B. 7744).');
  }

  const useProxy = params.useCorsProxyFallback ?? true;

  if (!params.forceRefresh) {
    const cached = await getCachedSetTemplate(setNum);
    if (cached && cached.parts.length > 0) {
      if (!cached.manual_cover_url || !cached.building_instructions) {
        const legoData = await fetchLegoBuildingInstructions(
          cached.set_num,
          useProxy
        ).catch(() => null);
        if (legoData && (legoData.coverImageUrl || legoData.booklets.length > 0)) {
          const enriched: CachedSetTemplate = {
            ...cached,
            manual_cover_url: legoData.coverImageUrl || cached.manual_cover_url || null,
            building_instructions:
              legoData.booklets.length > 0
                ? legoData.booklets
                : cached.building_instructions,
          };
          await saveCachedSetTemplate(enriched);
          return { template: enriched, fromCache: true };
        }
      }
      return { template: cached, fromCache: true };
    }
  }

  const apiKey = params.customApiKey?.trim() || getStoredRebrickableApiKey();
  if (!apiKey) {
    throw new Error(
      'Kein Rebrickable API-Key freigeschaltet. Bitte Freunde-Passwort oder eigenen API-Key eingeben.'
    );
  }

  const setUrl = `https://rebrickable.com/api/v3/lego/sets/${encodeURIComponent(setNum)}/`;
  const setRes = await fetchWithCorsFallback(setUrl, apiKey, useProxy);

  if (setRes.status === 404) {
    throw new Error(`Set "${setNum}" wurde bei Rebrickable nicht gefunden.`);
  }
  if (setRes.status === 401 || setRes.status === 403) {
    throw new Error('Rebrickable API-Key wurde abgelehnt (401/403). Bitte Key in den Einstellungen prüfen.');
  }
  if (!setRes.ok) {
    throw new Error(`Rebrickable-Fehler (${setRes.status}) beim Laden von Set ${setNum}.`);
  }

  const setInfo = (await setRes.json()) as RebrickableSetResponse;

  // Load all pages of parts
  const partMap = new Map<string, Omit<SetPartProgress, 'found_qty'>>();
  let nextUrl: string | null =
    `https://rebrickable.com/api/v3/lego/sets/${encodeURIComponent(setInfo.set_num)}/parts/?page_size=1000`;

  let pageGuard = 0;
  while (nextUrl && pageGuard < 15) {
    pageGuard += 1;
    const partsRes = await fetchWithCorsFallback(nextUrl, apiKey, useProxy);
    if (!partsRes.ok) {
      throw new Error(`Fehler beim Laden der Teileliste (${partsRes.status}).`);
    }
    const partsData = (await partsRes.json()) as RebrickablePartsResponse;

    for (const entry of partsData.results) {
      const partNum = entry.part?.part_num || 'unknown';
      const colorId = entry.color?.id ?? 0;
      const isSpare = Boolean(entry.is_spare);
      const key = `${partNum}__${colorId}__${isSpare ? '1' : '0'}`;

      const existing = partMap.get(key);
      if (existing) {
        existing.needed_qty += entry.quantity || 1;
        if (!existing.element_id && entry.element_id) {
          existing.element_id = entry.element_id;
        }
        if (!existing.part_img_url && entry.part?.part_img_url) {
          existing.part_img_url = entry.part.part_img_url;
        }
      } else {
        partMap.set(key, {
          key,
          part_num: partNum,
          name: entry.part?.name || partNum,
          part_img_url: entry.part?.part_img_url || null,
          color_id: colorId,
          color_name: entry.color?.name || 'Unbekannt',
          color_rgb: (entry.color?.rgb || '94A3B8').replace(/^#/, ''),
          needed_qty: entry.quantity || 1,
          element_id: entry.element_id || null,
          is_spare: isSpare,
        });
      }
    }

    nextUrl = partsData.next;
  }

  const legoInstructions = await fetchLegoBuildingInstructions(
    setInfo.set_num,
    useProxy
  ).catch(() => null);

  const template: CachedSetTemplate = {
    set_num: setInfo.set_num,
    name: setInfo.name,
    year: setInfo.year || 2020,
    num_parts: setInfo.num_parts || Array.from(partMap.values()).reduce((s, p) => s + p.needed_qty, 0),
    set_img_url: setInfo.set_img_url || null,
    manual_cover_url: legoInstructions?.coverImageUrl || setInfo.set_img_url || null,
    building_instructions: legoInstructions?.booklets || [],
    cachedAt: Date.now(),
    parts: Array.from(partMap.values()),
  };

  await saveCachedSetTemplate(template);
  return { template, fromCache: false };
}
