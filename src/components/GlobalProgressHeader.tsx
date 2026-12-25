import React from 'react';
import type { GlobalStats } from '../utils/sortingLogic';
import { formatGermanNumber, formatGermanPercent } from '../utils/sortingLogic';

interface GlobalProgressHeaderProps {
  profileName: string;
  stats: GlobalStats;
  isFullscreen?: boolean;
}

export const GlobalProgressHeader: React.FC<GlobalProgressHeaderProps> = ({
  profileName,
  stats,
  isFullscreen = false,
}) => {
  return (
    <section
      aria-label="Globaler Sortierfortschritt"
      className="shrink-0 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/70 dark:bg-[#0E121B]/80"
    >
      <div
        className={`w-full mx-auto ${
          isFullscreen
            ? 'max-w-none px-3 sm:px-5 py-2.5'
            : 'max-w-7xl px-4 sm:px-6 py-3.5'
        }`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 mb-2.5">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Profil {profileName}
            </span>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span
              data-testid="global-progress-percent"
              className="font-mono text-2xl sm:text-3xl font-bold tabular-nums text-slate-900 dark:text-white tracking-tight"
            >
              {formatGermanPercent(stats.percentage)} %
            </span>
            <span
              data-testid="global-progress-counts"
              className="font-mono text-sm tabular-nums text-slate-700 dark:text-slate-300"
            >
              {formatGermanNumber(stats.totalFound)} /{' '}
              {formatGermanNumber(stats.totalNeeded)} Teile gefunden
            </span>
          </div>

          <div className="flex items-center gap-4 text-xs sm:text-sm font-mono tabular-nums text-slate-600 dark:text-slate-300">
            <span data-testid="global-remaining-count">
              {formatGermanNumber(stats.totalRemaining)} offen
            </span>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span data-testid="global-sets-completed">
              {stats.completedSets} / {stats.totalSets} Sets fertig
            </span>
          </div>
        </div>

        {/* Large RGB Progress Bar */}
        <div
          role="progressbar"
          aria-valuenow={Math.round(stats.percentage)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Gesamtfortschritt aller aktiven Sets"
          className="h-3 w-full rounded-full bg-slate-200 dark:bg-slate-800/90 overflow-hidden p-0.5"
        >
          <div
            className="h-full rounded-full rgb-progress-bar rgb-progress-glow transition-[width] duration-300 ease-out"
            style={{ width: `${Math.max(stats.totalFound > 0 ? 1.5 : 0, stats.percentage)}%` }}
          />
        </div>
      </div>
    </section>
  );
};
