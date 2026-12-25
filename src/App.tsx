import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clearCachedTemplates,
  DEFAULT_SETTINGS,
  deleteProfileStorage,
  deleteUserSetStorage,
  getAllSetsStorage,
  getCachedTemplateCount,
  getSetsForProfile,
  initializeStorage,
  replaceLocalDataFromCloud,
  saveProfile,
  saveSettings,
  saveUserSet,
  saveUserSetsBulk,
  setActiveProfileIdStorage,
} from './db/storage';
import {
  checkUsernameAvailable,
  fetchAccountProfile,
  getCurrentSession,
  loadCloudAppData,
  logoutAccount,
  saveCloudAppData,
} from './services/accountService';
import { fetchLegoBuildingInstructions } from './services/legoInstructionsApi';
import { fetchRebrickableSetTemplate } from './services/rebrickableApi';
import { getSupabaseClient, isSupabaseConfigured } from './services/supabaseClient';
import type {
  AccountProfile,
  AccountState,
  AuthModalTab,
} from './types/account';
import type {
  AppSettings,
  AppTab,
  BookingScanContext,
  MatchCandidate,
  Profile,
  ProfileBackupJson,
  UndoAction,
  UserSet,
} from './types/bricks';
import {
  RESERVED_USERNAME_ERROR,
  serializeBrickSortAppData,
  summarizeAppData,
} from './utils/accountLogic';
import { playAcceptChime, playUndoTone } from './utils/audioSpeech';
import {
  clearStoredRebrickableApiKey,
  getStoredRebrickableApiKey,
  saveStoredRebrickableApiKey,
} from './utils/keyCrypto';
import {
  applySetPartAdjustments,
  calculateGlobalStats,
  reorderSetPriorities,
} from './utils/sortingLogic';
import { AuthModal } from './components/AuthModal';
import { GlobalProgressHeader } from './components/GlobalProgressHeader';
import { ProfilesView } from './components/ProfilesView';
import { ScannerView } from './components/ScannerView';
import { SetDetailView } from './components/SetDetailView';
import { SetsView } from './components/SetsView';
import { SettingsView } from './components/SettingsView';
import { TopNav } from './components/TopNav';
import { UnlockAccessModal } from './components/UnlockAccessModal';

const INITIAL_ACCOUNT_STATE: AccountState = {
  isConfigured: false,
  isInitializing: true,
  userId: null,
  email: null,
  profile: null,
  needsUsernameSetup: false,
  syncStatus: 'offline',
  lastSyncedAt: null,
  syncError: null,
  cloudSetCount: null,
  cloudPartsFound: null,
};

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function App() {
  const [isReady, setIsReady] = useState(false);
  const [activeTab, setActiveTab] = useState<AppTab>('scanner');
  const [selectedSetId, setSelectedSetId] = useState<string | null>(null);

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string>('');
  const [sets, setSets] = useState<UserSet[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [cachedTemplateCount, setCachedTemplateCount] = useState(0);

  const [undoStack, setUndoStack] = useState<UndoAction[]>([]);
  const [flashedSetId, setFlashedSetId] = useState<string | null>(null);

  const [isAddingSet, setIsAddingSet] = useState(false);
  const [addSetError, setAddSetError] = useState<string | null>(null);
  const [addSetSuccess, setAddSetSuccess] = useState<string | null>(null);
  const [unlockedApiKey, setUnlockedApiKey] = useState<string>('');

  const [account, setAccount] = useState<AccountState>(INITIAL_ACCOUNT_STATE);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<AuthModalTab>('login');
  const [supabaseConfigEpoch, setSupabaseConfigEpoch] = useState(0);
  const [syncDirtyCounter, setSyncDirtyCounter] = useState(0);
  const [isScannerFullscreen, setIsScannerFullscreen] = useState(false);

  const skipNextAutoSyncRef = useRef(false);
  const markSyncDirty = useCallback(() => {
    setSyncDirtyCounter((c) => c + 1);
  }, []);

  // Sync app fullscreen state whenever the user exits browser fullscreen (e.g., via Esc or F11)
  useEffect(() => {
    const handleFullscreenChange = () => {
      const hasNativeFs = Boolean(
        document.fullscreenElement ||
          (document as Document & { webkitFullscreenElement?: Element | null })
            .webkitFullscreenElement
      );
      if (!hasNativeFs) {
        setIsScannerFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener(
        'webkitfullscreenchange',
        handleFullscreenChange
      );
    };
  }, []);

  const handleToggleScannerFullscreen = useCallback(async () => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const root = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    const hasNativeFs = Boolean(
      doc.fullscreenElement || doc.webkitFullscreenElement
    );

    if (isScannerFullscreen) {
      setIsScannerFullscreen(false);
      try {
        if (hasNativeFs) {
          if (typeof doc.exitFullscreen === 'function') {
            await doc.exitFullscreen();
          } else if (typeof doc.webkitExitFullscreen === 'function') {
            await doc.webkitExitFullscreen();
          }
        }
      } catch {
        // State already exited gracefully
      }
      return;
    }

    setIsScannerFullscreen(true);
    try {
      if (!hasNativeFs) {
        if (typeof root.requestFullscreen === 'function') {
          await root.requestFullscreen();
        } else if (typeof root.webkitRequestFullscreen === 'function') {
          await root.webkitRequestFullscreen();
        }
      }
    } catch {
      // Keep header-hidden fullscreen layout even if the browser/iframe blocks native Fullscreen API
    }
  }, [isScannerFullscreen]);

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  // Boot storage
  useEffect(() => {
    let mounted = true;
    initializeStorage().then((data) => {
      if (!mounted) return;
      setProfiles(data.profiles);
      setActiveProfileId(data.activeProfileId);
      setSets(data.sets);
      setSettings(data.settings);
      setCachedTemplateCount(data.cachedCount);
      const savedKey =
        getStoredRebrickableApiKey() ||
        data.settings.customRebrickableKey.trim();
      setUnlockedApiKey(savedKey);
      setIsReady(true);

      // Enrich any existing saved sets missing official LEGO manual covers or PDFs
      const missingManuals = data.sets.filter(
        (s) => !s.manual_cover_url || !s.building_instructions
      );
      if (missingManuals.length > 0) {
        Promise.all(
          missingManuals.map(async (s) => {
            const info = await fetchLegoBuildingInstructions(
              s.set_num,
              data.settings.useCorsProxyFallback
            ).catch(() => null);
            if (!info) return null;
            if (!info.coverImageUrl && info.booklets.length === 0) return null;
            return {
              ...s,
              manual_cover_url: info.coverImageUrl || s.manual_cover_url || null,
              building_instructions:
                info.booklets.length > 0
                  ? info.booklets
                  : s.building_instructions || [],
            } as UserSet;
          })
        ).then(async (enrichedList) => {
          if (!mounted) return;
          const updates = enrichedList.filter((x): x is UserSet => x !== null);
          if (updates.length === 0) return;
          await saveUserSetsBulk(updates);
          setSets((prev) =>
            prev.map((s) => updates.find((u) => u.id === s.id) || s)
          );
        });
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) || profiles[0],
    [activeProfileId, profiles]
  );

  const globalStats = useMemo(
    () => calculateGlobalStats(sets, settings.includeSpares),
    [sets, settings.includeSpares]
  );

  const selectedSet = useMemo(
    () => sets.find((s) => s.id === selectedSetId) || null,
    [selectedSetId, sets]
  );

  const handleUpdateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      if (patch.customRebrickableKey !== undefined) {
        const trimmed = patch.customRebrickableKey.trim();
        if (trimmed) {
          saveStoredRebrickableApiKey(trimmed);
          setUnlockedApiKey(trimmed);
        } else {
          setUnlockedApiKey(getStoredRebrickableApiKey());
        }
      }
      return next;
    });
    const keys = Object.keys(patch);
    if (keys.some((k) => k !== 'customRebrickableKey')) {
      markSyncDirty();
    }
  }, [markSyncDirty]);

  const hydrateAndSyncForUser = useCallback(
    async (params: {
      userId: string;
      email: string | null;
      profile: AccountProfile | null;
      isNewRegistration: boolean;
    }) => {
      setAccount((prev) => ({
        ...prev,
        isConfigured: true,
        isInitializing: false,
        userId: params.userId,
        email: params.email ?? prev.email,
        profile: params.profile,
        needsUsernameSetup: !params.profile,
        syncStatus: params.profile ? 'loading' : 'idle',
        syncError: null,
      }));

      if (!params.profile) {
        return;
      }

      try {
        const cloud = await loadCloudAppData(params.userId);
        if (cloud.error) {
          setAccount((prev) => ({
            ...prev,
            syncStatus: 'error',
            syncError: cloud.error || null,
          }));
          return;
        }

        if (cloud.validatedData && !params.isNewRegistration) {
          // Hydrate local browser storage + React state from central app_data
          const data = cloud.validatedData;
          skipNextAutoSyncRef.current = true;
          await replaceLocalDataFromCloud({
            profiles: data.profiles,
            activeProfileId: data.activeProfileId,
            sets: data.sets,
          });
          setProfiles(data.profiles);
          setActiveProfileId(data.activeProfileId);
          const activeSets = data.sets
            .filter((s) => s.profileId === data.activeProfileId)
            .sort((a, b) => a.priority - b.priority);
          setSets(activeSets);
          setSelectedSetId(null);
          setUndoStack([]);
          setSettings((prev) => {
            const merged: AppSettings = {
              ...prev,
              ...data.settings,
              customRebrickableKey: prev.customRebrickableKey,
            };
            void saveSettings(merged);
            return merged;
          });

          const summary = summarizeAppData(data);
          setAccount((prev) => ({
            ...prev,
            syncStatus: 'synced',
            lastSyncedAt: cloud.record?.updated_at || data.syncedAt,
            cloudSetCount: summary.setCount,
            cloudPartsFound: summary.partsFound,
            syncError: null,
          }));
        } else {
          // First login or fresh registration: push current local BrickSort Pro data into app_data
          const allSets = await getAllSetsStorage();
          const payload = serializeBrickSortAppData({
            profiles,
            activeProfileId: activeProfileId || profiles[0]?.id || '',
            allSets,
            settings,
          });
          const saved = await saveCloudAppData(params.userId, payload);
          const summary = summarizeAppData(payload);
          setAccount((prev) => ({
            ...prev,
            syncStatus: saved.error ? 'error' : 'synced',
            lastSyncedAt: saved.updatedAt || payload.syncedAt,
            cloudSetCount: saved.error ? prev.cloudSetCount : summary.setCount,
            cloudPartsFound: saved.error ? prev.cloudPartsFound : summary.partsFound,
            syncError: saved.error || null,
          }));
        }
      } catch (err) {
        console.error('[BrickSort Pro] hydrateAndSyncForUser error:', err);
        setAccount((prev) => ({
          ...prev,
          syncStatus: 'error',
          syncError:
            err instanceof Error
              ? err.message
              : 'Synchronisierung fehlgeschlagen.',
        }));
      }
    },
    [activeProfileId, profiles, settings]
  );

  // Initialize Supabase auth session & listen to changes
  useEffect(() => {
    if (!isReady) return;
    let active = true;

    const configured = isSupabaseConfigured();
    if (!configured) {
      setAccount({
        ...INITIAL_ACCOUNT_STATE,
        isConfigured: false,
        isInitializing: false,
      });
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) return;

    setAccount((prev) => ({
      ...prev,
      isConfigured: true,
      isInitializing: true,
    }));

    getCurrentSession()
      .then(async (session) => {
        if (!active) return;
        if (!session?.user) {
          setAccount({
            ...INITIAL_ACCOUNT_STATE,
            isConfigured: true,
            isInitializing: false,
          });
          return;
        }

        const profile = await fetchAccountProfile(session.user.id);
        if (!active) return;
        await hydrateAndSyncForUser({
          userId: session.user.id,
          email: session.user.email ?? null,
          profile,
          isNewRegistration: false,
        });
      })
      .catch((err) => {
        console.error('[BrickSort Pro] getCurrentSession init error:', err);
        if (!active) return;
        setAccount((prev) => ({
          ...prev,
          isConfigured: true,
          isInitializing: false,
          syncStatus: 'error',
          syncError:
            err instanceof Error
              ? err.message
              : 'Konto-Initialisierung fehlgeschlagen.',
        }));
      });

    const { data: listener } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (!active) return;
        if (event === 'SIGNED_OUT' || !session?.user) {
          setAccount({
            ...INITIAL_ACCOUNT_STATE,
            isConfigured: true,
            isInitializing: false,
          });
        }
      }
    );

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [isReady, supabaseConfigEpoch]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSyncNow = useCallback(async () => {
    if (!account.userId || !account.profile) return;
    setAccount((prev) => ({ ...prev, syncStatus: 'syncing', syncError: null }));
    try {
      const allSets = await getAllSetsStorage();
      const payload = serializeBrickSortAppData({
        profiles,
        activeProfileId: activeProfileId || profiles[0]?.id || '',
        allSets,
        settings,
      });
      const res = await saveCloudAppData(account.userId, payload);
      const summary = summarizeAppData(payload);
      setAccount((prev) => ({
        ...prev,
        syncStatus: res.error ? 'error' : 'synced',
        lastSyncedAt: res.updatedAt || prev.lastSyncedAt,
        cloudSetCount: res.error ? prev.cloudSetCount : summary.setCount,
        cloudPartsFound: res.error ? prev.cloudPartsFound : summary.partsFound,
        syncError: res.error || null,
      }));
    } catch (err) {
      console.error('[BrickSort Pro] handleSyncNow error:', err);
      setAccount((prev) => ({
        ...prev,
        syncStatus: 'error',
        syncError:
          err instanceof Error
            ? err.message
            : 'Synchronisierung fehlgeschlagen.',
      }));
    }
  }, [account.profile, account.userId, activeProfileId, profiles, settings]);

  // Debounced auto-sync when logged in and app data changes
  useEffect(() => {
    if (syncDirtyCounter === 0) return;
    if (!account.userId || !account.profile) return;
    if (skipNextAutoSyncRef.current) {
      skipNextAutoSyncRef.current = false;
      return;
    }

    const timer = window.setTimeout(() => {
      void handleSyncNow();
    }, 1200);

    return () => window.clearTimeout(timer);
  }, [account.profile, account.userId, handleSyncNow, syncDirtyCounter]);

  const handleCheckOfflineUsername = useCallback(
    async (name: string): Promise<{ allowed: boolean; message?: string }> => {
      const check = await checkUsernameAvailable(name);
      if (check.status === 'taken') {
        return { allowed: false, message: RESERVED_USERNAME_ERROR };
      }
      if (check.status === 'invalid') {
        return { allowed: false, message: check.message };
      }
      // If Supabase is unconfigured or offline, let user work locally without blocking
      return { allowed: true };
    },
    []
  );

  const handleOpenAuthModal = useCallback((tab: AuthModalTab) => {
    setAuthModalTab(tab);
    setAuthModalOpen(true);
  }, []);

  const handleLogout = useCallback(async () => {
    await logoutAccount();
    setAccount({
      ...INITIAL_ACCOUNT_STATE,
      isConfigured: isSupabaseConfigured(),
      isInitializing: false,
    });
  }, []);

  const handleUnlockWithKey = useCallback(
    (apiKey: string, isCustomKey: boolean) => {
      saveStoredRebrickableApiKey(apiKey);
      setUnlockedApiKey(apiKey);
      if (isCustomKey) {
        handleUpdateSettings({ customRebrickableKey: apiKey });
      }
    },
    [handleUpdateSettings]
  );

  const handleLockAccess = useCallback(() => {
    clearStoredRebrickableApiKey();
    setUnlockedApiKey('');
    handleUpdateSettings({ customRebrickableKey: '' });
  }, [handleUpdateSettings]);

  const handleToggleTheme = useCallback(() => {
    handleUpdateSettings({
      theme: settings.theme === 'dark' ? 'light' : 'dark',
    });
  }, [handleUpdateSettings, settings.theme]);

  const handleSwitchProfile = useCallback(async (profileId: string) => {
    setActiveProfileId(profileId);
    setSelectedSetId(null);
    setUndoStack([]);
    await setActiveProfileIdStorage(profileId);
    const loadedSets = await getSetsForProfile(profileId);
    setSets(loadedSets);
    markSyncDirty();
  }, [markSyncDirty]);

  const handleCreateProfile = useCallback(async (name: string) => {
    const now = Date.now();
    const newProfile: Profile = {
      id: createId('prof'),
      name,
      createdAt: now,
      updatedAt: now,
    };
    await saveProfile(newProfile);
    setProfiles((prev) => [...prev, newProfile]);
    await handleSwitchProfile(newProfile.id);
    markSyncDirty();
  }, [handleSwitchProfile, markSyncDirty]);

  const handleRenameProfile = useCallback(
    async (profileId: string, newName: string) => {
      const target = profiles.find((p) => p.id === profileId);
      if (!target) return;
      const updated = { ...target, name: newName, updatedAt: Date.now() };
      await saveProfile(updated);
      setProfiles((prev) =>
        prev.map((p) => (p.id === profileId ? updated : p))
      );
      markSyncDirty();
    },
    [markSyncDirty, profiles]
  );

  const handleDeleteProfile = useCallback(
    async (profileId: string) => {
      if (profiles.length <= 1) return;
      await deleteProfileStorage(profileId);
      const remaining = profiles.filter((p) => p.id !== profileId);
      setProfiles(remaining);
      if (activeProfileId === profileId && remaining[0]) {
        await handleSwitchProfile(remaining[0].id);
      }
      markSyncDirty();
    },
    [activeProfileId, handleSwitchProfile, markSyncDirty, profiles]
  );

  const handleExportProfile = useCallback(
    async (profileId: string): Promise<ProfileBackupJson> => {
      const prof = profiles.find((p) => p.id === profileId);
      if (!prof) throw new Error('Profil nicht gefunden.');
      const profileSets = await getSetsForProfile(profileId);
      return {
        version: 1,
        exportedAt: new Date().toISOString(),
        profile: { name: prof.name },
        sets: profileSets.map((s) => ({
          set_num: s.set_num,
          name: s.name,
          year: s.year,
          num_parts: s.num_parts,
          set_img_url: s.set_img_url,
          priority: s.priority,
          active: s.active,
          addedAt: s.addedAt,
          parts: s.parts,
        })),
      };
    },
    [profiles]
  );

  const handleImportProfile = useCallback(
    async (backup: ProfileBackupJson) => {
      const now = Date.now();
      const newProfile: Profile = {
        id: createId('prof'),
        name: backup.profile.name,
        createdAt: now,
        updatedAt: now,
      };
      await saveProfile(newProfile);

      const importedSets: UserSet[] = backup.sets.map((s, idx) => ({
        id: createId('set'),
        profileId: newProfile.id,
        set_num: s.set_num,
        name: s.name,
        year: s.year,
        num_parts: s.num_parts,
        set_img_url: s.set_img_url,
        priority: s.priority || idx + 1,
        active: s.active,
        addedAt: s.addedAt || now,
        parts: s.parts,
      }));

      if (importedSets.length > 0) {
        await saveUserSetsBulk(importedSets);
      }

      setProfiles((prev) => [...prev, newProfile]);
      setActiveProfileId(newProfile.id);
      await setActiveProfileIdStorage(newProfile.id);
      setSets(importedSets.sort((a, b) => a.priority - b.priority));
      setSelectedSetId(null);
      setUndoStack([]);
      markSyncDirty();
    },
    [markSyncDirty]
  );

  const handleAddSet = useCallback(
    async (rawSetNumber: string) => {
      if (!activeProfileId) return;
      setIsAddingSet(true);
      setAddSetError(null);
      setAddSetSuccess(null);

      try {
        const { template, fromCache } = await fetchRebrickableSetTemplate({
          rawSetNumber,
          customApiKey: settings.customRebrickableKey,
          useCorsProxyFallback: settings.useCorsProxyFallback,
        });

        const nextPriority =
          sets.length > 0
            ? Math.max(...sets.map((s) => s.priority)) + 1
            : 1;

        const newUserSet: UserSet = {
          id: createId('set'),
          profileId: activeProfileId,
          set_num: template.set_num,
          name: template.name,
          year: template.year,
          num_parts: template.num_parts,
          set_img_url: template.set_img_url,
          manual_cover_url: template.manual_cover_url || null,
          building_instructions: template.building_instructions || [],
          priority: nextPriority,
          active: true,
          addedAt: Date.now(),
          parts: template.parts.map((p) => ({ ...p, found_qty: 0 })),
        };

        await saveUserSet(newUserSet);
        setSets((prev) => [...prev, newUserSet]);
        setCachedTemplateCount(await getCachedTemplateCount());
        markSyncDirty();
        setAddSetSuccess(
          `Set „${template.name}“ (${template.set_num}) mit ${template.parts.length} Teilepositionen hinzugefügt${fromCache ? ' (aus Offline-Cache)' : ''}.`
        );
      } catch (err) {
        setAddSetError(
          err instanceof Error
            ? err.message
            : 'Set konnte nicht geladen werden.'
        );
      } finally {
        setIsAddingSet(false);
      }
    },
    [
      activeProfileId,
      markSyncDirty,
      sets,
      settings.customRebrickableKey,
      settings.useCorsProxyFallback,
    ]
  );

  const handleMoveSetPriority = useCallback(
    async (setId: string, direction: 'up' | 'down' | number) => {
      const reordered = reorderSetPriorities(sets, setId, direction);
      setSets(reordered);
      await saveUserSetsBulk(reordered);
      markSyncDirty();
    },
    [markSyncDirty, sets]
  );

  const handleToggleSetActive = useCallback(
    async (setId: string) => {
      const target = sets.find((s) => s.id === setId);
      if (!target) return;
      const updated = { ...target, active: !target.active };
      setSets((prev) => prev.map((s) => (s.id === setId ? updated : s)));
      await saveUserSet(updated);
      markSyncDirty();
    },
    [markSyncDirty, sets]
  );

  const handleDeleteSet = useCallback(
    async (setId: string) => {
      await deleteUserSetStorage(setId);
      const remaining = sets
        .filter((s) => s.id !== setId)
        .sort((a, b) => a.priority - b.priority)
        .map((s, idx) => ({ ...s, priority: idx + 1 }));
      setSets(remaining);
      if (remaining.length > 0) {
        await saveUserSetsBulk(remaining);
      }
      if (selectedSetId === setId) {
        setSelectedSetId(null);
      }
      markSyncDirty();
    },
    [markSyncDirty, selectedSetId, sets]
  );

  const handleAdjustPartQty = useCallback(
    async (setId: string, partKey: string, delta: number) => {
      const targetSet = sets.find((s) => s.id === setId);
      if (!targetSet) return;

      const updatedSet: UserSet = {
        ...targetSet,
        parts: targetSet.parts.map((p) => {
          if (p.key !== partKey) return p;
          const nextQty = Math.max(0, Math.min(p.needed_qty, p.found_qty + delta));
          return { ...p, found_qty: nextQty };
        }),
      };

      setSets((prev) => prev.map((s) => (s.id === setId ? updatedSet : s)));
      await saveUserSet(updatedSet);
      markSyncDirty();
    },
    [markSyncDirty, sets]
  );

  const handleAcceptMatch = useCallback(
    async (candidate: MatchCandidate, scanContext?: BookingScanContext) => {
      await handleAdjustPartQty(candidate.setId, candidate.part.key, 1);

      if (settings.soundEnabled) {
        playAcceptChime();
      }

      setFlashedSetId(candidate.setId);
      window.setTimeout(() => {
        setFlashedSetId((cur) => (cur === candidate.setId ? null : cur));
      }, 750);

      const undoEntry: UndoAction = {
        id: createId('undo'),
        setId: candidate.setId,
        set_num: candidate.set_num,
        set_name: candidate.set_name,
        set_priority: candidate.set_priority,
        partKey: candidate.part.key,
        part_num: candidate.part.part_num,
        part_name: candidate.part.name,
        color_name: candidate.part.color_name,
        color_rgb: candidate.part.color_rgb,
        element_id: candidate.part.element_id,
        part_img_url:
          candidate.part.part_img_url || candidate.brickognize_img_url,
        scanContext,
        timestamp: Date.now(),
      };
      setUndoStack((prev) => [undoEntry, ...prev].slice(0, 25));
    },
    [handleAdjustPartQty, settings.soundEnabled]
  );

  const handleUndoBooking = useCallback(
    async (undoId: string) => {
      const target = undoStack.find((u) => u.id === undoId);
      if (!target) return;
      await handleAdjustPartQty(target.setId, target.partKey, -1);
      setUndoStack((prev) => prev.filter((u) => u.id !== undoId));
      if (settings.soundEnabled) {
        playUndoTone();
      }
    },
    [handleAdjustPartQty, settings.soundEnabled, undoStack]
  );

  const handleUndoLast = useCallback(async () => {
    const latest = undoStack[0];
    if (!latest) return;
    await handleUndoBooking(latest.id);
  }, [handleUndoBooking, undoStack]);

  const handleReassignBooking = useCallback(
    async (
      undoId: string,
      newCandidate: MatchCandidate,
      updatedScanContext?: BookingScanContext
    ) => {
      const oldEntry = undoStack.find((u) => u.id === undoId);
      if (!oldEntry) return;

      const { updatedSets, touchedSets } = applySetPartAdjustments(sets, [
        { setId: oldEntry.setId, partKey: oldEntry.partKey, delta: -1 },
        {
          setId: newCandidate.setId,
          partKey: newCandidate.part.key,
          delta: 1,
        },
      ]);

      setSets(updatedSets);
      if (touchedSets.length > 0) {
        await saveUserSetsBulk(touchedSets);
        markSyncDirty();
      }

      if (settings.soundEnabled) {
        playAcceptChime();
      }

      setFlashedSetId(newCandidate.setId);
      window.setTimeout(() => {
        setFlashedSetId((cur) => (cur === newCandidate.setId ? null : cur));
      }, 750);

      setUndoStack((prev) =>
        prev.map((entry) =>
          entry.id === undoId
            ? {
                ...entry,
                setId: newCandidate.setId,
                set_num: newCandidate.set_num,
                set_name: newCandidate.set_name,
                set_priority: newCandidate.set_priority,
                partKey: newCandidate.part.key,
                part_num: newCandidate.part.part_num,
                part_name: newCandidate.part.name,
                color_name: newCandidate.part.color_name,
                color_rgb: newCandidate.part.color_rgb,
                element_id: newCandidate.part.element_id,
                part_img_url:
                  newCandidate.part.part_img_url ||
                  newCandidate.brickognize_img_url ||
                  entry.part_img_url,
                scanContext: updatedScanContext ?? entry.scanContext,
              }
            : entry
        )
      );
    },
    [markSyncDirty, sets, settings.soundEnabled, undoStack]
  );

  const handleClearTemplateCache = useCallback(async () => {
    await clearCachedTemplates();
    setCachedTemplateCount(0);
  }, []);

  const handleOpenSetDetail = useCallback((setId: string) => {
    setSelectedSetId(setId);
    setActiveTab('sets');
  }, []);

  const handleSelectTab = useCallback((tab: AppTab) => {
    setActiveTab(tab);
    if (tab !== 'sets') {
      setSelectedSetId(null);
    }
    if (tab !== 'scanner' && isScannerFullscreen) {
      setIsScannerFullscreen(false);
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void> | void;
      };
      if (doc.fullscreenElement && typeof doc.exitFullscreen === 'function') {
        doc.exitFullscreen().catch(() => {});
      } else if (
        doc.webkitFullscreenElement &&
        typeof doc.webkitExitFullscreen === 'function'
      ) {
        try {
          doc.webkitExitFullscreen();
        } catch {
          // ignore
        }
      }
    }
  }, [isScannerFullscreen]);

  if (!isReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#090B10] text-slate-600 dark:text-slate-300 font-display text-sm">
        Lade BrickSort Pro Cockpit...
      </div>
    );
  }

  const hideTopNav = isScannerFullscreen && activeTab === 'scanner';

  return (
    <div
      className={`flex flex-col bg-slate-50 dark:bg-[#090B10] text-slate-900 dark:text-slate-100 ${
        hideTopNav
          ? 'min-h-screen lg:h-dvh lg:overflow-hidden pb-3 lg:pb-0'
          : 'min-h-screen pb-16 md:pb-8'
      }`}
    >
      {!hideTopNav ? (
        <TopNav
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          profiles={profiles}
          activeProfileId={activeProfileId}
          onSwitchProfile={handleSwitchProfile}
          theme={settings.theme}
          onToggleTheme={handleToggleTheme}
          account={account}
          onOpenAuthModal={handleOpenAuthModal}
        />
      ) : null}

      <GlobalProgressHeader
        profileName={activeProfile?.name || 'Standard'}
        stats={globalStats}
        isFullscreen={hideTopNav}
      />

      <main
        className={`flex-1 w-full mx-auto ${
          hideTopNav
            ? 'max-w-none min-h-0 flex flex-col px-3 sm:px-4 py-2.5 sm:py-3'
            : 'max-w-7xl px-4 sm:px-6 py-6'
        }`}
      >
        {activeTab === 'scanner' ? (
          <ScannerView
            sets={sets}
            settings={settings}
            undoStack={undoStack}
            flashedSetId={flashedSetId}
            isFullscreen={hideTopNav}
            onToggleFullscreen={handleToggleScannerFullscreen}
            onUpdateSettings={handleUpdateSettings}
            onAcceptMatch={handleAcceptMatch}
            onUndoLast={handleUndoLast}
            onUndoBooking={handleUndoBooking}
            onReassignBooking={handleReassignBooking}
            onOpenSetDetail={handleOpenSetDetail}
          />
        ) : null}

        {activeTab === 'sets' ? (
          selectedSet ? (
            <SetDetailView
              userSet={selectedSet}
              includeSpares={settings.includeSpares}
              onToggleIncludeSpares={(val) =>
                handleUpdateSettings({ includeSpares: val })
              }
              onBack={() => setSelectedSetId(null)}
              onAdjustPartQty={handleAdjustPartQty}
            />
          ) : (
            <SetsView
              sets={sets}
              includeSpares={settings.includeSpares}
              isAddingSet={isAddingSet}
              addSetError={addSetError}
              addSetSuccess={addSetSuccess}
              onAddSet={handleAddSet}
              onOpenSetDetail={handleOpenSetDetail}
              onMoveSetPriority={handleMoveSetPriority}
              onToggleSetActive={handleToggleSetActive}
              onDeleteSet={handleDeleteSet}
            />
          )
        ) : null}

        {activeTab === 'profiles' ? (
          <ProfilesView
            profiles={profiles}
            activeProfileId={activeProfileId}
            activeProfileSets={sets}
            includeSpares={settings.includeSpares}
            account={account}
            onOpenAuthModal={handleOpenAuthModal}
            onOpenUsernameSetup={() => {
              setAuthModalTab('register');
              setAuthModalOpen(true);
            }}
            onSyncNow={handleSyncNow}
            onLogout={handleLogout}
            onCheckOfflineUsername={handleCheckOfflineUsername}
            onSwitchProfile={handleSwitchProfile}
            onCreateProfile={handleCreateProfile}
            onRenameProfile={handleRenameProfile}
            onDeleteProfile={handleDeleteProfile}
            onExportProfile={handleExportProfile}
            onImportProfile={handleImportProfile}
          />
        ) : null}

        {activeTab === 'settings' ? (
          <SettingsView
            settings={settings}
            unlockedApiKey={unlockedApiKey}
            cachedTemplateCount={cachedTemplateCount}
            onUpdateSettings={handleUpdateSettings}
            onLockAccess={handleLockAccess}
            onClearTemplateCache={handleClearTemplateCache}
            onSupabaseConfigChanged={() => setSupabaseConfigEpoch((e) => e + 1)}
          />
        ) : null}
      </main>

      {authModalOpen ? (
        <AuthModal
          initialTab={authModalTab}
          isConfigured={account.isConfigured}
          needsUsernameSetup={account.needsUsernameSetup}
          pendingUserId={account.userId}
          onClose={() => setAuthModalOpen(false)}
          onOpenSettings={() => setActiveTab('settings')}
          onAuthSuccess={async (params) => {
            await hydrateAndSyncForUser(params);
            setAuthModalOpen(false);
          }}
        />
      ) : null}

      {!unlockedApiKey ? (
        <UnlockAccessModal onUnlockWithKey={handleUnlockWithKey} />
      ) : null}
    </div>
  );
}
