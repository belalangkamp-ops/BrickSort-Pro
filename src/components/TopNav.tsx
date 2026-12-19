import React from 'react';
import {
  Camera,
  CloudCheck,
  Layers,
  Loader2,
  LogIn,
  Moon,
  Settings,
  Sun,
  UserPlus,
  Users,
} from 'lucide-react';
import type { AccountState, AuthModalTab } from '../types/account';
import type { AppTab, Profile } from '../types/bricks';

interface TopNavProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  profiles: Profile[];
  activeProfileId: string;
  onSwitchProfile: (profileId: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  account: AccountState;
  onOpenAuthModal: (tab: AuthModalTab) => void;
}

const NAV_ITEMS: Array<{ id: AppTab; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'scanner', label: 'Scanner', icon: Camera },
  { id: 'sets', label: 'Sets', icon: Layers },
  { id: 'profiles', label: 'Profile', icon: Users },
  { id: 'settings', label: 'Einstellungen', icon: Settings },
];

export const TopNav: React.FC<TopNavProps> = ({
  activeTab,
  onSelectTab,
  profiles,
  activeProfileId,
  onSwitchProfile,
  theme,
  onToggleTheme,
  account,
  onOpenAuthModal,
}) => {
  const isLoggedIn = Boolean(account.userId);

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-slate-200/90 dark:border-slate-800/90 bg-white/90 dark:bg-[#0B0E15]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => onSelectTab('scanner')}
            className="flex items-center gap-2 text-left whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-500 rounded-lg"
          >
            <span className="w-8 h-8 rounded-lg rgb-border-shell flex items-center justify-center shrink-0">
              <span className="w-full h-full rounded-[6.5px] bg-white dark:bg-[#0D111A] flex items-center justify-center">
                <svg viewBox="0 0 24 20" className="w-4 h-4 text-cyan-500" aria-hidden="true">
                  <rect x="4" y="2" width="5" height="3" rx="0.8" fill="currentColor" />
                  <rect x="15" y="2" width="5" height="3" rx="0.8" fill="currentColor" />
                  <rect x="2" y="5" width="20" height="12" rx="2" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="1.6" />
                </svg>
              </span>
            </span>
            <span className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              BrickSort Pro
            </span>
          </button>

          {/* Zone 2: Desktop Navigation Links */}
          <nav
            aria-label="Hauptnavigation"
            className="hidden lg:flex items-center gap-1.5"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`px-3 py-2 rounded-lg text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 min-h-[40px] ${
                    isActive
                      ? 'bg-slate-900 text-white dark:bg-white/10 dark:text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-white/5'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Account Controls + Profile Switcher + Light/Dark Mode Toggle */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <label htmlFor="header-profile-select" className="sr-only">
              Aktives Profil wählen
            </label>
            <select
              id="header-profile-select"
              value={activeProfileId}
              onChange={(e) => onSwitchProfile(e.target.value)}
              className="hidden sm:block h-10 max-w-[130px] md:max-w-[155px] truncate rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-cyan-500"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            {isLoggedIn ? (
              <button
                type="button"
                data-testid="header-account-button"
                onClick={() => onSelectTab('profiles')}
                className="min-h-[40px] px-2.5 sm:px-3 rounded-lg border border-emerald-300/70 dark:border-emerald-700/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:opacity-90 inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0"
              >
                {account.syncStatus === 'syncing' || account.syncStatus === 'loading' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <CloudCheck className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="max-w-[90px] sm:max-w-[130px] truncate">
                  {account.profile?.username || account.email?.split('@')[0] || 'Konto'}
                </span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-testid="header-login-button"
                  aria-label="Anmelden"
                  title="Anmelden"
                  onClick={() => onOpenAuthModal('login')}
                  className="min-h-[40px] px-2.5 sm:px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <LogIn className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                  <span className="hidden sm:inline">Anmelden</span>
                </button>
                <button
                  type="button"
                  data-testid="header-register-button"
                  aria-label="Registrieren"
                  title="Registrieren"
                  onClick={() => onOpenAuthModal('register')}
                  className="min-h-[40px] px-2.5 sm:px-3 rounded-lg bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950 hover:opacity-90 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Registrieren</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={
                theme === 'dark'
                  ? 'Zum hellen Tageslicht-Modus wechseln'
                  : 'Zum dunklen RGB-Cockpit wechseln'
              }
              title={
                theme === 'dark'
                  ? 'Heller Tageslicht-Modus'
                  : 'Dunkles RGB-Cockpit'
              }
              className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-amber-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-500"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 shrink-0" />
              ) : (
                <Moon className="w-4 h-4 shrink-0 text-indigo-600" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Tab Navigation (<=15% sticky height, thumb-zone accessible) */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0E15]/95 backdrop-blur-md grid grid-cols-4 h-14"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'text-cyan-600 dark:text-cyan-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
};
