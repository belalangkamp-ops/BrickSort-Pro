import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  Settings,
  UserPlus,
  X,
} from 'lucide-react';
import {
  APP_NAME,
  type AccountProfile,
  type AuthModalTab,
  type UsernameCheckResult,
} from '../types/account';
import {
  checkUsernameAvailable,
  loginWithEmail,
  loginWithGoogle,
  registerWithEmail,
  upsertAccountProfile,
} from '../services/accountService';
import {
  USERNAME_TAKEN_REGISTER_ERROR,
  validateUsername,
} from '../utils/accountLogic';

interface AuthModalProps {
  initialTab: AuthModalTab;
  isConfigured: boolean;
  needsUsernameSetup?: boolean;
  pendingUserId?: string | null;
  onClose: () => void;
  onAuthSuccess: (params: {
    userId: string;
    email: string | null;
    profile: AccountProfile | null;
    isNewRegistration: boolean;
  }) => Promise<void>;
  onOpenSettings: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  initialTab,
  isConfigured,
  needsUsernameSetup = false,
  pendingUserId = null,
  onClose,
  onAuthSuccess,
  onOpenSettings,
}) => {
  const [tab, setTab] = useState<AuthModalTab>(initialTab);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [usernameCheck, setUsernameCheck] = useState<UsernameCheckResult | null>(
    null
  );
  const [isCheckingUsername, setIsCheckingUsername] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
    setError(null);
    setInfoMessage(null);
  }, [initialTab]);

  // Debounced live username availability check for Registration & Username Setup
  useEffect(() => {
    const shouldCheck = tab === 'register' || needsUsernameSetup;
    if (!shouldCheck) {
      setUsernameCheck(null);
      return;
    }

    const trimmed = username.trim();
    if (!trimmed) {
      setUsernameCheck(null);
      setIsCheckingUsername(false);
      return;
    }

    const localValidation = validateUsername(trimmed);
    if (!localValidation.valid) {
      setUsernameCheck({ status: 'invalid', message: localValidation.error });
      setIsCheckingUsername(false);
      return;
    }

    if (!isConfigured) {
      setUsernameCheck({ status: 'unconfigured' });
      setIsCheckingUsername(false);
      return;
    }

    let cancelled = false;
    setIsCheckingUsername(true);
    const timer = window.setTimeout(async () => {
      const result = await checkUsernameAvailable(trimmed);
      if (!cancelled) {
        setUsernameCheck(result);
        setIsCheckingUsername(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isConfigured, needsUsernameSetup, tab, username]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setError(null);
    setInfoMessage(null);
    setIsSubmitting(true);

    try {
      const res = await loginWithEmail({ email, password });
      if (res.error || !res.session) {
        setError(res.error || 'Anmeldung fehlgeschlagen.');
        return;
      }
      await onAuthSuccess({
        userId: res.session.user.id,
        email: res.session.user.email ?? null,
        profile: res.profile,
        isNewRegistration: false,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setError(null);
    setInfoMessage(null);

    const localCheck = validateUsername(username);
    if (!localCheck.valid) {
      setError(localCheck.error || 'Ungültiger Benutzername.');
      return;
    }

    if (usernameCheck?.status === 'taken') {
      setError(USERNAME_TAKEN_REGISTER_ERROR);
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await registerWithEmail({ email, password, username });
      if (res.error) {
        setError(res.error);
        return;
      }
      if (res.emailConfirmationRequired) {
        setInfoMessage(
          'Konto erstellt! Bitte bestätige jetzt deine E-Mail-Adresse über den Link in deinem Postfach und melde dich danach an.'
        );
        setTab('login');
        return;
      }
      if (res.session) {
        await onAuthSuccess({
          userId: res.session.user.id,
          email: res.session.user.email ?? null,
          profile: res.profile,
          isNewRegistration: true,
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUsernameSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !pendingUserId) return;
    setError(null);
    setIsSubmitting(true);
    try {
      const res = await upsertAccountProfile(pendingUserId, username);
      if (res.error || !res.profile) {
        setError(res.error || 'Benutzername konnte nicht gespeichert werden.');
        return;
      }
      await onAuthSuccess({
        userId: pendingUserId,
        email: null,
        profile: res.profile,
        isNewRegistration: false,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogleClick = async () => {
    setError(null);
    setIsGoogleLoading(true);
    const res = await loginWithGoogle();
    if (res.error) {
      setError(res.error);
      setIsGoogleLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md rgb-border-shell shadow-2xl">
        <div className="rounded-[14.5px] bg-white dark:bg-[#0D121D] p-6 space-y-5 max-h-[90vh] overflow-y-auto">
          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2
                id="auth-modal-title"
                className="font-display text-xl font-bold text-slate-900 dark:text-white"
              >
                {needsUsernameSetup
                  ? 'Benutzernamen festlegen'
                  : tab === 'login'
                    ? 'Anmelden'
                    : 'Registrieren'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
                {needsUsernameSetup
                  ? 'Wähle einen eindeutigen Benutzernamen für dein zentrales Konto.'
                  : `Zentrales Konto für ${APP_NAME} & alle deine Apps.`}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Dialog schließen"
              className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white inline-flex items-center justify-center shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Unconfigured Notice */}
          {!isConfigured ? (
            <div className="rounded-xl border border-amber-300/70 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/35 p-3.5 text-xs text-amber-900 dark:text-amber-200 space-y-2.5">
              <p className="font-medium leading-relaxed">
                Supabase ist noch nicht verbunden. Hinterlege deine Projekt-URL und deinen öffentlichen Anon-Key in den Einstellungen (oder via <span className="font-mono">VITE_SUPABASE_URL</span> / <span className="font-mono">VITE_SUPABASE_ANON_KEY</span>), um Login und Sync zu aktivieren.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                className="min-h-[34px] px-3 rounded-lg bg-amber-600 text-white hover:bg-amber-700 font-medium inline-flex items-center gap-1.5"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>In Einstellungen verbinden</span>
              </button>
            </div>
          ) : null}

          {/* Tabs: Anmelden | Registrieren */}
          {!needsUsernameSetup ? (
            <div
              role="tablist"
              aria-label="Konto-Aktion wählen"
              className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'login'}
                data-testid="auth-tab-login"
                onClick={() => {
                  setTab('login');
                  setError(null);
                  setInfoMessage(null);
                }}
                className={`min-h-[40px] rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                  tab === 'login'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LogIn className="w-4 h-4" />
                <span>Anmelden</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'register'}
                data-testid="auth-tab-register"
                onClick={() => {
                  setTab('register');
                  setError(null);
                  setInfoMessage(null);
                }}
                className={`min-h-[40px] rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                  tab === 'register'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <UserPlus className="w-4 h-4" />
                <span>Registrieren</span>
              </button>
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              data-testid="auth-error-message"
              className="rounded-xl border border-rose-200 dark:border-rose-800/80 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-sm font-medium text-rose-700 dark:text-rose-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          {infoMessage ? (
            <div
              role="status"
              className="rounded-xl border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 text-sm font-medium text-emerald-700 dark:text-emerald-300 flex items-start gap-2"
            >
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{infoMessage}</span>
            </div>
          ) : null}

          {needsUsernameSetup ? (
            <form onSubmit={handleUsernameSetupSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-setup-username"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Benutzername (Pflichtfeld)
                </label>
                <input
                  id="auth-setup-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="z. B. BrickMaster"
                  autoFocus
                  required
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-cyan-500"
                />
                <UsernameFeedback
                  isChecking={isCheckingUsername}
                  result={usernameCheck}
                />
              </div>

              <button
                type="submit"
                disabled={
                  isSubmitting ||
                  isCheckingUsername ||
                  usernameCheck?.status === 'taken' ||
                  usernameCheck?.status === 'invalid'
                }
                className="w-full min-h-[46px] px-5 rounded-xl bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950 font-display font-bold text-sm hover:opacity-90 disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>Benutzernamen speichern</span>
              </button>
            </form>
          ) : tab === 'login' ? (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-login-email"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  E-Mail-Adresse
                </label>
                <input
                  id="auth-login-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  placeholder="name@beispiel.de"
                  required
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-cyan-500"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="auth-login-password"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Passwort
                </label>
                <div className="relative">
                  <input
                    id="auth-login-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    placeholder="Passwort eingeben..."
                    required
                    className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-cyan-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    aria-label={
                      showPassword ? 'Passwort verbergen' : 'Passwort anzeigen'
                    }
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white inline-flex items-center justify-center"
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
                disabled={isSubmitting || !isConfigured}
                className="w-full min-h-[46px] px-5 rounded-xl bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950 font-display font-bold text-sm hover:opacity-90 disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-opacity"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <LogIn className="w-4 h-4" />
                )}
                <span>Jetzt anmelden</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleRegisterSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-register-username"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Benutzername (Pflichtfeld, eindeutig)
                </label>
                <input
                  id="auth-register-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  placeholder="z. B. Max"
                  required
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-cyan-500"
                />
                <UsernameFeedback
                  isChecking={isCheckingUsername}
                  result={usernameCheck}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="auth-register-email"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  E-Mail-Adresse
                </label>
                <input
                  id="auth-register-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  placeholder="name@beispiel.de"
                  required
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-cyan-500"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="auth-register-password"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Passwort (mind. 6 Zeichen)
                </label>
                <div className="relative">
                  <input
                    id="auth-register-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Sicheres Passwort wählen..."
                    minLength={6}
                    required
                    className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-cyan-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    aria-label={
                      showPassword ? 'Passwort verbergen' : 'Passwort anzeigen'
                    }
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white inline-flex items-center justify-center"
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
                disabled={
                  isSubmitting ||
                  !isConfigured ||
                  isCheckingUsername ||
                  usernameCheck?.status === 'taken' ||
                  usernameCheck?.status === 'invalid'
                }
                className="w-full min-h-[46px] px-5 rounded-xl bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950 font-display font-bold text-sm hover:opacity-90 disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-opacity"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <UserPlus className="w-4 h-4" />
                )}
                <span>Konto registrieren</span>
              </button>
            </form>
          )}

          {/* Optional Google Login */}
          {!needsUsernameSetup ? (
            <div className="space-y-3 pt-1">
              <div className="relative flex items-center">
                <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
                <span className="px-3 text-[11px] uppercase tracking-wider text-slate-400">
                  oder optional
                </span>
                <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
              </div>

              <button
                type="button"
                disabled={isGoogleLoading || !isConfigured}
                onClick={handleGoogleClick}
                className="w-full min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-sm font-medium inline-flex items-center justify-center gap-2.5 transition-colors"
              >
                {isGoogleLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
                )}
                <span>Mit Google fortfahren</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};

const UsernameFeedback: React.FC<{
  isChecking: boolean;
  result: UsernameCheckResult | null;
}> = ({ isChecking, result }) => {
  if (isChecking) {
    return (
      <p className="text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        <span>Prüfe Verfügbarkeit...</span>
      </p>
    );
  }
  if (!result) return null;

  if (result.status === 'available') {
    return (
      <p className="text-xs text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1.5 font-medium">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>Benutzername ist noch frei.</span>
      </p>
    );
  }
  if (result.status === 'taken') {
    return (
      <p className="text-xs text-rose-600 dark:text-rose-400 inline-flex items-center gap-1.5 font-medium">
        <AlertCircle className="w-3.5 h-3.5" />
        <span>{USERNAME_TAKEN_REGISTER_ERROR}</span>
      </p>
    );
  }
  if (result.status === 'invalid' || result.status === 'error') {
    return (
      <p className="text-xs text-rose-600 dark:text-rose-400 inline-flex items-center gap-1.5">
        <AlertCircle className="w-3.5 h-3.5" />
        <span>{result.message}</span>
      </p>
    );
  }
  return null;
};
