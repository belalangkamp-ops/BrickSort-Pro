import React, { useRef, useState } from 'react';
import {
  Check,
  Download,
  Pencil,
  Plus,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import type { Profile, ProfileBackupJson, UserSet } from '../types/bricks';
import {
  calculateGlobalStats,
  formatGermanNumber,
  formatGermanPercent,
  validateProfileBackupJson,
} from '../utils/sortingLogic';

interface ProfilesViewProps {
  profiles: Profile[];
  activeProfileId: string;
  activeProfileSets: UserSet[];
  includeSpares: boolean;
  onSwitchProfile: (profileId: string) => void;
  onCreateProfile: (name: string) => Promise<void>;
  onRenameProfile: (profileId: string, newName: string) => Promise<void>;
  onDeleteProfile: (profileId: string) => Promise<void>;
  onExportProfile: (profileId: string) => Promise<ProfileBackupJson>;
  onImportProfile: (backup: ProfileBackupJson) => Promise<void>;
}

export const ProfilesView: React.FC<ProfilesViewProps> = ({
  profiles,
  activeProfileId,
  activeProfileSets,
  includeSpares,
  onSwitchProfile,
  onCreateProfile,
  onRenameProfile,
  onDeleteProfile,
  onExportProfile,
  onImportProfile,
}) => {
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setStatusMessage({
        type: 'error',
        text: 'Bitte einen Profilnamen eingeben (z. B. Kinderzimmer-Kiste).',
      });
      return;
    }
    await onCreateProfile(trimmed);
    setNewName('');
    setStatusMessage({
      type: 'success',
      text: `Profil „${trimmed}“ wurde erstellt und aktiviert.`,
    });
  };

  const handleExport = async (profile: Profile) => {
    try {
      const backup = await onExportProfile(profile.id);
      const blob = new Blob([JSON.stringify(backup, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeName = profile.name
        .toLowerCase()
        .replace(/[^a-z0-9äöüß-]+/gi, '-');
      a.download = `bricksort-profil-${safeName}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatusMessage({
        type: 'success',
        text: `Profil „${profile.name}“ als JSON exportiert.`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Export fehlgeschlagen.',
      });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const validated = validateProfileBackupJson(parsed);
      await onImportProfile(validated);
      setStatusMessage({
        type: 'success',
        text: `Profil „${validated.profile.name}“ mit ${validated.sets.length} Set(s) importiert.`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text:
          err instanceof Error
            ? `Import-Fehler: ${err.message}`
            : 'Ungültige JSON-Backup-Datei.',
      });
    }
  };

  const activeStats = calculateGlobalStats(activeProfileSets, includeSpares);

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Profile &amp; Lokale Backups
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Alle Sortierstände werden lokal im Browser (IndexedDB) gespeichert. Exportiere Profile jederzeit als JSON.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
            aria-label="Profil aus JSON importieren"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4 text-cyan-500" />
            <span>Profil aus JSON importieren</span>
          </button>
        </div>
      </div>

      {statusMessage ? (
        <div
          role="status"
          className={`rounded-xl px-4 py-3 text-sm font-medium border ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300'
          }`}
        >
          {statusMessage.text}
        </div>
      ) : null}

      {/* Create Profile Form */}
      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 sm:p-5 flex flex-col sm:flex-row gap-3"
      >
        <label htmlFor="new-profile-name" className="sr-only">
          Neuer Profilname
        </label>
        <input
          id="new-profile-name"
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Neues Profil anlegen (z. B. Kinderzimmer-Kiste)"
          className="flex-1 h-11 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-cyan-500"
        />
        <button
          type="submit"
          className="min-h-[44px] px-5 rounded-lg bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950 font-medium text-sm hover:opacity-90 transition-opacity inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Profil anlegen</span>
        </button>
      </form>

      {/* Profile List */}
      <div className="space-y-3">
        {profiles.map((profile) => {
          const isActive = profile.id === activeProfileId;
          const isEditing = editingId === profile.id;

          const cardContent = (
            <div className="rounded-[14.5px] bg-white dark:bg-[#111622] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="min-w-0 flex-1 space-y-1">
                {isEditing ? (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (editValue.trim()) {
                        await onRenameProfile(profile.id, editValue.trim());
                      }
                      setEditingId(null);
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      aria-label="Profilname bearbeiten"
                      autoFocus
                      className="h-10 rounded-lg border border-cyan-500 bg-slate-50 dark:bg-slate-900 px-3 text-sm font-medium text-slate-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      className="min-h-[40px] px-3 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold"
                    >
                      Speichern
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                    >
                      Abbrechen
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white truncate">
                      {profile.name}
                    </h2>
                    {isActive ? (
                      <span className="text-xs font-medium text-cyan-600 dark:text-cyan-400">
                        · Aktiv
                      </span>
                    ) : null}
                  </div>
                )}

                <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
                  <span>
                    Erstellt am{' '}
                    {new Date(profile.createdAt).toLocaleDateString('de-DE')}
                  </span>
                  {isActive ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {activeProfileSets.length} Sets ·{' '}
                        {formatGermanNumber(activeStats.totalFound)} /{' '}
                        {formatGermanNumber(activeStats.totalNeeded)} Teile (
                        {formatGermanPercent(activeStats.percentage)} %)
                      </span>
                    </>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!isActive ? (
                  <button
                    type="button"
                    onClick={() => onSwitchProfile(profile.id)}
                    className="min-h-[40px] px-3.5 rounded-lg bg-slate-900 text-white dark:bg-white/10 dark:text-white hover:opacity-90 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Aktivieren</span>
                  </button>
                ) : (
                  <span className="min-h-[40px] px-3 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap">
                    <Check className="w-3.5 h-3.5" />
                    <span>Ausgewählt</span>
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => handleExport(profile)}
                  className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-cyan-500" />
                  <span>Profil als JSON exportieren</span>
                </button>

                <button
                  type="button"
                  aria-label={`Profil ${profile.name} umbenennen`}
                  onClick={() => {
                    setEditingId(profile.id);
                    setEditValue(profile.name);
                  }}
                  className="min-h-[40px] min-w-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>

                {profiles.length > 1 ? (
                  confirmDeleteId === profile.id ? (
                    <button
                      type="button"
                      onClick={async () => {
                        await onDeleteProfile(profile.id);
                        setConfirmDeleteId(null);
                      }}
                      className="min-h-[40px] px-3 rounded-lg bg-rose-600 text-white text-xs font-medium whitespace-nowrap"
                    >
                      Wirklich löschen?
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Profil ${profile.name} löschen`}
                      onClick={() => setConfirmDeleteId(profile.id)}
                      className="min-h-[40px] min-w-[40px] rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )
                ) : null}
              </div>
            </div>
          );

          return isActive ? (
            <div key={profile.id} className="rgb-border-shell">
              {cardContent}
            </div>
          ) : (
            <div
              key={profile.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
            >
              {cardContent}
            </div>
          );
        })}
      </div>
    </div>
  );
};
