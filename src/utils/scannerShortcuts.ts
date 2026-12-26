export type ScannerShortcutAction =
  | { type: 'none' }
  | { type: 'undo' }
  | { type: 'accept' }
  | { type: 'dismiss_surplus' }
  | { type: 'retry' }
  | { type: 'scan' }
  | { type: 'cycle_candidate'; delta: 1 | -1 };

export function resolveScannerShortcut(params: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  repeat: boolean;
  isFormInput: boolean;
  hasScanResult: boolean;
  candidateCount: number;
  hasScanError: boolean;
  hasUndoHistory: boolean;
  canManualScan?: boolean;
  isRerollOpen?: boolean;
  isSelectedSurplus?: boolean;
}): ScannerShortcutAction {
  const {
    key,
    ctrlKey,
    metaKey,
    shiftKey,
    altKey,
    repeat,
    isFormInput,
    hasScanResult,
    candidateCount,
    hasScanError,
    hasUndoHistory,
    canManualScan = false,
    isRerollOpen = false,
    isSelectedSurplus = false,
  } = params;

  if (isFormInput) {
    return { type: 'none' };
  }

  const lowerKey = key.toLowerCase();

  if ((ctrlKey || metaKey) && lowerKey === 'z') {
    return hasUndoHistory ? { type: 'undo' } : { type: 'none' };
  }

  const isRetryModifierFree =
    !ctrlKey && !metaKey && !altKey && (key === 'Escape' || lowerKey === 'r');

  if (hasScanResult) {
    const treatsAsSurplus = candidateCount === 0 || isSelectedSurplus;

    if (
      key === ' ' &&
      !repeat &&
      !ctrlKey &&
      !metaKey &&
      !altKey
    ) {
      return treatsAsSurplus
        ? { type: 'dismiss_surplus' }
        : { type: 'accept' };
    }

    if (
      key === 'Enter' &&
      !repeat &&
      !ctrlKey &&
      !metaKey &&
      !altKey
    ) {
      return treatsAsSurplus ? { type: 'none' } : { type: 'accept' };
    }

    if (
      (key === 'ArrowRight' || key === 'ArrowDown') &&
      !ctrlKey &&
      !metaKey &&
      !altKey
    ) {
      return candidateCount > 1
        ? { type: 'cycle_candidate', delta: 1 }
        : { type: 'none' };
    }

    if (
      (key === 'ArrowLeft' || key === 'ArrowUp') &&
      !ctrlKey &&
      !metaKey &&
      !altKey
    ) {
      return candidateCount > 1
        ? { type: 'cycle_candidate', delta: -1 }
        : { type: 'none' };
    }

    if (isRetryModifierFree) {
      return { type: 'retry' };
    }

    return { type: 'none' };
  }

  // Only allow Space/Esc/R to retry when a recognition error ("kein Stein erkannt") is active
  if (hasScanError) {
    if (
      (key === ' ' && !ctrlKey && !metaKey && !altKey) ||
      isRetryModifierFree
    ) {
      return { type: 'retry' };
    }
  }

  // When scanner is idle/ready (not prompting, not in red scan-error state, not rerolling),
  // Space triggers manual scan directly.
  if (
    key === ' ' &&
    !repeat &&
    !ctrlKey &&
    !metaKey &&
    !altKey &&
    !shiftKey &&
    canManualScan &&
    !isRerollOpen
  ) {
    return { type: 'scan' };
  }

  return { type: 'none' };
}

export function getNextCandidateIndex(
  currentIndex: number,
  candidateCount: number,
  delta: 1 | -1
): number {
  if (candidateCount <= 0) return 0;
  const safeCurrent = Math.max(0, Math.min(candidateCount - 1, currentIndex));
  return (safeCurrent + delta + candidateCount) % candidateCount;
}
