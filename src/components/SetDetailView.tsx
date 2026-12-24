import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCode2,
  Minus,
  Plus,
  Search,
} from 'lucide-react';
import {
  formatFileSizeMb,
  getOfficialLegoInstructionsPageUrl,
} from '../services/legoInstructionsApi';
import type { SetPartProgress, UserSet } from '../types/bricks';
import {
  calculateSetStats,
  formatGermanNumber,
  formatGermanPercent,
  generateBrickLinkXml,
  generateMissingPartsCsv,
  partitionAndSortParts,
} from '../utils/sortingLogic';
import { PartImage } from './PartImage';

interface SetDetailViewProps {
  userSet: UserSet;
  includeSpares: boolean;
  onToggleIncludeSpares: (value: boolean) => void;
  onBack: () => void;
  onAdjustPartQty: (setId: string, partKey: string, delta: number) => void;
}

type DetailFilter = 'all' | 'missing' | 'found' | 'complete';

export const SetDetailView: React.FC<SetDetailViewProps> = ({
  userSet,
  includeSpares,
  onToggleIncludeSpares,
  onBack,
  onAdjustPartQty,
}) => {
  const [filter, setFilter] = useState<DetailFilter>('all');
  const [search, setSearch] = useState('');

  const stats = useMemo(
    () => calculateSetStats(userSet.parts, includeSpares),
    [userSet.parts, includeSpares]
  );

  const tabCounts = useMemo(() => {
    const summary = partitionAndSortParts(
      userSet.parts,
      'all',
      search,
      includeSpares
    );
    return {
      missing: summary.missing.length,
      found: summary.partialFound.length + summary.complete.length,
      complete: summary.complete.length,
    };
  }, [userSet.parts, search, includeSpares]);

  const { missing, partialFound, complete } = useMemo(
    () => partitionAndSortParts(userSet.parts, filter, search, includeSpares),
    [userSet.parts, filter, search, includeSpares]
  );

  const handleDownloadCsv = () => {
    const csv = generateMissingPartsCsv(userSet, includeSpares);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bricksort-${userSet.set_num}-fehlend.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadXml = () => {
    const xml = generateBrickLinkXml(userSet, includeSpares);
    const blob = new Blob([xml], { type: 'application/xml;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bricklink-wanted-${userSet.set_num}.xml`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const renderPartRow = (part: SetPartProgress, isCompletedRow: boolean) => {
    const remaining = Math.max(0, part.needed_qty - part.found_qty);
    return (
      <div
        key={part.key}
        data-testid={`part-row-${part.key}`}
        data-part-status={isCompletedRow ? 'complete' : 'missing'}
        className={`rounded-xl border px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
          isCompletedRow
            ? 'border-slate-200/70 dark:border-slate-800/70 bg-slate-50/70 dark:bg-slate-900/40 opacity-75'
            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121724]'
        }`}
      >
        <div className="flex items-center gap-3.5 min-w-0 flex-1">
          <PartImage
            src={part.part_img_url}
            alt={`${part.name} (${part.color_name})`}
            colorRgb={part.color_rgb}
            size="md"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-medium text-sm sm:text-base text-slate-900 dark:text-white truncate">
                {part.name}
              </h3>
              {part.is_spare ? (
                <span className="text-xs text-amber-600 dark:text-amber-400 font-medium">
                  · Ersatzteil
                </span>
              ) : null}
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-3 h-3 rounded-full border border-black/20 dark:border-white/25 shrink-0"
                  style={{ backgroundColor: `#${part.color_rgb}` }}
                  aria-hidden="true"
                />
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  {part.color_name}
                </span>
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">Design {part.part_num}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">
                Element-ID {part.element_id || '—'}
              </span>
            </div>
          </div>
        </div>

        {/* Status + Manual +/- Controls */}
        <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
          <div className="text-left sm:text-right">
            <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
              {part.found_qty} / {part.needed_qty} gefunden
            </div>
            <div
              className={`text-xs font-medium inline-flex items-center gap-1 ${
                isCompletedRow
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : part.found_qty > 0
                    ? 'text-cyan-600 dark:text-cyan-400'
                    : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {isCompletedRow ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Komplett</span>
                </>
              ) : part.found_qty > 0 ? (
                <span>Teilweise gefunden · {remaining} offen</span>
              ) : (
                <span>{remaining} offen</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onAdjustPartQty(userSet.id, part.key, -1)}
              disabled={part.found_qty <= 0}
              aria-label={`${part.name} (${part.color_name}) um 1 verringern`}
              className="min-h-[44px] min-w-[44px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed inline-flex items-center justify-center transition-colors"
            >
              <Minus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onAdjustPartQty(userSet.id, part.key, 1)}
              disabled={part.found_qty >= part.needed_qty}
              aria-label={`${part.name} (${part.color_name}) um 1 erhöhen`}
              className="min-h-[44px] min-w-[44px] rounded-lg bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950 hover:opacity-90 disabled:opacity-35 disabled:cursor-not-allowed inline-flex items-center justify-center transition-opacity"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Back + Export Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[42px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium inline-flex items-center gap-2 self-start whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Zurück zur Set-Übersicht</span>
        </button>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="min-h-[42px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-cyan-500" />
            <span>Fehlende Teile exportieren (CSV)</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadXml}
            className="min-h-[42px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap"
          >
            <FileCode2 className="w-4 h-4 text-violet-500" />
            <span>BrickLink Wanted List XML</span>
          </button>
        </div>
      </div>

      {/* Set Summary Card */}
      <div className="rgb-border-shell">
        <div className="rounded-[14.5px] bg-white dark:bg-[#111622] p-5 flex flex-col md:flex-row md:items-center gap-6">
          <PartImage
            src={userSet.manual_cover_url || userSet.set_img_url}
            alt={`${userSet.name} Original-Anleitungscover`}
            size="cover-lg"
          />
          <div className="flex-1 min-w-0 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <div className="text-xs font-mono text-cyan-600 dark:text-cyan-400 font-semibold">
                  Haufen #{userSet.priority} · Set {userSet.set_num} · {userSet.year}
                </div>
                <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                  {userSet.name}
                </h1>
              </div>
              <div className="font-mono text-right tabular-nums">
                <div className="text-xl font-bold text-slate-900 dark:text-white">
                  {formatGermanPercent(stats.percentage)} %
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {formatGermanNumber(stats.found)} /{' '}
                  {formatGermanNumber(stats.needed)} Teile ·{' '}
                  {formatGermanNumber(stats.remaining)} offen
                </div>
              </div>
            </div>

            <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full rgb-progress-bar transition-[width] duration-300"
                style={{ width: `${Math.max(stats.found > 0 ? 1.5 : 0, stats.percentage)}%` }}
              />
            </div>

            {/* Official LEGO Building Instructions Download Section */}
            <div className="pt-1 flex flex-wrap items-center gap-2.5">
              {userSet.building_instructions &&
              userSet.building_instructions.length > 0 ? (
                <>
                  <a
                    href={userSet.building_instructions[0].pdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="lego-manual-download-btn"
                    className="min-h-[42px] px-4 rounded-lg bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950 hover:opacity-90 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-opacity"
                  >
                    <BookOpen className="w-4 h-4 shrink-0" />
                    <span>
                      {userSet.building_instructions.length > 1
                        ? 'Anleitung Heft 1 (LEGO PDF)'
                        : 'Anleitung herunterladen (LEGO PDF)'}
                    </span>
                    {userSet.building_instructions[0].fileSize ? (
                      <span className="font-mono text-[11px] opacity-80">
                        · {formatFileSizeMb(userSet.building_instructions[0].fileSize)}
                      </span>
                    ) : null}
                  </a>

                  {userSet.building_instructions.slice(1).map((booklet, idx) => (
                    <a
                      key={booklet.id}
                      href={booklet.pdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-cyan-500 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 text-cyan-500" />
                      <span>
                        {booklet.isExtra
                          ? 'Zusatz-Modell PDF'
                          : `Heft ${idx + 2} PDF`}
                      </span>
                    </a>
                  ))}

                  <a
                    href={getOfficialLegoInstructionsPageUrl(userSet.set_num)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-cyan-600 dark:hover:text-cyan-400 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <span>LEGO.com Set-Seite</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </>
              ) : (
                <a
                  href={getOfficialLegoInstructionsPageUrl(userSet.set_num)}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="lego-manual-download-btn"
                  className="min-h-[42px] px-4 rounded-lg bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950 hover:opacity-90 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-opacity"
                >
                  <BookOpen className="w-4 h-4 shrink-0" />
                  <span>Anleitung auf LEGO.com herunterladen</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Filter Tabs + Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Teile-Filter"
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start"
        >
          {(
            [
              { id: 'all', label: 'Alle' },
              { id: 'missing', label: `Noch fehlend (${tabCounts.missing})` },
              { id: 'found', label: `Gefunden (${tabCounts.found})` },
              { id: 'complete', label: `Komplett (${tabCounts.complete})` },
            ] as Array<{ id: DetailFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={`min-h-[38px] px-3 sm:px-3.5 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                filter === tab.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 flex-1 md:max-w-lg justify-end">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={includeSpares}
              onChange={(e) => onToggleIncludeSpares(e.target.checked)}
              className="w-4 h-4 accent-cyan-500"
            />
            <span>Ersatzteile anzeigen</span>
          </label>

          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Teil, Design-ID, Element-ID oder Farbe..."
              aria-label="Teileliste durchsuchen"
              className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-cyan-500"
            />
          </div>
        </div>
      </div>

      {/* Missing Parts Section (when 'all' or 'missing') */}
      {filter === 'all' || filter === 'missing' ? (
        <section aria-label="Noch fehlende Teile" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Noch fehlend ({missing.length} Positionen)
            </h2>
          </div>

          {missing.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-sm text-slate-500 dark:text-slate-400">
              {search.trim()
                ? 'Keine fehlenden Teile passend zur Suche gefunden.'
                : 'Alle Teile dieses Sets sind komplett sortiert!'}
            </div>
          ) : (
            <div className="space-y-2.5">
              {missing.map((part) => renderPartRow(part, false))}
            </div>
          )}
        </section>
      ) : null}

      {/* Partially Found Parts Section (when 'found') */}
      {filter === 'found' ? (
        <section aria-label="Teilweise gefundene Teile" className="space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="font-display text-base font-semibold text-cyan-700 dark:text-cyan-400">
              Teilweise gefunden ({partialFound.length} Positionen)
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Bereits angescante / gezählte Teile, die noch nicht komplett sind
            </span>
          </div>

          {partialFound.length === 0 && complete.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-sm text-slate-500 dark:text-slate-400">
              {search.trim()
                ? 'Keine gefundenen Teile passend zur Suche entdeckt.'
                : 'Noch keine Teile als gefunden markiert.'}
            </div>
          ) : partialFound.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-4 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Keine teilweise gefundenen Positionen — alle gefundenen Positionen sind bereits komplett.
            </div>
          ) : (
            <div className="space-y-2.5">
              {partialFound.map((part) => renderPartRow(part, false))}
            </div>
          )}
        </section>
      ) : null}

      {/* Completed Parts Section */}
      {filter !== 'missing' && complete.length > 0 ? (
        <section
          aria-label="Bereits komplett"
          className={`space-y-3 ${
            filter === 'all' || filter === 'found'
              ? 'pt-4 border-t border-slate-200 dark:border-slate-800'
              : ''
          }`}
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-emerald-700 dark:text-emerald-400">
              Bereits komplett ({complete.length} Positionen)
            </h2>
          </div>

          <div className="space-y-2">
            {complete.map((part) => renderPartRow(part, true))}
          </div>
        </section>
      ) : null}

      {filter === 'complete' && complete.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-sm text-slate-500 dark:text-slate-400">
          Noch keine komplett abgeschlossenen Teilepositionen vorhanden.
        </div>
      ) : null}
    </div>
  );
};
