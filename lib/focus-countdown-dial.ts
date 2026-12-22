import { MAX_FOCUS_MINUTES, normalizeFocusMinutes } from "./focus-countdown";

export const COUNTDOWN_DIAL_SWEEP = 300;
export const COUNTDOWN_DIAL_START = 210;
const DIAL_VIEW_SIZE = 210;
const DIAL_RADIUS = 82;
const DIAL_HIT_HALF_WIDTH = 17;
const DIAL_CENTER_DEAD_ZONE = 29;
const EPSILON = 1e-7;

export type CountdownDialDragState = { previousAngle: number; continuousAngle: number };

const boundedArc = (angle: number) => Math.max(0, Math.min(COUNTDOWN_DIAL_SWEEP, angle));

export function countdownDialArcRatio(remainingMs: number, scaleMaxMinutes = MAX_FOCUS_MINUTES): number {
  if (!Number.isFinite(remainingMs) || !Number.isFinite(scaleMaxMinutes) || scaleMaxMinutes <= 0) return 0;
  return Math.max(0, Math.min(1, remainingMs / (scaleMaxMinutes * 60_000)));
}

/** Local coordinates and size are in the same units. Only pointerdown requires a ring hit. */
export function countdownDialPointAngle(x: number, y: number, size: number, requireRing = false): number | null {
  if (![x, y, size].every(Number.isFinite) || size <= 0) return null;
  const scale = DIAL_VIEW_SIZE / size;
  const centeredX = (x - size / 2) * scale;
  const centeredY = (y - size / 2) * scale;
  const distance = Math.hypot(centeredX, centeredY);
  if (distance < DIAL_CENTER_DEAD_ZONE) return null;
  if (requireRing && (distance < DIAL_RADIUS - DIAL_HIT_HALF_WIDTH || distance > DIAL_RADIUS + DIAL_HIT_HALF_WIDTH)) return null;
  const clockwise = (Math.atan2(centeredX, -centeredY) * 180 / Math.PI + 360) % 360;
  const fromStart = (clockwise - COUNTDOWN_DIAL_START + 360) % 360;
  return fromStart > 360 - EPSILON ? 0 : fromStart;
}

export function countdownDialClickMinutes(angle: number): number | null {
  if (!Number.isFinite(angle) || angle < -EPSILON || angle > COUNTDOWN_DIAL_SWEEP + EPSILON) return null;
  return normalizeFocusMinutes(boundedArc(angle) / COUNTDOWN_DIAL_SWEEP * MAX_FOCUS_MINUTES);
}

export function beginCountdownDialDrag(angle: number): CountdownDialDragState | null {
  if (countdownDialClickMinutes(angle) === null) return null;
  const bounded = boundedArc(angle);
  return { previousAngle: angle, continuousAngle: bounded };
}

/** Accumulate the shortest signed change, then clamp each step so the gap never wraps. */
export function moveCountdownDialDrag(state: CountdownDialDragState, angle: number): { state: CountdownDialDragState; minutes: number } {
  if (!Number.isFinite(angle)) return { state, minutes: normalizeFocusMinutes(state.continuousAngle / COUNTDOWN_DIAL_SWEEP * MAX_FOCUS_MINUTES) };
  const delta = ((angle - state.previousAngle + 540) % 360) - 180;
  const continuousAngle = boundedArc(state.continuousAngle + delta);
  return {
    state: { previousAngle: angle, continuousAngle },
    minutes: normalizeFocusMinutes(continuousAngle / COUNTDOWN_DIAL_SWEEP * MAX_FOCUS_MINUTES),
  };
}
