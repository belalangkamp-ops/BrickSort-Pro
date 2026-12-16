import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  clearCachedTemplates,
  DEFAULT_SETTINGS,
  deleteProfileStorage,
  deleteUserSetStorage,
  getCachedTemplateCount,
  getSetsForProfile,
  initializeStorage,
  saveProfile,
  saveSettings,
  saveUserSet,
  saveUserSetsBulk,
  setActiveProfileIdStorage,
} from './db/storage';
import { fetchLegoBuildingInstructions } from './services/legoInstructionsApi';
import { fetchRebrickableSetTemplate } from './services/rebrickableApi';
import type {
  AppSettings,
  AppTab,
  MatchCandidate,
  Profile,
  ProfileBackupJson,
  UndoAction,
  UserSet,
} from './types/bricks';
import { playAcceptChime, playUndoTone } from './utils/audioSpeech';
import {
  clearStoredRebrickableApiKey,
  getStoredRebrickableApiKey,
  saveStoredRebrickableApiKey,
} from './utils/keyCrypto';
import {
  calculateGlobalStats,
  reorderSetPriorities,
} from './utils/sortingLogic';
import { GlobalProgressHeader } from './components/GlobalProgressHeader';
import { ProfilesView } from './components/ProfilesView';
import { ScannerView } from './components/ScannerView';
import { SetDetailView } from './components/SetDetailView';
import { SetsView } from './components/SetsView';
import { SettingsView } from './components/SettingsView';
import { TopNav } from './components/TopNav';
import { UnlockAccessModal } from './components/UnlockAccessModal';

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
  }, []);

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
  }, [handleSwitchProfile]);

  const handleRenameProfile = useCallback(
    async (profileId: string, newName: string) => {
      const target = profiles.find((p) => p.id === profileId);
      if (!target) return;
      const updated = { ...target, name: newName, updatedAt: Date.now() };
      await saveProfile(updated);
      setProfiles((prev) =>
        prev.map((p) => (p.id === profileId ? updated : p))
      );
    },
    [profiles]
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
    },
    [activeProfileId, handleSwitchProfile, profiles]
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
    },
    []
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
    },
    [sets]
  );

  const handleToggleSetActive = useCallback(
    async (setId: string) => {
      const target = sets.find((s) => s.id === setId);
      if (!target) return;
      const updated = { ...target, active: !target.active };
      setSets((prev) => prev.map((s) => (s.id === setId ? updated : s)));
      await saveUserSet(updated);
    },
    [sets]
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
    },
    [selectedSetId, sets]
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
    },
    [sets]
  );

  const handleAcceptMatch = useCallback(
    async (candidate: MatchCandidate) => {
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
        timestamp: Date.now(),
      };
      setUndoStack((prev) => [undoEntry, ...prev].slice(0, 25));
    },
    [handleAdjustPartQty, settings.soundEnabled]
  );

  const handleUndoLast = useCallback(async () => {
    const [latest, ...rest] = undoStack;
    if (!latest) return;
    await handleAdjustPartQty(latest.setId, latest.partKey, -1);
    setUndoStack(rest);
    if (settings.soundEnabled) {
      playUndoTone();
    }
  }, [handleAdjustPartQty, settings.soundEnabled, undoStack]);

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
  }, []);

  if (!isReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#090B10] text-slate-600 dark:text-slate-300 font-display text-sm">
        Lade BrickSort Pro Cockpit...
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#090B10] text-slate-900 dark:text-slate-100 pb-16 md:pb-8">
      <TopNav
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        profiles={profiles}
        activeProfileId={activeProfileId}
        onSwitchProfile={handleSwitchProfile}
        theme={settings.theme}
        onToggleTheme={handleToggleTheme}
      />

      <GlobalProgressHeader
        profileName={activeProfile?.name || 'Standard'}
        stats={globalStats}
      />

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6">
        {activeTab === 'scanner' ? (
          <ScannerView
            sets={sets}
            settings={settings}
            undoStack={undoStack}
            flashedSetId={flashedSetId}
            onUpdateSettings={handleUpdateSettings}
            onAcceptMatch={handleAcceptMatch}
            onUndoLast={handleUndoLast}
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
          />
        ) : null}
      </main>

      {!unlockedApiKey ? (
        <UnlockAccessModal onUnlockWithKey={handleUnlockWithKey} />
      ) : null}
    </div>
  );
}
