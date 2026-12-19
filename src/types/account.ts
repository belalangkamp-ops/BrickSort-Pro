import type { AppSettings, Profile, UserSet } from './bricks';

export const APP_NAME = 'BrickSort Pro';

export interface AccountProfile {
  id: string;
  username: string;
  username_lower: string;
  created_at: string;
}

export type SyncableSettings = Omit<AppSettings, 'customRebrickableKey'>;

export interface BrickSortAppData {
  version: 1;
  appName: typeof APP_NAME;
  syncedAt: string;
  activeProfileId: string;
  profiles: Profile[];
  sets: UserSet[];
  settings: SyncableSettings;
}

export interface AppDataRecord {
  id: string;
  user_id: string;
  app_name: string;
  data: BrickSortAppData;
  updated_at: string;
}

export type SyncStatus =
  | 'offline'
  | 'idle'
  | 'loading'
  | 'syncing'
  | 'synced'
  | 'error';

export type AuthModalTab = 'login' | 'register';

export interface AccountState {
  isConfigured: boolean;
  isInitializing: boolean;
  userId: string | null;
  email: string | null;
  profile: AccountProfile | null;
  needsUsernameSetup: boolean;
  syncStatus: SyncStatus;
  lastSyncedAt: string | null;
  syncError: string | null;
  cloudSetCount: number | null;
  cloudPartsFound: number | null;
}

export interface UsernameCheckResult {
  status: 'available' | 'taken' | 'unconfigured' | 'invalid' | 'error';
  message?: string;
}

export interface SupabaseRuntimeConfig {
  url: string;
  anonKey: string;
  source: 'env' | 'storage' | 'none';
}
