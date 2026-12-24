export interface SetPartProgress {
  key: string; // `${part_num}__${color_id}__${is_spare ? '1' : '0'}`
  part_num: string; // Design-ID e.g. "3001"
  name: string;
  part_img_url: string | null;
  color_id: number;
  color_name: string;
  color_rgb: string; // hex without '#' e.g. "C91A09"
  needed_qty: number;
  found_qty: number;
  element_id: string | null;
  is_spare: boolean;
}

export interface BuildingInstructionBooklet {
  id: string;
  description: string;
  imageUrl: string | null;
  pdfUrl: string;
  sequenceElement: number;
  sequenceTotal: number;
  fileSize?: number;
  isExtra?: boolean;
}

export interface UserSet {
  id: string; // unique per profile set instance
  profileId: string;
  set_num: string; // e.g. "7744-1"
  name: string;
  year: number;
  num_parts: number;
  set_img_url: string | null;
  manual_cover_url?: string | null;
  building_instructions?: BuildingInstructionBooklet[];
  priority: number; // 1 = highest priority (Haufen #1)
  active: boolean; // whether included in active sorting
  addedAt: number;
  parts: SetPartProgress[];
}

export interface Profile {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface CachedSetTemplate {
  set_num: string;
  name: string;
  year: number;
  num_parts: number;
  set_img_url: string | null;
  manual_cover_url?: string | null;
  building_instructions?: BuildingInstructionBooklet[];
  cachedAt: number;
  parts: Omit<SetPartProgress, 'found_qty'>[];
}

export interface BrickognizeItem {
  id: string; // Design-ID e.g. "3001"
  name: string;
  img_url: string | null;
  score: number;
  category?: string;
}

export interface MatchCandidate {
  setId: string;
  set_num: string;
  set_name: string;
  set_priority: number;
  part: SetPartProgress;
  remaining_qty: number;
  brickognize_score: number;
  brickognize_name: string;
  brickognize_img_url: string | null;
}

export interface ScanMatchResult {
  topItems: BrickognizeItem[];
  activeDesignId: string;
  candidates: MatchCandidate[];
  selectedCandidateIndex: number;
  isSurplus: boolean;
  capturedDataUrl: string;
  detectedColorHex?: string | null;
  timestamp: number;
}

export interface BookingScanContext {
  topItems: BrickognizeItem[];
  activeDesignId: string;
  capturedDataUrl: string;
  detectedColorHex?: string | null;
}

export interface UndoAction {
  id: string;
  setId: string;
  set_num: string;
  set_name: string;
  set_priority: number;
  partKey: string;
  part_num: string;
  part_name: string;
  color_name: string;
  color_rgb: string;
  element_id?: string | null;
  part_img_url?: string | null;
  scanContext?: BookingScanContext;
  timestamp: number;
}

export interface AppSettings {
  customRebrickableKey: string;
  useCorsProxyFallback: boolean;
  soundEnabled: boolean;
  speechEnabled: boolean;
  includeSpares: boolean;
  motionThreshold: number; // % pixel diff threshold below which table is "still" (default 1.8)
  objectThreshold: number; // % pixel diff threshold vs empty table indicating a brick is present (default 4.5)
  theme: 'dark' | 'light';
}

export interface ProfileBackupJson {
  version: number;
  exportedAt: string;
  profile: {
    name: string;
  };
  sets: Array<{
    set_num: string;
    name: string;
    year: number;
    num_parts: number;
    set_img_url: string | null;
    priority: number;
    active: boolean;
    addedAt: number;
    parts: SetPartProgress[];
  }>;
}

export type ScannerStatus = 'idle' | 'ready' | 'motion' | 'analyzing' | 'confirm' | 'error';
export type AppTab = 'scanner' | 'sets' | 'profiles' | 'settings';
