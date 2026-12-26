import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getNextCandidateIndex,
  resolveScannerShortcut,
} from './scannerShortcuts';

const BASE = {
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  repeat: false,
  isFormInput: false,
  hasScanResult: false,
  candidateCount: 0,
  hasScanError: false,
  hasUndoHistory: false,
};

test('arrow keys cycle through likelihood-ordered color candidates when >1 candidate exists', () => {
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: 'ArrowRight',
      hasScanResult: true,
      candidateCount: 5,
    }),
    { type: 'cycle_candidate', delta: 1 }
  );
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: 'ArrowDown',
      hasScanResult: true,
      candidateCount: 5,
    }),
    { type: 'cycle_candidate', delta: 1 }
  );
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: 'ArrowLeft',
      hasScanResult: true,
      candidateCount: 5,
    }),
    { type: 'cycle_candidate', delta: -1 }
  );
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: 'ArrowUp',
      hasScanResult: true,
      candidateCount: 5,
    }),
    { type: 'cycle_candidate', delta: -1 }
  );

  // Wrapping index math: 0 -> 1 (2nd most likely), 4 -> 0, 0 - 1 -> 4
  assert.equal(getNextCandidateIndex(0, 5, 1), 1);
  assert.equal(getNextCandidateIndex(1, 5, 1), 2);
  assert.equal(getNextCandidateIndex(4, 5, 1), 0);
  assert.equal(getNextCandidateIndex(0, 5, -1), 4);
  assert.equal(getNextCandidateIndex(2, 5, -1), 1);

  // Only 1 candidate -> no cycling
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: 'ArrowRight',
      hasScanResult: true,
      candidateCount: 1,
    }),
    { type: 'none' }
  );
});

test('Escape and R trigger retry on scanResult or scanError, while Alt is ignored', () => {
  for (const key of ['Escape', 'r', 'R']) {
    assert.deepEqual(
      resolveScannerShortcut({
        ...BASE,
        key,
        hasScanResult: true,
        candidateCount: 2,
      }),
      { type: 'retry' }
    );
    assert.deepEqual(
      resolveScannerShortcut({
        ...BASE,
        key,
        hasScanResult: false,
        hasScanError: true,
      }),
      { type: 'retry' }
    );
  }

  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: 'Alt',
      hasScanResult: true,
      candidateCount: 2,
    }),
    { type: 'none' }
  );
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: 'Alt',
      hasScanResult: true,
      candidateCount: 0,
    }),
    { type: 'none' }
  );
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: 'Alt',
      hasScanResult: false,
      hasScanError: true,
    }),
    { type: 'none' }
  );
});

test('Space retries on error, accepts on candidates, and triggers manual scan only in ready standard mode', () => {
  // Camera inactive / not ready -> Space does nothing
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: ' ',
      hasScanResult: false,
      hasScanError: false,
      canManualScan: false,
    }),
    { type: 'none' }
  );

  // Camera ready, no prompt, no error, no reroll -> Space triggers manual scan!
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: ' ',
      hasScanResult: false,
      hasScanError: false,
      canManualScan: true,
      isRerollOpen: false,
    }),
    { type: 'scan' }
  );

  // Reroll panel open -> Space must NOT trigger manual scan
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: ' ',
      hasScanResult: false,
      hasScanError: false,
      canManualScan: true,
      isRerollOpen: true,
    }),
    { type: 'none' }
  );

  // No brick recognized / scan error -> Space retries instead of scanning blindly
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: ' ',
      hasScanResult: false,
      hasScanError: true,
      canManualScan: true,
    }),
    { type: 'retry' }
  );

  // Candidates present -> Space accepts (unless repeat)!
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: ' ',
      hasScanResult: true,
      candidateCount: 2,
      canManualScan: false,
    }),
    { type: 'accept' }
  );
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: 'Enter',
      repeat: true,
      hasScanResult: true,
      candidateCount: 2,
    }),
    { type: 'none' }
  );

  // Surplus (0 candidates) -> Space dismisses/continues (unless repeat), Esc/R retry
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: ' ',
      hasScanResult: true,
      candidateCount: 0,
    }),
    { type: 'dismiss_surplus' }
  );
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: ' ',
      repeat: true,
      hasScanResult: true,
      candidateCount: 0,
    }),
    { type: 'none' }
  );

  // Completed color manually selected among multiple candidates -> Space continues surplus,
  // Enter does not book, ArrowRight still cycles back to open colors
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: ' ',
      hasScanResult: true,
      candidateCount: 3,
      isSelectedSurplus: true,
    }),
    { type: 'dismiss_surplus' }
  );
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: 'Enter',
      hasScanResult: true,
      candidateCount: 3,
      isSelectedSurplus: true,
    }),
    { type: 'none' }
  );
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: 'ArrowRight',
      hasScanResult: true,
      candidateCount: 3,
      isSelectedSurplus: true,
    }),
    { type: 'cycle_candidate', delta: 1 }
  );
});

test('shortcuts are ignored inside form inputs', () => {
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: ' ',
      isFormInput: true,
      hasScanError: true,
    }),
    { type: 'none' }
  );
  assert.deepEqual(
    resolveScannerShortcut({
      ...BASE,
      key: 'ArrowRight',
      isFormInput: true,
      hasScanResult: true,
      candidateCount: 3,
    }),
    { type: 'none' }
  );
});
