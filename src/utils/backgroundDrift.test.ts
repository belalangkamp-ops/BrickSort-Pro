import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_SCAN_COOLDOWN_MS,
  createActivePostAcceptGuard,
  createInitialAutoScanGuardState,
  createInitialDriftState,
  evaluateBackgroundDrift,
  evaluatePostAcceptGuard,
  getAutoScanCooldownRemainingMs,
  POST_ACCEPT_MIN_DELAY_MS,
  recordAutoScanOutcome,
} from './backgroundDrift';

test('auto-recalibrates when objectDiff creeps up slowly and steadily with zero motion', () => {
  let state = createInitialDriftState();
  let t = 1000;

  // Initial calibrated baseline (~0.1%)
  for (let i = 0; i < 3; i++) {
    const res = evaluateBackgroundDrift(state, {
      hasBackground: true,
      isLocked: false,
      motionDiff: 0.1,
      objectDiff: 0.1,
      motionThreshold: 1.8,
      objectThreshold: 4.5,
      nowMs: t,
    });
    assert.equal(res.shouldRecalibrate, false);
    state = res.nextState;
    t += 300;
  }

  // Simulate very slow ambient lighting drift (+0.12% every 300ms)
  let recalibrated = false;
  let obj = 0.25;
  for (let i = 0; i < 20; i++) {
    obj = Math.min(2.6, obj + 0.12);
    const res = evaluateBackgroundDrift(state, {
      hasBackground: true,
      isLocked: false,
      motionDiff: 0.15,
      objectDiff: obj,
      motionThreshold: 1.8,
      objectThreshold: 4.5,
      nowMs: t,
    });
    state = res.nextState;
    t += 300;
    if (res.shouldRecalibrate) {
      recalibrated = true;
      break;
    }
  }

  assert.equal(recalibrated, true);
});

test('does NOT auto-recalibrate on normal tiny table noise', () => {
  let state = createInitialDriftState();
  let t = 0;
  for (let i = 0; i < 40; i++) {
    const noise = i % 2 === 0 ? 0.15 : 0.28;
    const res = evaluateBackgroundDrift(state, {
      hasBackground: true,
      isLocked: false,
      motionDiff: 0.1,
      objectDiff: noise,
      motionThreshold: 1.8,
      objectThreshold: 4.5,
      nowMs: t,
    });
    assert.equal(res.shouldRecalibrate, false);
    state = res.nextState;
    t += 300;
  }
});

test('waits until brick/motion clears before auto-recalibrating after slow drift started', () => {
  let state = createInitialDriftState();
  let t = 0;

  // Baseline 0.1%
  state = evaluateBackgroundDrift(state, {
    hasBackground: true,
    isLocked: false,
    motionDiff: 0.1,
    objectDiff: 0.1,
    motionThreshold: 1.8,
    objectThreshold: 4.5,
    nowMs: t,
  }).nextState;
  t += 300;

  // Slow drift up to ~1.4% triggers pendingRecalibration (before 900ms confirm window expires)
  let obj = 0.8;
  for (let i = 0; i < 8; i++) {
    obj += 0.08;
    const res = evaluateBackgroundDrift(state, {
      hasBackground: true,
      isLocked: false,
      motionDiff: 0.1,
      objectDiff: obj,
      motionThreshold: 1.8,
      objectThreshold: 4.5,
      nowMs: t,
    });
    state = res.nextState;
    t += 300;
  }
  assert.equal(state.pendingRecalibration, true);

  // Hand places brick on screen -> objectDiff jumps to 9.5%, scanner locked
  for (let i = 0; i < 8; i++) {
    const res = evaluateBackgroundDrift(state, {
      hasBackground: true,
      isLocked: i >= 2,
      motionDiff: i < 2 ? 4.2 : 0.1,
      objectDiff: 9.5,
      motionThreshold: 1.8,
      objectThreshold: 4.5,
      nowMs: t,
    });
    assert.equal(res.shouldRecalibrate, false);
    state = res.nextState;
    t += 300;
  }

  // User picks brick up and removes hand -> objectDiff settles back to drifted ~1.7%
  let recalibratedAfterClear = false;
  for (let i = 0; i < 12; i++) {
    const res = evaluateBackgroundDrift(state, {
      hasBackground: true,
      isLocked: false,
      motionDiff: i < 2 ? 3.5 : 0.12,
      objectDiff: i < 2 ? 5.2 : 1.7,
      motionThreshold: 1.8,
      objectThreshold: 4.5,
      nowMs: t,
    });
    state = res.nextState;
    t += 300;
    if (res.shouldRecalibrate) {
      recalibratedAfterClear = true;
      break;
    }
  }

  assert.equal(recalibratedAfterClear, true);
});

test('uninterrupted slow drift still recalibrates even if it continues climbing past objectThreshold during confirmation', () => {
  let state = createInitialDriftState();
  let t = 0;

  state = evaluateBackgroundDrift(state, {
    hasBackground: true,
    isLocked: false,
    motionDiff: 0.1,
    objectDiff: 0.1,
    motionThreshold: 1.8,
    objectThreshold: 4.5,
    nowMs: t,
  }).nextState;
  t += 300;

  let recalibrated = false;
  let obj = 0.4;
  for (let i = 0; i < 20; i++) {
    obj += 0.35; // steady slow drift continuing past 4.5%
    const res = evaluateBackgroundDrift(state, {
      hasBackground: true,
      isLocked: false,
      motionDiff: 0.05,
      objectDiff: obj,
      motionThreshold: 1.8,
      objectThreshold: 4.5,
      nowMs: t,
    });
    state = res.nextState;
    t += 300;
    if (res.shouldRecalibrate) {
      recalibrated = true;
      break;
    }
  }

  assert.equal(recalibrated, true);
});

test('auto-scan rapid loop guard triggers recalibration + 5s cooldown after 3 rapid unaccepted auto-scans', () => {
  let guard = createInitialAutoScanGuardState();

  // Manual scans never trip the auto-scan loop guard
  for (let i = 0; i < 4; i++) {
    const res = recordAutoScanOutcome(guard, {
      source: 'manual',
      outcome: 'unaccepted',
      nowMs: 1000 + i * 500,
    });
    assert.equal(res.shouldRecalibrateAndPause, false);
    guard = res.nextState;
  }

  // 1st and 2nd rapid auto-scans without acceptance do not pause yet
  let step = recordAutoScanOutcome(guard, {
    source: 'auto',
    outcome: 'unaccepted',
    nowMs: 5000,
  });
  assert.equal(step.shouldRecalibrateAndPause, false);
  guard = step.nextState;

  step = recordAutoScanOutcome(guard, {
    source: 'auto',
    outcome: 'unaccepted',
    nowMs: 6500,
  });
  assert.equal(step.shouldRecalibrateAndPause, false);
  guard = step.nextState;

  // 3rd rapid unaccepted auto-scan triggers recalibrate + 5s delay
  step = recordAutoScanOutcome(guard, {
    source: 'auto',
    outcome: 'unaccepted',
    nowMs: 8000,
  });
  assert.equal(step.shouldRecalibrateAndPause, true);
  guard = step.nextState;
  assert.equal(getAutoScanCooldownRemainingMs(guard, 8000), AUTO_SCAN_COOLDOWN_MS);
  assert.equal(getAutoScanCooldownRemainingMs(guard, 12999), 1);
  assert.equal(getAutoScanCooldownRemainingMs(guard, 13000), 0);

  // Accepted matches reset the unaccepted counter so normal sorting never trips guard
  for (let i = 0; i < 5; i++) {
    const s = recordAutoScanOutcome(guard, {
      source: 'auto',
      outcome: 'accepted',
      nowMs: 14000 + i * 1000,
    });
    assert.equal(s.shouldRecalibrateAndPause, false);
    guard = s.nextState;
  }
});

test('post-accept guard blocks re-scanning while the same brick remains in a similar spot, then unlocks once removed or swapped', () => {
  const frame = new Uint8ClampedArray(64).fill(100);
  let guard = createActivePostAcceptGuard(frame, 1000);

  // Immediately after Enter while brick is still there -> blocked even after min delay
  for (const nowMs of [1200, 1000 + POST_ACCEPT_MIN_DELAY_MS + 500, 10000]) {
    const res = evaluatePostAcceptGuard(guard, {
      motionDiff: 0.1,
      objectDiff: 9.0, // brick still visible against empty table!
      diffVsAccepted: 0.25, // tiny flicker, same brick in same spot
      motionThreshold: 1.8,
      objectThreshold: 4.5,
      nowMs,
    });
    assert.equal(res.isBlocked, true);
    guard = res.nextState;
  }

  // Once brick is removed (objectDiff drops below objectThreshold, calm) -> unlocks!
  const cleared = evaluatePostAcceptGuard(guard, {
    motionDiff: 0.15,
    objectDiff: 0.3,
    diffVsAccepted: 8.5,
    motionThreshold: 1.8,
    objectThreshold: 4.5,
    nowMs: 10500,
  });
  assert.equal(cleared.isBlocked, false);
  assert.equal(cleared.nextState.active, false);

  // Also test direct brick swap: if brick is noticeably different after hand leaves, unlocks
  let swapGuard = createActivePostAcceptGuard(frame, 20000);
  const swapped = evaluatePostAcceptGuard(swapGuard, {
    motionDiff: 0.2,
    objectDiff: 8.0,
    diffVsAccepted: 4.2,
    motionThreshold: 1.8,
    objectThreshold: 4.5,
    nowMs: 20000 + POST_ACCEPT_MIN_DELAY_MS + 100,
  });
  assert.equal(swapped.isBlocked, false);
  assert.equal(swapped.nextState.active, false);
});
