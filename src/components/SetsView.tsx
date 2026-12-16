import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  GripVertical,
  Loader2,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type { UserSet } from '../types/bricks';
import {
  calculateSetStats,
  formatGermanNumber,
  formatGermanPercent,
} from '../utils/sortingLogic';
import { PartImage } from './PartImage';

interface SetsViewProps {
  sets: UserSet[];
  includeSpares: boolean;
  isAddingSet: boolean;
  addSetError: string | null;
  addSetSuccess: string | null;
  onAddSet: (rawSetNumber: string) => Promise<void>;
  onOpenSetDetail: (setId: string) => void;
  onMoveSetPriority: (setId: string, direction: 'up' | 'down' | number) => void;
  onToggleSetActive: (setId: string) => void;
  onDeleteSet: (setId: string) => void;
}

const POPULAR_SET_EXAMPLES = ['7744', '10295', '31120', '21325'];

export const SetsView: React.FC<SetsViewProps> = ({
  sets,
  includeSpares,
  isAddingSet,
  addSetError,
  addSetSuccess,
  onAddSet,
  onOpenSetDetail,
  onMoveSetPriority,
  onToggleSetActive,
  onDeleteSet,
}) => {
  const [setInput, setSetInput] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);

  const sortedSets = [...sets].sort((a, b) => a.priority - b.priority);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!setInput.trim() || isAddingSet) return;
    await onAddSet(setInput);
    setSetInput('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Sets &amp; Haufen-Priorisierung
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Reihenfolge #1, #2, #3 bestimmt, welches aktive Set beim Sortieren zuerst aufgefüllt wird. Klicke auf ein Set für die Teileliste.
          </p>
        </div>
      </div>

      {/* Add Set Form */}
      <div className="rgb-border-shell">
        <div className="rounded-[14.5px] bg-white dark:bg-[#111622] p-4 sm:p-5 space-y-3">
          <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <label htmlFor="rebrickable-set-input" className="sr-only">
                LEGO Set-Nummer eingeben
              </label>
              <input
                id="rebrickable-set-input"
                type="text"
                value={setInput}
                onChange={(e) => setSetInput(e.target.value)}
                placeholder="Set-Nummer suchen & laden (z. B. 7744 oder 10295-1)"
                className="w-full h-11 pl-10 pr-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-cyan-500"
              />
            </div>
            <button
              type="submit"
              disabled={isAddingSet || !setInput.trim()}
              className="min-h-[44px] px-5 rounded-lg bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950 font-semibold text-sm hover:opacity-90 disabled:opacity-50 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-opacity"
            >
              {isAddingSet ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Lade von Rebrickable...</span>
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  <span>Set hinzufügen</span>
                </>
              )}
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Schnell-Auswahl:</span>
            {POPULAR_SET_EXAMPLES.map((num) => (
              <button
                key={num}
                type="button"
                onClick={() => setSetInput(num)}
                className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-slate-700 dark:text-slate-300 hover:border-cyan-500 transition-colors"
              >
                {num}
              </button>
            ))}
            <span className="ml-auto text-slate-400 dark:text-slate-500">
              Ohne Bindestrich wird automatisch „-1“ angehängt
            </span>
          </div>

          {addSetError ? (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-sm text-rose-700 dark:text-rose-300"
            >
              {addSetError}
            </div>
          ) : null}

          {addSetSuccess ? (
            <div
              role="status"
              className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 text-sm text-emerald-700 dark:text-emerald-300"
            >
              {addSetSuccess}
            </div>
          ) : null}
        </div>
      </div>

      {/* Sets Priority List */}
      {sortedSets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center space-y-2">
          <p className="font-display text-lg font-semibold text-slate-800 dark:text-slate-200">
            Noch keine Sets in diesem Profil
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Gib oben eine LEGO Set-Nummer (z. B. 7744) ein, um die komplette Teileliste zu laden.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {sortedSets.map((set, index) => {
            const stats = calculateSetStats(set.parts, includeSpares);
            return (
              <div
                key={set.id}
                draggable
                onDragStart={() => setDraggedId(set.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (draggedId && draggedId !== set.id) {
                    onMoveSetPriority(draggedId, index);
                  }
                  setDraggedId(null);
                }}
                data-testid={`set-card-${set.set_num}`}
                className={`rounded-2xl border transition-all bg-white dark:bg-[#111622] p-4 sm:p-5 ${
                  set.active
                    ? 'border-slate-200 dark:border-slate-800'
                    : 'border-slate-200/60 dark:border-slate-800/50 opacity-65'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center gap-4">
                  {/* Left: Priority + Drag + Thumbnail + Info */}
                  <div className="flex items-center gap-3.5 flex-1 min-w-0">
                    <div
                      className="hidden sm:flex items-center text-slate-400 cursor-grab active:cursor-grabbing"
                      title="Zum Sortieren ziehen"
                      aria-hidden="true"
                    >
                      <GripVertical className="w-5 h-5" />
                    </div>

                    <div className="w-11 h-11 rounded-xl bg-slate-900 dark:bg-cyan-500/15 border border-slate-800 dark:border-cyan-500/30 text-white dark:text-cyan-300 font-mono font-bold text-sm flex items-center justify-center shrink-0">
                      #{set.priority}
                    </div>

                    <PartImage
                      src={set.manual_cover_url || set.set_img_url}
                      alt={`${set.name} Anleitungscover`}
                      size="cover"
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono">
                        <span>{set.set_num}</span>
                        <span aria-hidden="true">·</span>
                        <span>{set.year}</span>
                        <span aria-hidden="true">·</span>
                        <span>{set.active ? 'Aktiv' : 'Pausiert'}</span>
                      </div>

                      <button
                        type="button"
                        onClick={() => onOpenSetDetail(set.id)}
                        className="mt-0.5 text-left font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors truncate block max-w-full"
                      >
                        {set.name}
                      </button>

                      {/* Progress Bar */}
                      <div className="mt-2 flex items-center gap-3">
                        <div className="flex-1 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full rgb-progress-bar transition-[width] duration-300"
                            style={{
                              width: `${Math.max(
                                stats.found > 0 ? 1.5 : 0,
                                stats.percentage
                              )}%`,
                            }}
                          />
                        </div>
                        <span className="font-mono text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {formatGermanPercent(stats.percentage)} % (
                          {formatGermanNumber(stats.found)} /{' '}
                          {formatGermanNumber(stats.needed)})
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Right: Priority Controls, Active Switch, Open Detail, Delete */}
                  <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onMoveSetPriority(set.id, 'up')}
                      disabled={index === 0}
                      aria-label={`Priorität von ${set.name} erhöhen`}
                      title="Priorität hoch"
                      className="min-h-[40px] min-w-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 inline-flex items-center justify-center"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onMoveSetPriority(set.id, 'down')}
                      disabled={index === sortedSets.length - 1}
                      aria-label={`Priorität von ${set.name} senken`}
                      title="Priorität runter"
                      className="min-h-[40px] min-w-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 inline-flex items-center justify-center"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleSetActive(set.id)}
                      className={`min-h-[40px] px-3 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
                        set.active
                          ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {set.active ? 'Aktiv' : 'Pausiert'}
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenSetDetail(set.id)}
                      className="min-h-[40px] px-3.5 rounded-lg bg-slate-900 text-white dark:bg-white/10 dark:text-white hover:opacity-90 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <span>Teileliste</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>

                    {confirmDeleteId === set.id ? (
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteSet(set.id);
                          setConfirmDeleteId(null);
                        }}
                        className="min-h-[40px] px-3 rounded-lg bg-rose-600 text-white text-xs font-medium whitespace-nowrap"
                      >
                        Entfernen?
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Set ${set.name} entfernen`}
                        onClick={() => setConfirmDeleteId(set.id)}
                        className="min-h-[40px] min-w-[40px] rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center justify-center"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
