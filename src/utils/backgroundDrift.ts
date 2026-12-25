export interface DriftTrackerState {
  minObservedObjectDiff: number;
  prevObjectDiff: number | null;
  slowStillSamples: number;
  pendingRecalibration: boolean;
  preInterruptionObjectDiff: number | null;
  hadInterruptionAfterDrift: boolean;
  clearStillStartMs: number | null;
}

export interface EvaluateBackgroundDriftInput {
  hasBackground: boolean;
  isLocked: boolean;
  motionDiff: number;
  objectDiff: number;
  motionThreshold: number;
  objectThreshold: number;
  nowMs: number;
}

export interface EvaluateBackgroundDriftResult {
  nextState: DriftTrackerState;
  shouldRecalibrate: boolean;
  status: 'idle' | 'tracking_drift' | 'waiting_clear' | 'recalibrated';
}

const MIN_DRIFT_SAMPLES = 7; // ~2.1s of steady motionless drift at 300ms interval
const STILL_CONFIRM_MS = 900; // ~0.9s confirmation window before recalibrating
const MAX_SLOW_STEP_DELTA = 1.2; // % per 300ms tick; accommodates discrete camera exposure steps while catching sharp drops

export function createInitialDriftState(): DriftTrackerState {
  return {
    minObservedObjectDiff: Number.POSITIVE_INFINITY,
    prevObjectDiff: null,
    slowStillSamples: 0,
    pendingRecalibration: false,
    preInterruptionObjectDiff: null,
    hadInterruptionAfterDrift: false,
    clearStillStartMs: null,
  };
}

/**
 * Tracks slow ambient-lighting / auto-exposure drift on a calibrated empty table.
 * When objectDiff slowly & steadily climbs without physical motion or sudden brick placement,
 * waits until the table is clear and still, then signals `shouldRecalibrate: true`.
 */
export function evaluateBackgroundDrift(
  state: DriftTrackerState,
  input: EvaluateBackgroundDriftInput
): EvaluateBackgroundDriftResult {
  if (!input.hasBackground) {
    return {
      nextState: createInitialDriftState(),
      shouldRecalibrate: false,
      status: 'idle',
    };
  }

  const stillMotionLimit = Math.max(0.4, input.motionThreshold * 0.65);
  const driftTriggerDelta = Math.max(0.5, input.objectThreshold * 0.16);
  const isMoving = input.motionDiff >= stillMotionLimit;

  // Track lowest observed baseline while table is calm
  let nextMin = state.minObservedObjectDiff;
  if (!isMoving && !input.isLocked && input.objectDiff < nextMin) {
    nextMin = input.objectDiff;
  }
  const effectiveMin = Number.isFinite(nextMin) ? nextMin : input.objectDiff;

  // If scanner is locked on a result/error OR physical motion is occurring,
  // table is NOT clear/still -> pause confirmation timer and record interruption if drifting.
  if (input.isLocked || isMoving) {
    return {
      nextState: {
        ...state,
        minObservedObjectDiff: nextMin,
        prevObjectDiff: input.objectDiff,
        slowStillSamples: 0,
        clearStillStartMs: null,
        hadInterruptionAfterDrift:
          state.pendingRecalibration || state.hadInterruptionAfterDrift,
        preInterruptionObjectDiff:
          state.pendingRecalibration && state.preInterruptionObjectDiff === null
            ? (state.prevObjectDiff ?? input.objectDiff)
            : state.preInterruptionObjectDiff,
      },
      shouldRecalibrate: false,
      status: state.pendingRecalibration ? 'waiting_clear' : 'idle',
    };
  }

  const stepDelta =
    state.prevObjectDiff !== null ? input.objectDiff - state.prevObjectDiff : 0;
  const netIncreaseFromMin = input.objectDiff - effectiveMin;
  const isSuddenJump = Math.abs(stepDelta) > MAX_SLOW_STEP_DELTA;

  // If drift was detected:
  // - If NO hand/brick interruption occurred yet and step deltas remain slow/tiny,
  //   the table is ALREADY empty (just continuing slow drift), so confirm stillness and recalibrate.
  // - If a brick/hand DID interrupt after drift started, wait until objectDiff drops back
  //   below objectThreshold AND near the drifted baseline before starting the stillness timer.
  if (state.pendingRecalibration) {
    if (isSuddenJump) {
      return {
        nextState: {
          ...state,
          minObservedObjectDiff: nextMin,
          prevObjectDiff: input.objectDiff,
          clearStillStartMs: null,
          hadInterruptionAfterDrift: true,
          preInterruptionObjectDiff:
            state.preInterruptionObjectDiff ??
            (state.prevObjectDiff ?? effectiveMin),
        },
        shouldRecalibrate: false,
        status: 'waiting_clear',
      };
    }

    const baselineRef =
      state.preInterruptionObjectDiff ?? (state.prevObjectDiff ?? effectiveMin);

    const isScreenClear = state.hadInterruptionAfterDrift
      ? input.objectDiff < input.objectThreshold &&
        input.objectDiff <= baselineRef + 0.8
      : input.objectDiff <= Math.max(input.objectThreshold * 1.4, baselineRef + 2.0);

    if (!isScreenClear) {
      return {
        nextState: {
          ...state,
          minObservedObjectDiff: nextMin,
          prevObjectDiff: input.objectDiff,
          clearStillStartMs: null,
        },
        shouldRecalibrate: false,
        status: 'waiting_clear',
      };
    }

    const stillStart = state.clearStillStartMs ?? input.nowMs;
    if (input.nowMs - stillStart >= STILL_CONFIRM_MS) {
      return {
        nextState: createInitialDriftState(),
        shouldRecalibrate: true,
        status: 'recalibrated',
      };
    }

    return {
      nextState: {
        ...state,
        minObservedObjectDiff: nextMin,
        prevObjectDiff: input.objectDiff,
        clearStillStartMs: stillStart,
      },
      shouldRecalibrate: false,
      status: 'waiting_clear',
    };
  }

  // Otherwise check for slow, steady upward drift while empty/still
  const isSlowUpwardDrift =
    !isSuddenJump &&
    input.objectDiff < input.objectThreshold &&
    netIncreaseFromMin >= driftTriggerDelta &&
    stepDelta >= -0.08;

  if (isSlowUpwardDrift) {
    const nextSamples = state.slowStillSamples + 1;
    if (nextSamples >= MIN_DRIFT_SAMPLES) {
      return {
        nextState: {
          ...state,
          minObservedObjectDiff: nextMin,
          prevObjectDiff: input.objectDiff,
          slowStillSamples: nextSamples,
          pendingRecalibration: true,
          preInterruptionObjectDiff: input.objectDiff,
          hadInterruptionAfterDrift: false,
          clearStillStartMs: input.nowMs,
        },
        shouldRecalibrate: false,
        status: 'waiting_clear',
      };
    }

    return {
      nextState: {
        ...state,
        minObservedObjectDiff: nextMin,
        prevObjectDiff: input.objectDiff,
        slowStillSamples: nextSamples,
      },
      shouldRecalibrate: false,
      status: 'tracking_drift',
    };
  }

  return {
    nextState: {
      ...state,
      minObservedObjectDiff: nextMin,
      prevObjectDiff: input.objectDiff,
      slowStillSamples: isSuddenJump ? 0 : Math.max(0, state.slowStillSamples - 1),
    },
    shouldRecalibrate: false,
    status: 'idle',
  };
}

export const AUTO_SCAN_RAPID_WINDOW_MS = 18_000;
export const AUTO_SCAN_RAPID_THRESHOLD = 3;
export const AUTO_SCAN_COOLDOWN_MS = 5_000;

export interface AutoScanGuardState {
  unacceptedAutoScanTimestamps: number[];
  cooldownUntilMs: number;
}

export function createInitialAutoScanGuardState(): AutoScanGuardState {
  return {
    unacceptedAutoScanTimestamps: [],
    cooldownUntilMs: 0,
  };
}

/**
 * Records an automatic scan outcome. When `AUTO_SCAN_RAPID_THRESHOLD` (3) unaccepted
 * auto-scans happen within `AUTO_SCAN_RAPID_WINDOW_MS` (18s) — e.g. camera bumped/slipped
 * causing repeated empty triggers — signals `shouldRecalibrateAndPause: true` with a 5s cooldown.
 */
export function recordAutoScanOutcome(
  state: AutoScanGuardState,
  params: {
    source: 'auto' | 'manual';
    outcome: 'accepted' | 'unaccepted';
    nowMs: number;
  }
): {
  nextState: AutoScanGuardState;
  shouldRecalibrateAndPause: boolean;
} {
  if (params.outcome === 'accepted') {
    return {
      nextState: {
        unacceptedAutoScanTimestamps: [],
        cooldownUntilMs: 0,
      },
      shouldRecalibrateAndPause: false,
    };
  }

  if (params.source !== 'auto') {
    return {
      nextState: state,
      shouldRecalibrateAndPause: false,
    };
  }

  const cutoff = params.nowMs - AUTO_SCAN_RAPID_WINDOW_MS;
  const recent = [
    ...state.unacceptedAutoScanTimestamps.filter((ts) => ts >= cutoff),
    params.nowMs,
  ];

  if (recent.length >= AUTO_SCAN_RAPID_THRESHOLD) {
    return {
      nextState: {
        unacceptedAutoScanTimestamps: [],
        cooldownUntilMs: params.nowMs + AUTO_SCAN_COOLDOWN_MS,
      },
      shouldRecalibrateAndPause: true,
    };
  }

  return {
    nextState: {
      ...state,
      unacceptedAutoScanTimestamps: recent,
    },
    shouldRecalibrateAndPause: false,
  };
}

export function getAutoScanCooldownRemainingMs(
  state: AutoScanGuardState,
  nowMs: number
): number {
  return Math.max(0, state.cooldownUntilMs - nowMs);
}

export const POST_ACCEPT_MIN_DELAY_MS = 900;
export const SAME_BRICK_CHANGE_MIN_DIFF = 1.6;

export interface PostAcceptGuardState {
  active: boolean;
  acceptedAtMs: number;
  acceptedFrame: Uint8ClampedArray | null;
}

export function createInactivePostAcceptGuard(): PostAcceptGuardState {
  return {
    active: false,
    acceptedAtMs: 0,
    acceptedFrame: null,
  };
}

export function createActivePostAcceptGuard(
  acceptedFrame: Uint8ClampedArray | null,
  nowMs: number
): PostAcceptGuardState {
  return {
    active: true,
    acceptedAtMs: nowMs,
    acceptedFrame: acceptedFrame ? new Uint8ClampedArray(acceptedFrame) : null,
  };
}

/**
 * Prevents Auto-Scan from immediately re-scanning the exact same brick that was just accepted
 * while it is still lying at a similar position on the table.
 * Unlocks once the minimum delay has passed AND either:
 * - the table became empty (`objectDiff < objectThreshold` while calm), OR
 * - a hand swap left a noticeably different frame (`diffVsAccepted >= changeThreshold` while still).
 */
export function evaluatePostAcceptGuard(
  state: PostAcceptGuardState,
  input: {
    motionDiff: number;
    objectDiff: number;
    diffVsAccepted: number;
    motionThreshold: number;
    objectThreshold: number;
    nowMs: number;
  }
): {
  nextState: PostAcceptGuardState;
  isBlocked: boolean;
} {
  if (!state.active) {
    return { nextState: state, isBlocked: false };
  }

  if (input.nowMs - state.acceptedAtMs < POST_ACCEPT_MIN_DELAY_MS) {
    return { nextState: state, isBlocked: true };
  }

  const calmLimit = Math.max(0.5, input.motionThreshold * 0.85);
  const isMoving = input.motionDiff >= calmLimit;
  if (isMoving) {
    return { nextState: state, isBlocked: true };
  }

  const isTableEmpty = input.objectDiff < input.objectThreshold;
  if (isTableEmpty) {
    return {
      nextState: createInactivePostAcceptGuard(),
      isBlocked: false,
    };
  }

  if (state.acceptedFrame) {
    const changeThreshold = Math.max(
      SAME_BRICK_CHANGE_MIN_DIFF,
      input.objectThreshold * 0.35
    );
    if (input.diffVsAccepted >= changeThreshold) {
      return {
        nextState: createInactivePostAcceptGuard(),
        isBlocked: false,
      };
    }
  }

  return { nextState: state, isBlocked: true };
}
