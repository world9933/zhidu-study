export const DEFAULT_FOCUS_MINUTES = 25;
export const MIN_FOCUS_MINUTES = 5;
export const MAX_FOCUS_MINUTES = 120;
export const FOCUS_MINUTE_STEP = 5;
const LEGACY_MIN_FOCUS_MINUTES = 1;

export type FocusCountdownStatus = "idle" | "running" | "paused" | "finished";

/** Only transitions are stored. A running timer derives its display from endAt. */
export type FocusCountdownState = {
  version: 1;
  status: FocusCountdownStatus;
  durationMinutes: number;
  remainingMs: number;
  endAt: number | null;
  runId: string | null;
  soundEnabled: boolean;
};

export type FocusCountdownAction =
  | { type: "start"; runId: string }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "reset" }
  | { type: "duration"; minutes: number }
  | { type: "sound"; enabled: boolean };

export function normalizeFocusMinutes(minutes: number): number {
  return Number.isFinite(minutes)
    ? Math.min(MAX_FOCUS_MINUTES, Math.max(MIN_FOCUS_MINUTES, Math.round(minutes / FOCUS_MINUTE_STEP) * FOCUS_MINUTE_STEP))
    : DEFAULT_FOCUS_MINUTES;
}

export function createFocusCountdownState(minutes = DEFAULT_FOCUS_MINUTES, soundEnabled = true): FocusCountdownState {
  const durationMinutes = normalizeFocusMinutes(minutes);
  return { version: 1, status: "idle", durationMinutes, remainingMs: durationMinutes * 60_000, endAt: null, runId: null, soundEnabled };
}

export function focusCountdownStorageKey(scopeKey?: string): string | undefined {
  return scopeKey ? `zhidu-focus-countdown-v1:${scopeKey}` : undefined;
}

export function focusCountdownRemainingMs(state: FocusCountdownState, now: number): number {
  const remaining = state.status === "running" ? (state.endAt ?? now) - now : state.remainingMs;
  return Math.max(0, Math.min(state.durationMinutes * 60_000, remaining));
}

export function focusCountdownRemainingSeconds(state: FocusCountdownState, now: number): number {
  return Math.ceil(focusCountdownRemainingMs(state, now) / 1000);
}

export function finishFocusCountdownIfDue(state: FocusCountdownState, now: number): FocusCountdownState {
  return state.status === "running" && focusCountdownRemainingMs(state, now) === 0
    ? { ...state, status: "finished", remainingMs: 0, endAt: null }
    : state;
}

export function transitionFocusCountdown(state: FocusCountdownState, action: FocusCountdownAction, now: number): FocusCountdownState {
  switch (action.type) {
    case "start":
      return state.status === "idle" || state.status === "finished"
        ? { ...state, status: "running", remainingMs: state.durationMinutes * 60_000, endAt: now + state.durationMinutes * 60_000, runId: action.runId }
        : state;
    case "pause": {
      if (state.status !== "running") return state;
      const remainingMs = focusCountdownRemainingMs(state, now);
      return { ...state, status: remainingMs > 0 ? "paused" : "finished", remainingMs, endAt: null };
    }
    case "resume":
      return state.status === "paused"
        ? { ...state, status: "running", endAt: now + state.remainingMs }
        : state;
    case "reset":
      // Historical rounds may fall between the new five-minute steps. Reset
      // preserves their selected duration; only an explicit edit uses new steps.
      return { ...state, status: "idle", remainingMs: state.durationMinutes * 60_000, endAt: null, runId: null };
    case "duration":
      return state.status === "idle" ? createFocusCountdownState(action.minutes, state.soundEnabled) : state;
    case "sound":
      return state.soundEnabled === action.enabled ? state : { ...state, soundEnabled: action.enabled };
  }
}

export function parseFocusCountdownState(raw: string | null): FocusCountdownState | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<FocusCountdownState>;
    if (!value || value.version !== 1 || !Number.isInteger(value.durationMinutes)
      || value.durationMinutes! < LEGACY_MIN_FOCUS_MINUTES || value.durationMinutes! > MAX_FOCUS_MINUTES
      || typeof value.soundEnabled !== "boolean" || typeof value.remainingMs !== "number"
      || !Number.isFinite(value.remainingMs) || value.remainingMs < 0 || value.remainingMs > value.durationMinutes! * 60_000) return null;
    const durationMinutes = value.durationMinutes!;
    if (value.status === "idle") {
      return value.endAt === null && value.runId === null && value.remainingMs === durationMinutes * 60_000
        ? { version: 1, status: "idle", durationMinutes, remainingMs: value.remainingMs, endAt: null, runId: null, soundEnabled: value.soundEnabled } : null;
    }
    if (typeof value.runId !== "string" || !value.runId || value.runId.length > 200) return null;
    if (value.status === "running") {
      if (typeof value.endAt !== "number" || !Number.isSafeInteger(value.endAt) || value.endAt <= 0 || value.remainingMs <= 0) return null;
    } else if (value.status === "paused") {
      if (value.endAt !== null || value.remainingMs <= 0) return null;
    } else if (value.status === "finished") {
      if (value.endAt !== null || value.remainingMs !== 0) return null;
    } else return null;
    return { version: 1, status: value.status, durationMinutes, remainingMs: value.remainingMs, endAt: value.endAt!, runId: value.runId, soundEnabled: value.soundEnabled };
  } catch { return null; }
}

export function formatFocusCountdown(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60].map(part => String(part).padStart(2, "0")).join(":");
}
