import React from 'react';
import { Camera, Layers, Moon, Settings, Sun, Users } from 'lucide-react';
import type { AppTab, Profile } from '../types/bricks';

interface TopNavProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  profiles: Profile[];
  activeProfileId: string;
  onSwitchProfile: (profileId: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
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
}) => {
  return (
    <>
      <header className="sticky top-0 z-40 border-b border-slate-200/90 dark:border-slate-800/90 bg-white/90 dark:bg-[#0B0E15]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => onSelectTab('scanner')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-500 rounded-lg"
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
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              BrickSort Pro
            </span>
          </button>

          {/* Zone 2: Desktop Navigation Links */}
          <nav
            aria-label="Hauptnavigation"
            className="hidden md:flex items-center gap-2"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`px-3.5 py-2 rounded-lg text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 min-h-[40px] ${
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

          {/* Zone 3: Profile Switcher + Light/Dark Mode Toggle */}
          <div className="flex items-center gap-2.5 shrink-0">
            <label htmlFor="header-profile-select" className="sr-only">
              Aktives Profil wählen
            </label>
            <select
              id="header-profile-select"
              value={activeProfileId}
              onChange={(e) => onSwitchProfile(e.target.value)}
              className="h-10 max-w-[140px] sm:max-w-[180px] truncate rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm font-medium text-slate-800 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-cyan-500"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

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
              className="min-h-[40px] min-w-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-amber-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-500"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="w-4 h-4 shrink-0" />
                  <span className="hidden lg:inline text-xs font-medium text-slate-200">
                    Hell
                  </span>
                </>
              ) : (
                <>
                  <Moon className="w-4 h-4 shrink-0 text-indigo-600" />
                  <span className="hidden lg:inline text-xs font-medium text-slate-700">
                    RGB Dark
                  </span>
                </>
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
