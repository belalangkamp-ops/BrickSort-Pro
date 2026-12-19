import Dexie, { type Table } from 'dexie';
import type {
  AppSettings,
  CachedSetTemplate,
  Profile,
  UserSet,
} from '../types/bricks';
import {
  SEED_CACHED_TEMPLATES,
  SEED_PROFILE,
  SEED_PROFILE_ID,
  SEED_USER_SETS,
} from './seedData';

const LS_PREFIX = 'bricksort_pro_v1_';
const LS_PROFILES = `${LS_PREFIX}profiles`;
const LS_SETS = `${LS_PREFIX}sets`;
const LS_TEMPLATES = `${LS_PREFIX}templates`;
const LS_SETTINGS = `${LS_PREFIX}settings`;
const LS_ACTIVE_PROFILE = `${LS_PREFIX}active_profile`;

export const DEFAULT_SETTINGS: AppSettings = {
  customRebrickableKey: '',
  useCorsProxyFallback: true,
  soundEnabled: true,
  speechEnabled: false,
  includeSpares: false,
  motionThreshold: 1.8,
  objectThreshold: 4.5,
  theme: 'dark',
};

class BrickSortDatabase extends Dexie {
  profiles!: Table<Profile, string>;
  userSets!: Table<UserSet, string>;
  cachedTemplates!: Table<CachedSetTemplate, string>;
  meta!: Table<{ key: string; value: unknown }, string>;

  constructor() {
    super('BrickSortProDB');
    this.version(1).stores({
      profiles: 'id, name, createdAt',
      userSets: 'id, profileId, set_num, priority',
      cachedTemplates: 'set_num, cachedAt',
      meta: 'key',
    });
  }
}

let dbInstance: BrickSortDatabase | null = null;
let idbAvailable: boolean | null = null;

async function getDb(): Promise<BrickSortDatabase | null> {
  if (idbAvailable === false) return null;
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    idbAvailable = false;
    return null;
  }
  try {
    if (!dbInstance) {
      dbInstance = new BrickSortDatabase();
      await dbInstance.open();
    }
    idbAvailable = true;
    return dbInstance;
  } catch {
    idbAvailable = false;
    return null;
  }
}

function readLs<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLs<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota errors gracefully
  }
}

export async function initializeStorage(): Promise<{
  profiles: Profile[];
  activeProfileId: string;
  sets: UserSet[];
  settings: AppSettings;
  cachedCount: number;
}> {
  const db = await getDb();
  const savedSettings = {
    ...DEFAULT_SETTINGS,
    ...readLs<Partial<AppSettings>>(LS_SETTINGS, {}),
  };

  // Keep bricksort_theme synced for zero-flash head script
  const savedTheme = localStorage.getItem('bricksort_theme');
  if (savedTheme === 'light' || savedTheme === 'dark') {
    savedSettings.theme = savedTheme;
  }

  if (db) {
    let profiles = await db.profiles.orderBy('createdAt').toArray();
    if (profiles.length === 0) {
      await db.profiles.put(SEED_PROFILE);
      await db.userSets.bulkPut(SEED_USER_SETS);
      await db.cachedTemplates.bulkPut(SEED_CACHED_TEMPLATES);
      await db.meta.put({ key: 'activeProfileId', value: SEED_PROFILE_ID });
      profiles = [SEED_PROFILE];
    }

    const activeMeta = await db.meta.get('activeProfileId');
    let activeProfileId =
      typeof activeMeta?.value === 'string' &&
      profiles.some((p) => p.id === activeMeta.value)
        ? activeMeta.value
        : profiles[0].id;

    const sets = await db.userSets
      .where('profileId')
      .equals(activeProfileId)
      .sortBy('priority');
    const cachedCount = await db.cachedTemplates.count();

    return {
      profiles,
      activeProfileId,
      sets,
      settings: savedSettings,
      cachedCount,
    };
  }

  // Fallback to localStorage if IndexedDB is blocked (e.g. private mode restrictions)
  let profiles = readLs<Profile[]>(LS_PROFILES, []);
  let allSets = readLs<UserSet[]>(LS_SETS, []);
  let templates = readLs<CachedSetTemplate[]>(LS_TEMPLATES, []);

  if (profiles.length === 0) {
    profiles = [SEED_PROFILE];
    allSets = SEED_USER_SETS;
    templates = SEED_CACHED_TEMPLATES;
    writeLs(LS_PROFILES, profiles);
    writeLs(LS_SETS, allSets);
    writeLs(LS_TEMPLATES, templates);
    writeLs(LS_ACTIVE_PROFILE, SEED_PROFILE_ID);
  }

  const savedActive = readLs<string>(LS_ACTIVE_PROFILE, profiles[0].id);
  const activeProfileId = profiles.some((p) => p.id === savedActive)
    ? savedActive
    : profiles[0].id;

  const sets = allSets
    .filter((s) => s.profileId === activeProfileId)
    .sort((a, b) => a.priority - b.priority);

  return {
    profiles,
    activeProfileId,
    sets,
    settings: savedSettings,
    cachedCount: templates.length,
  };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  writeLs(LS_SETTINGS, settings);
  try {
    localStorage.setItem('bricksort_theme', settings.theme);
  } catch {
    // ignore
  }
}

export async function setActiveProfileIdStorage(profileId: string): Promise<void> {
  const db = await getDb();
  if (db) {
    await db.meta.put({ key: 'activeProfileId', value: profileId });
  } else {
    writeLs(LS_ACTIVE_PROFILE, profileId);
  }
}

export async function getSetsForProfile(profileId: string): Promise<UserSet[]> {
  const db = await getDb();
  if (db) {
    return db.userSets.where('profileId').equals(profileId).sortBy('priority');
  }
  const allSets = readLs<UserSet[]>(LS_SETS, []);
  return allSets
    .filter((s) => s.profileId === profileId)
    .sort((a, b) => a.priority - b.priority);
}

export async function saveProfile(profile: Profile): Promise<void> {
  const db = await getDb();
  if (db) {
    await db.profiles.put(profile);
  } else {
    const profiles = readLs<Profile[]>(LS_PROFILES, []);
    const idx = profiles.findIndex((p) => p.id === profile.id);
    if (idx >= 0) profiles[idx] = profile;
    else profiles.push(profile);
    writeLs(LS_PROFILES, profiles);
  }
}

export async function deleteProfileStorage(profileId: string): Promise<void> {
  const db = await getDb();
  if (db) {
    await db.userSets.where('profileId').equals(profileId).delete();
    await db.profiles.delete(profileId);
  } else {
    const profiles = readLs<Profile[]>(LS_PROFILES, []).filter(
      (p) => p.id !== profileId
    );
    const sets = readLs<UserSet[]>(LS_SETS, []).filter(
      (s) => s.profileId !== profileId
    );
    writeLs(LS_PROFILES, profiles);
    writeLs(LS_SETS, sets);
  }
}

export async function saveUserSet(userSet: UserSet): Promise<void> {
  const db = await getDb();
  if (db) {
    await db.userSets.put(userSet);
  } else {
    const sets = readLs<UserSet[]>(LS_SETS, []);
    const idx = sets.findIndex((s) => s.id === userSet.id);
    if (idx >= 0) sets[idx] = userSet;
    else sets.push(userSet);
    writeLs(LS_SETS, sets);
  }
}

export async function saveUserSetsBulk(userSets: UserSet[]): Promise<void> {
  const db = await getDb();
  if (db) {
    await db.userSets.bulkPut(userSets);
  } else {
    const existing = readLs<UserSet[]>(LS_SETS, []);
    const map = new Map(existing.map((s) => [s.id, s]));
    for (const s of userSets) {
      map.set(s.id, s);
    }
    writeLs(LS_SETS, Array.from(map.values()));
  }
}

export async function deleteUserSetStorage(setId: string): Promise<void> {
  const db = await getDb();
  if (db) {
    await db.userSets.delete(setId);
  } else {
    const sets = readLs<UserSet[]>(LS_SETS, []).filter((s) => s.id !== setId);
    writeLs(LS_SETS, sets);
  }
}

export async function getAllSetsStorage(): Promise<UserSet[]> {
  const db = await getDb();
  if (db) {
    return db.userSets.toArray();
  }
  return readLs<UserSet[]>(LS_SETS, []);
}

export async function replaceLocalDataFromCloud(params: {
  profiles: Profile[];
  activeProfileId: string;
  sets: UserSet[];
}): Promise<void> {
  const db = await getDb();
  if (db) {
    await db.transaction('rw', db.profiles, db.userSets, db.meta, async () => {
      await db.profiles.clear();
      await db.userSets.clear();
      await db.profiles.bulkPut(params.profiles);
      if (params.sets.length > 0) {
        await db.userSets.bulkPut(params.sets);
      }
      await db.meta.put({ key: 'activeProfileId', value: params.activeProfileId });
    });
  } else {
    writeLs(LS_PROFILES, params.profiles);
    writeLs(LS_SETS, params.sets);
    writeLs(LS_ACTIVE_PROFILE, params.activeProfileId);
  }
}

export async function getCachedSetTemplate(
  setNum: string
): Promise<CachedSetTemplate | undefined> {
  const db = await getDb();
  if (db) {
    return db.cachedTemplates.get(setNum);
  }
  const templates = readLs<CachedSetTemplate[]>(LS_TEMPLATES, []);
  return templates.find((t) => t.set_num === setNum);
}

export async function saveCachedSetTemplate(
  template: CachedSetTemplate
): Promise<void> {
  const db = await getDb();
  if (db) {
    await db.cachedTemplates.put(template);
  } else {
    const templates = readLs<CachedSetTemplate[]>(LS_TEMPLATES, []);
    const idx = templates.findIndex((t) => t.set_num === template.set_num);
    if (idx >= 0) templates[idx] = template;
    else templates.push(template);
    writeLs(LS_TEMPLATES, templates);
  }
}

export async function getCachedTemplateCount(): Promise<number> {
  const db = await getDb();
  if (db) {
    return db.cachedTemplates.count();
  }
  return readLs<CachedSetTemplate[]>(LS_TEMPLATES, []).length;
}

export async function clearCachedTemplates(): Promise<void> {
  const db = await getDb();
  if (db) {
    await db.cachedTemplates.clear();
  } else {
    writeLs(LS_TEMPLATES, []);
  }
}
