import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, LockKeyhole, Unlock } from 'lucide-react';
import { decryptPayloadWithPassword } from '../utils/keyCrypto';

interface UnlockAccessModalProps {
  onUnlockWithKey: (apiKey: string, isCustomKey: boolean) => void;
}

export const UnlockAccessModal: React.FC<UnlockAccessModalProps> = ({
  onUnlockWithKey,
}) => {
  const [mode, setMode] = useState<'password' | 'custom-key'>('password');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [customKey, setCustomKey] = useState('');
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isDecrypting) return;
    setError(null);

    if (!password.trim()) {
      setError('Bitte gib das Freunde-Passwort ein.');
      return;
    }

    setIsDecrypting(true);
    try {
      const decryptedKey = await decryptPayloadWithPassword(password);
      onUnlockWithKey(decryptedKey, false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Falsches Passwort. Bitte versuche es erneut.'
      );
    } finally {
      setIsDecrypting(false);
    }
  };

  const handleCustomKeySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleaned = customKey.trim();
    if (cleaned.length < 12) {
      setError('Bitte einen gültigen Rebrickable API-Key eingeben.');
      return;
    }
    onUnlockWithKey(cleaned, true);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unlock-modal-title"
    >
      <div className="w-full max-w-md rgb-border-shell shadow-2xl">
        <div className="rounded-[14.5px] bg-white dark:bg-[#0D121D] p-6 sm:p-7 space-y-5">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-cyan-500/20 via-blue-500/20 to-violet-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-600 dark:text-cyan-400 shrink-0">
              {mode === 'password' ? (
                <LockKeyhole className="w-5 h-5" />
              ) : (
                <KeyRound className="w-5 h-5" />
              )}
            </div>
            <div className="space-y-1">
              <h2
                id="unlock-modal-title"
                className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-white leading-snug"
              >
                {mode === 'password'
                  ? 'Freunde-Zugang: Bitte Passwort eingeben'
                  : 'Eigenen Rebrickable API-Key verwenden'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {mode === 'password'
                  ? 'Gib das gemeinsame Passwort ein, um den verschlüsselten API-Zugang lokal in deinem Browser freizuschalten.'
                  : 'Trage deinen persönlichen Rebrickable API v3 Key ein. Er wird ausschließlich lokal in deinem Browser gespeichert.'}
              </p>
            </div>
          </div>

          {error ? (
            <div
              role="alert"
              data-testid="unlock-error-message"
              className="rounded-xl border border-rose-200 dark:border-rose-800/80 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-sm font-medium text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          ) : null}

          {mode === 'password' ? (
            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="friends-unlock-password"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Freunde-Passwort
                </label>
                <div className="relative">
                  <input
                    id="friends-unlock-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoFocus
                    autoComplete="current-password"
                    placeholder="Passwort eingeben..."
                    className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-cyan-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={
                      showPassword ? 'Passwort verbergen' : 'Passwort anzeigen'
                    }
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white inline-flex items-center justify-center"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isDecrypting}
                className="w-full min-h-[46px] px-5 rounded-xl bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950 font-display font-bold text-sm hover:opacity-90 disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-opacity"
              >
                {isDecrypting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Entschlüssele Zugang...</span>
                  </>
                ) : (
                  <>
                    <Unlock className="w-4 h-4" />
                    <span>Zugang freischalten</span>
                  </>
                )}
              </button>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode('custom-key');
                  }}
                  className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline focus-visible:outline-2 focus-visible:outline-cyan-500 rounded px-2 py-1"
                >
                  Oder eigenen Rebrickable API-Key verwenden
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleCustomKeySubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="unlock-custom-api-key"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Eigener Rebrickable API-Key
                </label>
                <input
                  id="unlock-custom-api-key"
                  type="text"
                  value={customKey}
                  onChange={(e) => setCustomKey(e.target.value)}
                  autoFocus
                  placeholder="z. B. 32-stelliger Rebrickable v3 Key"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-cyan-500"
                />
              </div>

              <button
                type="submit"
                className="w-full min-h-[46px] px-5 rounded-xl bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950 font-display font-bold text-sm hover:opacity-90 inline-flex items-center justify-center gap-2 transition-opacity"
              >
                <KeyRound className="w-4 h-4" />
                <span>API-Key lokal speichern &amp; starten</span>
              </button>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode('password');
                  }}
                  className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:underline rounded px-2 py-1"
                >
                  Zurück zur Freunde-Passwort-Eingabe
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
