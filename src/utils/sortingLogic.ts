import type {
  BrickognizeItem,
  MatchCandidate,
  ProfileBackupJson,
  SetPartProgress,
  UserSet,
} from '../types/bricks';
import {
  colorDistanceForBrickMatch,
  parseHexRgb,
  type RgbColor,
} from './colorDetection';

/**
 * Normalizes user-entered LEGO set numbers.
 * If no hyphen exists (e.g., "7744"), automatically appends "-1".
 */
export function normalizeSetNumber(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (!cleaned) return '';
  if (cleaned.includes('-')) return cleaned;
  return `${cleaned}-1`;
}

export interface SetStats {
  needed: number;
  found: number;
  remaining: number;
  percentage: number;
  isComplete: boolean;
}

export function calculateSetStats(
  parts: SetPartProgress[],
  includeSpares = false
): SetStats {
  let needed = 0;
  let found = 0;
  for (const part of parts) {
    if (!includeSpares && part.is_spare) continue;
    needed += part.needed_qty;
    found += Math.min(part.found_qty, part.needed_qty);
  }
  const remaining = Math.max(0, needed - found);
  const percentage = needed > 0 ? Math.min(100, (found / needed) * 100) : 100;
  return {
    needed,
    found,
    remaining,
    percentage,
    isComplete: needed > 0 ? remaining === 0 : true,
  };
}

export interface GlobalStats {
  totalNeeded: number;
  totalFound: number;
  totalRemaining: number;
  percentage: number;
  completedSets: number;
  totalSets: number;
}

export function calculateGlobalStats(
  sets: UserSet[],
  includeSpares = false
): GlobalStats {
  const activeSets = sets.filter((s) => s.active);
  let totalNeeded = 0;
  let totalFound = 0;
  let completedSets = 0;

  for (const set of activeSets) {
    const stats = calculateSetStats(set.parts, includeSpares);
    totalNeeded += stats.needed;
    totalFound += stats.found;
    if (stats.isComplete && stats.needed > 0) {
      completedSets += 1;
    }
  }

  const totalRemaining = Math.max(0, totalNeeded - totalFound);
  const percentage =
    totalNeeded > 0 ? Math.min(100, (totalFound / totalNeeded) * 100) : 0;

  return {
    totalNeeded,
    totalFound,
    totalRemaining,
    percentage,
    completedSets,
    totalSets: activeSets.length,
  };
}

/**
 * Strictly separates missing parts (found < needed), partially found parts (0 < found < needed),
 * and complete parts (found >= needed).
 */
export function partitionAndSortParts(
  parts: SetPartProgress[],
  filter: 'all' | 'missing' | 'found' | 'complete',
  searchQuery: string,
  includeSpares: boolean
): {
  missing: SetPartProgress[];
  partialFound: SetPartProgress[];
  complete: SetPartProgress[];
} {
  const query = searchQuery.trim().toLowerCase();

  const filtered = parts.filter((part) => {
    if (!includeSpares && part.is_spare) return false;
    if (!query) return true;
    return (
      part.name.toLowerCase().includes(query) ||
      part.part_num.toLowerCase().includes(query) ||
      part.color_name.toLowerCase().includes(query) ||
      (part.element_id && part.element_id.toLowerCase().includes(query))
    );
  });

  const missing: SetPartProgress[] = [];
  const partialFound: SetPartProgress[] = [];
  const complete: SetPartProgress[] = [];

  for (const part of filtered) {
    if (part.found_qty < part.needed_qty) {
      missing.push(part);
      if (part.found_qty > 0) {
        partialFound.push(part);
      }
    } else {
      complete.push(part);
    }
  }

  // Sort missing by largest remaining gap first, then color, then name
  missing.sort((a, b) => {
    const remDiff = (b.needed_qty - b.found_qty) - (a.needed_qty - a.found_qty);
    if (remDiff !== 0) return remDiff;
    const colorDiff = a.color_name.localeCompare(b.color_name, 'de');
    if (colorDiff !== 0) return colorDiff;
    return a.name.localeCompare(b.name, 'de');
  });

  // Sort partially found by highest progress ratio / found count first, then name
  partialFound.sort((a, b) => {
    const ratioDiff = b.found_qty / b.needed_qty - a.found_qty / a.needed_qty;
    if (Math.abs(ratioDiff) > 0.001) return ratioDiff;
    const foundDiff = b.found_qty - a.found_qty;
    if (foundDiff !== 0) return foundDiff;
    const nameDiff = a.name.localeCompare(b.name, 'de');
    if (nameDiff !== 0) return nameDiff;
    return a.color_name.localeCompare(b.color_name, 'de');
  });

  complete.sort((a, b) => a.name.localeCompare(b.name, 'de'));

  if (filter === 'missing') {
    return { missing, partialFound: [], complete: [] };
  }
  if (filter === 'found') {
    return { missing: [], partialFound, complete };
  }
  if (filter === 'complete') {
    return { missing: [], partialFound: [], complete };
  }
  return { missing, partialFound, complete };
}

/**
 * Matches Brickognize top-3 detected design IDs against parts across active sets.
 * When `detectedColor` is available and multiple color/set candidates exist, ranks closest color first
 * (breaking near-ties strictly by Set Priority).
 * Completed parts (remaining_qty === 0) are ALWAYS excluded from guessing/auto-selection; when
 * `options.includeCompleted` is true, they are appended after all open candidates so users can still
 * manually switch to them (marked as surplus / complete).
 */
export function matchBrickognizeItems(
  items: BrickognizeItem[],
  sets: UserSet[],
  includeSpares = false,
  preferredDesignId?: string,
  detectedColor?: RgbColor | null,
  options?: { includeCompleted?: boolean }
): {
  topItems: BrickognizeItem[];
  activeDesignId: string;
  candidates: MatchCandidate[];
} {
  const includeCompleted = Boolean(options?.includeCompleted);
  const topItems = items.slice(0, 3);
  if (topItems.length === 0) {
    return { topItems: [], activeDesignId: '', candidates: [] };
  }

  const activeSets = [...sets]
    .filter((s) => s.active)
    .sort((a, b) => a.priority - b.priority);

  const sortCandidateGroup = (group: MatchCandidate[]): MatchCandidate[] => {
    if (detectedColor && group.length > 1) {
      const scored = group.map((candidate) => {
        const parsed = parseHexRgb(candidate.part.color_rgb);
        const distance = parsed
          ? colorDistanceForBrickMatch(detectedColor, parsed)
          : Number.POSITIVE_INFINITY;
        return { candidate, distance };
      });

      scored.sort((a, b) => {
        if (Math.abs(a.distance - b.distance) <= 2.5) {
          return a.candidate.set_priority - b.candidate.set_priority;
        }
        return a.distance - b.distance;
      });

      return scored.map((entry) => entry.candidate);
    }

    return group;
  };

  const findCandidatesForDesignId = (item: BrickognizeItem): MatchCandidate[] => {
    const openMatches: MatchCandidate[] = [];
    const completedMatches: MatchCandidate[] = [];
    const targetId = item.id.trim().toLowerCase();

    for (const set of activeSets) {
      for (const part of set.parts) {
        if (!includeSpares && part.is_spare) continue;
        if (part.part_num.trim().toLowerCase() !== targetId) continue;

        const remaining = Math.max(0, part.needed_qty - part.found_qty);
        const candidate: MatchCandidate = {
          setId: set.id,
          set_num: set.set_num,
          set_name: set.name,
          set_priority: set.priority,
          part,
          remaining_qty: remaining,
          brickognize_score: item.score,
          brickognize_name: item.name,
          brickognize_img_url: item.img_url,
        };

        if (remaining > 0) {
          openMatches.push(candidate);
        } else if (includeCompleted) {
          completedMatches.push(candidate);
        }
      }
    }

    const sortedOpen = sortCandidateGroup(openMatches);
    if (!includeCompleted) {
      return sortedOpen;
    }
    const sortedCompleted = sortCandidateGroup(completedMatches);
    return [...sortedOpen, ...sortedCompleted];
  };

  if (preferredDesignId) {
    const selectedItem = topItems.find(
      (i) => i.id.toLowerCase() === preferredDesignId.toLowerCase()
    );
    if (selectedItem) {
      return {
        topItems,
        activeDesignId: selectedItem.id,
        candidates: findCandidatesForDesignId(selectedItem),
      };
    }
  }

  // First pass: pick the highest-scoring Brickognize item that still has open matches in active sets.
  const evaluated = topItems.map((item) => ({
    item,
    candidates: findCandidatesForDesignId(item),
  }));

  const firstWithOpen = evaluated.find((entry) =>
    entry.candidates.some((c) => c.remaining_qty > 0)
  );
  if (firstWithOpen) {
    return {
      topItems,
      activeDesignId: firstWithOpen.item.id,
      candidates: firstWithOpen.candidates,
    };
  }

  // Second pass (when includeCompleted): fall back to first item that exists in active sets (completed/surplus).
  if (includeCompleted) {
    const firstWithAny = evaluated.find((entry) => entry.candidates.length > 0);
    if (firstWithAny) {
      return {
        topItems,
        activeDesignId: firstWithAny.item.id,
        candidates: firstWithAny.candidates,
      };
    }
  }

  return {
    topItems,
    activeDesignId: topItems[0].id,
    candidates: [],
  };
}

export interface SetPartAdjustment {
  setId: string;
  partKey: string;
  delta: number;
}

/**
 * Applies one or more part quantity adjustments across sets in a single atomic pass,
 * accumulating net deltas per (setId, partKey) and clamping found_qty to [0, needed_qty].
 */
export function applySetPartAdjustments(
  sets: UserSet[],
  adjustments: SetPartAdjustment[]
): { updatedSets: UserSet[]; touchedSets: UserSet[] } {
  if (adjustments.length === 0) {
    return { updatedSets: sets, touchedSets: [] };
  }

  const deltaBySetAndPart = new Map<string, Map<string, number>>();
  for (const adj of adjustments) {
    if (!adj.delta) continue;
    let partMap = deltaBySetAndPart.get(adj.setId);
    if (!partMap) {
      partMap = new Map<string, number>();
      deltaBySetAndPart.set(adj.setId, partMap);
    }
    partMap.set(adj.partKey, (partMap.get(adj.partKey) || 0) + adj.delta);
  }

  const touchedSets: UserSet[] = [];
  const updatedSets = sets.map((set) => {
    const partMap = deltaBySetAndPart.get(set.id);
    if (!partMap || partMap.size === 0) return set;

    let setChanged = false;
    const nextParts = set.parts.map((part) => {
      const delta = partMap.get(part.key);
      if (!delta) return part;
      const nextQty = Math.max(0, Math.min(part.needed_qty, part.found_qty + delta));
      if (nextQty !== part.found_qty) {
        setChanged = true;
        return { ...part, found_qty: nextQty };
      }
      return part;
    });

    if (!setChanged) return set;
    const updatedSet: UserSet = { ...set, parts: nextParts };
    touchedSets.push(updatedSet);
    return updatedSet;
  });

  return { updatedSets, touchedSets };
}

export function reorderSetPriorities(
  sets: UserSet[],
  setId: string,
  action: 'up' | 'down' | number
): UserSet[] {
  const sorted = [...sets].sort((a, b) => a.priority - b.priority);
  const currentIndex = sorted.findIndex((s) => s.id === setId);
  if (currentIndex === -1) return sorted;

  let targetIndex = currentIndex;
  if (action === 'up') {
    targetIndex = Math.max(0, currentIndex - 1);
  } else if (action === 'down') {
    targetIndex = Math.min(sorted.length - 1, currentIndex + 1);
  } else {
    targetIndex = Math.max(0, Math.min(sorted.length - 1, action));
  }

  if (targetIndex === currentIndex) {
    return sorted.map((s, idx) => ({ ...s, priority: idx + 1 }));
  }

  const [moved] = sorted.splice(currentIndex, 1);
  sorted.splice(targetIndex, 0, moved);

  return sorted.map((s, idx) => ({ ...s, priority: idx + 1 }));
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value == null ? '' : String(value);
  if (/[",\n\r;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateMissingPartsCsv(
  set: UserSet,
  includeSpares = false
): string {
  const header = [
    'Set-Nummer',
    'Design-ID',
    'LEGO-Element-ID',
    'Teilename',
    'Farbe',
    'Farbe-HEX',
    'Benötigt',
    'Gefunden',
    'Fehlend',
    'Ersatzteil',
  ].join(',');

  const { missing } = partitionAndSortParts(set.parts, 'missing', '', includeSpares);
  const rows = missing.map((p) =>
    [
      escapeCsvCell(set.set_num),
      escapeCsvCell(p.part_num),
      escapeCsvCell(p.element_id ?? ''),
      escapeCsvCell(p.name),
      escapeCsvCell(p.color_name),
      escapeCsvCell(`#${p.color_rgb}`),
      p.needed_qty,
      p.found_qty,
      p.needed_qty - p.found_qty,
      p.is_spare ? 'Ja' : 'Nein',
    ].join(',')
  );

  return [header, ...rows].join('\r\n');
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function generateBrickLinkXml(
  set: UserSet,
  includeSpares = false
): string {
  const { missing } = partitionAndSortParts(set.parts, 'missing', '', includeSpares);
  const itemsXml = missing
    .map((p) => {
      const missingQty = Math.max(0, p.needed_qty - p.found_qty);
      const remarks = `Set ${set.set_num} | ${p.color_name}${p.element_id ? ` | ElemID ${p.element_id}` : ''}`;
      return [
        '  <ITEM>',
        '    <ITEMTYPE>P</ITEMTYPE>',
        `    <ITEMID>${escapeXml(p.part_num)}</ITEMID>`,
        `    <MINQTY>${missingQty}</MINQTY>`,
        `    <REMARKS>${escapeXml(remarks)}</REMARKS>`,
        '  </ITEM>',
      ].join('\n');
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<INVENTORY>\n${itemsXml}\n</INVENTORY>`;
}

/**
 * Computes percentage difference (0..100) between two RGBA pixel arrays.
 * Uses luminance + color channel delta sampled on every 4th pixel for fast 300ms loop performance.
 */
export function computeFrameDifference(
  frameA: Uint8ClampedArray,
  frameB: Uint8ClampedArray
): number {
  const len = Math.min(frameA.length, frameB.length);
  if (len < 4) return 0;

  let diffSum = 0;
  let samples = 0;
  // Step by 16 bytes (every 4th RGBA pixel) for speed
  for (let i = 0; i < len; i += 16) {
    const dr = Math.abs(frameA[i] - frameB[i]);
    const dg = Math.abs(frameA[i + 1] - frameB[i + 1]);
    const db = Math.abs(frameA[i + 2] - frameB[i + 2]);
    diffSum += (dr + dg + db) / (3 * 255);
    samples += 1;
  }

  return samples > 0 ? (diffSum / samples) * 100 : 0;
}

export function evaluateScannerTrigger(params: {
  motionDiff: number;
  objectDiff: number;
  motionThreshold: number;
  objectThreshold: number;
  isLocked: boolean;
  hasBackground: boolean;
}): {
  state: 'ready' | 'motion' | 'trigger' | 'uncalibrated';
  shouldTrigger: boolean;
} {
  if (!params.hasBackground) {
    return { state: 'uncalibrated', shouldTrigger: false };
  }
  if (params.isLocked) {
    return { state: 'ready', shouldTrigger: false };
  }
  if (params.motionDiff >= params.motionThreshold) {
    return { state: 'motion', shouldTrigger: false };
  }
  if (params.objectDiff >= params.objectThreshold) {
    return { state: 'trigger', shouldTrigger: true };
  }
  return { state: 'ready', shouldTrigger: false };
}

export function validateProfileBackupJson(raw: unknown): ProfileBackupJson {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Ungültige JSON-Datei: Objekt erwartet.');
  }
  const data = raw as Record<string, unknown>;
  if (
    !data.profile ||
    typeof data.profile !== 'object' ||
    typeof (data.profile as Record<string, unknown>).name !== 'string'
  ) {
    throw new Error('Ungültige Backup-Struktur: Profilname fehlt.');
  }
  if (!Array.isArray(data.sets)) {
    throw new Error('Ungültige Backup-Struktur: Set-Liste fehlt.');
  }

  const profileName = (data.profile as Record<string, unknown>).name as string;
  if (!profileName.trim()) {
    throw new Error('Profilname im Backup darf nicht leer sein.');
  }

  const sets = data.sets.map((s, idx) => {
    if (!s || typeof s !== 'object') {
      throw new Error(`Ungültiges Set an Position ${idx + 1}.`);
    }
    const setObj = s as Record<string, unknown>;
    if (typeof setObj.set_num !== 'string' || typeof setObj.name !== 'string') {
      throw new Error(`Set-Nummer oder Name fehlt an Position ${idx + 1}.`);
    }
    if (!Array.isArray(setObj.parts)) {
      throw new Error(`Teileliste fehlt für Set ${setObj.set_num}.`);
    }
    const parts: SetPartProgress[] = setObj.parts.map((p) => {
      const partObj = p as Record<string, unknown>;
      const needed = Math.max(1, Number(partObj.needed_qty) || 1);
      const found = Math.max(0, Math.min(needed, Number(partObj.found_qty) || 0));
      return {
        key: String(
          partObj.key ||
            `${partObj.part_num}__${partObj.color_id}__${partObj.is_spare ? '1' : '0'}`
        ),
        part_num: String(partObj.part_num || ''),
        name: String(partObj.name || 'Unbekanntes Teil'),
        part_img_url:
          typeof partObj.part_img_url === 'string' ? partObj.part_img_url : null,
        color_id: Number(partObj.color_id) || 0,
        color_name: String(partObj.color_name || 'Unbekannt'),
        color_rgb: String(partObj.color_rgb || '94A3B8'),
        needed_qty: needed,
        found_qty: found,
        element_id:
          typeof partObj.element_id === 'string' ? partObj.element_id : null,
        is_spare: Boolean(partObj.is_spare),
      };
    });

    return {
      set_num: setObj.set_num,
      name: setObj.name,
      year: Number(setObj.year) || 2020,
      num_parts: Number(setObj.num_parts) || parts.reduce((acc, p) => acc + p.needed_qty, 0),
      set_img_url:
        typeof setObj.set_img_url === 'string' ? setObj.set_img_url : null,
      priority: Number(setObj.priority) || idx + 1,
      active: typeof setObj.active === 'boolean' ? setObj.active : true,
      addedAt: Number(setObj.addedAt) || Date.now(),
      parts,
    };
  });

  return {
    version: Number(data.version) || 1,
    exportedAt:
      typeof data.exportedAt === 'string'
        ? data.exportedAt
        : new Date().toISOString(),
    profile: { name: profileName.trim() },
    sets,
  };
}

export function formatGermanNumber(n: number): string {
  return new Intl.NumberFormat('de-DE').format(n);
}

export function formatGermanPercent(pct: number): string {
  return new Intl.NumberFormat('de-DE', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(pct);
}
