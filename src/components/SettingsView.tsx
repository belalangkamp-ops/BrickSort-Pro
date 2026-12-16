import React, { useState } from 'react';
import { Check, KeyRound, Lock, RotateCcw, Trash2, Volume2 } from 'lucide-react';
import type { AppSettings } from '../types/bricks';
import { playAcceptChime, speakText } from '../utils/audioSpeech';

interface SettingsViewProps {
  settings: AppSettings;
  unlockedApiKey: string;
  cachedTemplateCount: number;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onLockAccess: () => void;
  onClearTemplateCache: () => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  unlockedApiKey,
  cachedTemplateCount,
  onUpdateSettings,
  onLockAccess,
  onClearTemplateCache,
}) => {
  const [keyInput, setKeyInput] = useState(settings.customRebrickableKey);
  const [savedNotice, setSavedNotice] = useState(false);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);

  const handleSaveKey = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSettings({ customRebrickableKey: keyInput.trim() });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2200);
  };

  const handleResetKey = () => {
    setKeyInput('');
    onUpdateSettings({ customRebrickableKey: '' });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2200);
  };

  const handleClearCache = async () => {
    await onClearTemplateCache();
    setCacheNotice('Set-Vorlagen-Cache wurde geleert. Dein Sortierfortschritt bleibt erhalten.');
    setTimeout(() => setCacheNotice(null), 3500);
  };

  const maskedKey = unlockedApiKey
    ? `••••••${unlockedApiKey.slice(-4)}`
    : 'Nicht freigeschaltet';

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Einstellungen
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          API-Konfiguration, Audio-Feedback, Ersatzteile und lokaler Offline-Cache.
        </p>
      </div>

      {/* Rebrickable API Key */}
      <div className="rgb-border-shell">
        <div className="rounded-[14.5px] bg-white dark:bg-[#111622] p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <KeyRound className="w-5 h-5 text-cyan-500 mt-0.5 shrink-0" />
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Rebrickable API v3
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                  Status: <span className="font-mono font-medium text-emerald-600 dark:text-emerald-400">{maskedKey}</span> · Lokal im Browser gespeichert.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onLockAccess}
              className="min-h-[38px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap self-start shrink-0"
            >
              <Lock className="w-3.5 h-3.5 text-amber-500" />
              <span>Zugang sperren</span>
            </button>
          </div>

          <form onSubmit={handleSaveKey} className="space-y-3">
            <label
              htmlFor="custom-rebrickable-key"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              Optional: Eigenen Rebrickable API-Key verwenden
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                id="custom-rebrickable-key"
                type="text"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder="Eigenen Rebrickable v3 Key eintragen..."
                className="flex-1 h-11 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-cyan-500"
              />
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-lg bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950 font-medium text-sm hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-2"
              >
                {savedNotice ? <Check className="w-4 h-4" /> : null}
                <span>{savedNotice ? 'Gespeichert' : 'Key speichern'}</span>
              </button>
              {settings.customRebrickableKey ? (
                <button
                  type="button"
                  onClick={handleResetKey}
                  className="min-h-[44px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-2"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Zurücksetzen</span>
                </button>
              ) : null}
            </div>
          </form>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-white">
                Automatischer CORS-Proxy-Fallback
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Leitet Rebrickable- und Brickognize-Anfragen bei Browser-CORS-Blockade automatisch über corsproxy.io um.
              </p>
            </div>
            <input
              type="checkbox"
              aria-label="Automatischer CORS-Proxy-Fallback"
              checked={settings.useCorsProxyFallback}
              onChange={(e) =>
                onUpdateSettings({ useCorsProxyFallback: e.target.checked })
              }
              className="w-5 h-5 accent-cyan-500 cursor-pointer shrink-0"
            />
          </div>
        </div>
      </div>

      {/* Audio, Speech & Sorting Preferences */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 sm:p-6 space-y-4">
        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
          Sortier- &amp; Audio-Optionen
        </h2>

        <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 dark:border-slate-800">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              Bestätigungston beim Annehmen
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Spielt einen kurzen Ton beim Einbuchen oder Rückgängigmachen ab.
            </p>
          </div>
          <input
            type="checkbox"
            aria-label="Bestätigungston beim Annehmen"
            checked={settings.soundEnabled}
            onChange={(e) => onUpdateSettings({ soundEnabled: e.target.checked })}
            className="w-5 h-5 accent-cyan-500 cursor-pointer shrink-0"
          />
        </div>

        <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 dark:border-slate-800">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              Sprachausgabe für Ziel-Haufen
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Liest nach einem Scan automatisch Ziel-Haufen und Farbe vor (z. B. „Haufen 1, Rot“).
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                playAcceptChime();
                speakText('Haufen 1, Rot');
              }}
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Testen</span>
            </button>
            <input
              type="checkbox"
              aria-label="Sprachausgabe für Ziel-Haufen"
              checked={settings.speechEnabled}
              onChange={(e) =>
                onUpdateSettings({ speechEnabled: e.target.checked })
              }
              className="w-5 h-5 accent-cyan-500 cursor-pointer shrink-0"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 pt-2">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              Ersatzteile (Spare Parts) mitzählen
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Bezieht Teile mit dem Status „Ersatzteil“ in Fortschritt, Scanner-Treffer und Exporte ein.
            </p>
          </div>
          <input
            type="checkbox"
            aria-label="Ersatzteile mitzählen"
            checked={settings.includeSpares}
            onChange={(e) =>
              onUpdateSettings({ includeSpares: e.target.checked })
            }
            className="w-5 h-5 accent-cyan-500 cursor-pointer shrink-0"
          />
        </div>
      </div>

      {/* Offline Cache */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Lokaler Set-Vorlagen-Cache
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Aktuell <span className="font-mono font-semibold">{cachedTemplateCount}</span> Set-Vorlagen offline in IndexedDB zwischengespeichert.
          </p>
          {cacheNotice ? (
            <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-1.5 font-medium">
              {cacheNotice}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={handleClearCache}
          className="min-h-[44px] px-4 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
        >
          <Trash2 className="w-4 h-4" />
          <span>Vorlagen-Cache leeren</span>
        </button>
      </div>
    </div>
  );
};
