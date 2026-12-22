import { RESIDENT_IDS, type ResidentId } from "./forest-residents";

export type ForestResidentEvent = { sequence: number; unlocked: ResidentId[]; complete: boolean };
type ActivityKind = "ordinary" | "arrival" | "celebrate";
type Activity = { start: number; duration: number; kind: ActivityKind; direction: 1 | -1 };
export type ResidentPlayback = {
  id: ResidentId;
  moving: boolean;
  phase: number;
  direction: 1 | -1;
  frame: number;
  nextFrame: number;
  mix: number;
  opacity: number;
};
export type ResidentMotionSnapshot = { residents: ResidentPlayback[]; celebrating: boolean };
export type ResidentAnchor = { x: number; y: number; flightX: number; flightY: number; rootDirection?: 1 | -1; branch?: { x: number; y: number; depth: number } };
export type ResidentScenePose = { x: number; y: number; depth: number; frame: number; nextFrame: number; mix: number; moving: boolean; layer: "ground" | "air"; behavior: "rest" | "move" | "fly" | "perch" | "jump" | "collect" };

/** All movement stays local; the ground contact is independent of hop height. */
export function residentScenePose(playback: ResidentPlayback, anchor: ResidentAnchor): ResidentScenePose {
  const { id, phase, direction, moving } = playback, wave = Math.sin(phase * Math.PI);
  const floorY = anchor.y + (moving ? Math.sin(phase * Math.PI * 2) * 1.4 : 0);
  const pose: ResidentScenePose = { x: anchor.x, y: floorY, depth: floorY, frame: playback.frame, nextFrame: playback.nextFrame, mix: playback.mix, moving, layer: "ground", behavior: moving ? "move" : "rest" };
  if (id === "bird") {
    pose.layer = "air"; pose.behavior = "fly";
    const branch = anchor.branch;
    if (branch && (!moving || phase >= .28 && phase <= .72)) return { ...pose, x: branch.x, y: branch.y, depth: branch.depth, frame: 2, nextFrame: 2, mix: 0, moving: false, layer: "ground", behavior: "perch" };
    if (branch) {
      const entering = phase < .28, local = entering ? phase / .28 : (phase - .72) / .28;
      const eased = local * local * (3 - 2 * local), side = anchor.flightX < 0 ? -1 : 1;
      pose.x = branch.x + side * (entering ? -32 * (1 - eased) : 32 * eased);
      pose.y = branch.y - (entering ? 18 * (1 - eased) : 18 * eased);
    } else { pose.x += moving ? (phase * 2 - 1) * anchor.flightX : 0; pose.y += anchor.flightY + (moving ? Math.sin(phase * Math.PI * 4) * 2 : 0); }
    // Frames 0/1 are flight; frames 2/3 are the calibrated standing poses.
    pose.frame %= 2; pose.nextFrame %= 2;
    return pose;
  }
  if (id === "butterfly") { pose.x += moving ? wave * direction * 5 : 0; pose.y += anchor.flightY + (moving ? Math.sin(phase * Math.PI * 4) * 2 : 0); pose.behavior = moving ? "fly" : "rest"; return pose; }
  if (id === "squirrel" && moving) {
    const side = anchor.rootDirection ?? (anchor.x >= 0 ? -1 : 1);
    if (phase >= .26 && phase <= .7) return { ...pose, x: anchor.x + side * 7, y: anchor.y, depth: anchor.y, frame: 2, nextFrame: 2, mix: 0, moving: false, behavior: "collect" };
    const outward = phase < .26, local = outward ? phase / .26 : (phase - .7) / .3;
    pose.x = anchor.x + side * 7 * (outward ? local : 1 - local);
    pose.y = anchor.y - Math.sin(local * Math.PI) * 5;
    pose.depth = anchor.y; pose.frame = 1; pose.nextFrame = 1; pose.mix = 0; pose.behavior = "jump";
    return pose;
  }
  pose.x += moving ? wave * direction * (id === "fox" ? 6 : 4) : 0;
  if (id === "rabbit" && moving) { pose.y -= Math.abs(Math.sin(phase * Math.PI * 3)) * 3; pose.behavior = "jump"; }
  return pose;
}

/** One bounded schedule per species. Pausing consumes events and discards work. */
export class ResidentMotionController {
  private unlocked = new Set<ResidentId>();
  private enabled = false;
  private configured = false;
  private lastSequence: number;
  private activities = new Map<ResidentId, Activity>();
  private nextAt = new Map<ResidentId, number>();
  private presentUntil = new Map<ResidentId, number>();
  private celebrationUntil = 0;

  constructor(sequence = 0, private random: () => number = Math.random) { this.lastSequence = sequence; }

  private between(min: number, max: number) { return min + Math.max(0, Math.min(1, this.random())) * (max - min); }
  private schedule(id: ResidentId, now: number) { this.nextAt.set(id, now + (id === "fox" ? this.between(120000, 240000) : this.between(30000, 60000))); }
  private reset(now: number) {
    this.activities.clear(); this.nextAt.clear(); this.presentUntil.clear(); this.celebrationUntil = 0;
    if (this.enabled) for (const id of this.unlocked) this.schedule(id, now);
  }

  configure(ids: readonly ResidentId[], enabled: boolean, now: number) {
    const next = new Set(RESIDENT_IDS.filter(id => ids.includes(id)));
    const changed = this.unlocked.size !== next.size || [...next].some(id => !this.unlocked.has(id));
    const modeChanged = !this.configured || enabled !== this.enabled;
    this.configured = true; this.unlocked = next; this.enabled = enabled;
    if (modeChanged) { this.reset(now); return; }
    if (!changed) return;
    for (const id of [...this.activities.keys()]) if (!next.has(id)) this.activities.delete(id);
    for (const id of [...this.nextAt.keys()]) if (!next.has(id)) this.nextAt.delete(id);
    for (const id of [...this.presentUntil.keys()]) if (!next.has(id)) this.presentUntil.delete(id);
    if (enabled) for (const id of next) if (!this.nextAt.has(id) && !this.activities.has(id)) this.schedule(id, now);
    if (!next.size) this.celebrationUntil = 0;
  }

  private begin(id: ResidentId, now: number, kind: ActivityKind, duration?: number) {
    this.activities.set(id, { start: now, duration: duration ?? (id === "fox" ? this.between(8000, 12000) : this.between(4000, 6000)), kind, direction: this.random() < .5 ? -1 : 1 });
    this.nextAt.delete(id);
  }

  accept(event: ForestResidentEvent | null, now: number) {
    if (!event || event.sequence <= this.lastSequence) return false;
    this.lastSequence = event.sequence;
    if (!this.enabled || !this.unlocked.size) return false;
    this.expire(now);
    if (event.complete) {
      this.activities.clear(); this.presentUntil.clear(); this.celebrationUntil = now + 4000;
      for (const id of this.unlocked) this.begin(id, now, "celebrate", 4000);
      return true;
    }
    if (this.celebrationUntil > now) return false;
    const arriving = RESIDENT_IDS.filter(id => event.unlocked.includes(id) && this.unlocked.has(id));
    // All new arrivals can be seen immediately; at most two begin moving.
    for (const id of arriving) this.presentUntil.set(id, now + (id === "fox" ? this.between(8000, 12000) : 5000));
    const priority = [...arriving].sort((a, b) => Number(b === "fox") - Number(a === "fox"));
    for (const id of priority) {
      if (this.activities.has(id)) continue;
      if (this.activities.size >= 2) break;
      this.begin(id, now, "arrival", id === "fox" ? this.presentUntil.get(id)! - now : 5000);
    }
    return arriving.length > 0;
  }

  private expire(now: number) {
    if (this.celebrationUntil && now >= this.celebrationUntil) {
      this.reset(now);
      return;
    }
    for (const [id, activity] of this.activities) if (now >= activity.start + activity.duration) { this.activities.delete(id); this.schedule(id, now); }
    for (const [id, until] of this.presentUntil) if (now >= until) this.presentUntil.delete(id);
  }

  tick(now: number): ResidentMotionSnapshot {
    this.expire(now);
    if (this.enabled && !this.celebrationUntil) {
      const due = [...this.nextAt].filter(([, at]) => at <= now).sort((a, b) => a[1] - b[1]);
      for (const [id] of due) { if (this.activities.size >= 2) break; this.begin(id, now, "ordinary"); }
    }
    const celebrating = this.enabled && this.celebrationUntil > now;
    const residents = RESIDENT_IDS.filter(id => this.unlocked.has(id)).flatMap((id): ResidentPlayback[] => {
      const activity = this.enabled ? this.activities.get(id) : undefined;
      const until = this.presentUntil.get(id) ?? 0;
      if (this.enabled && (id === "bird" || id === "fox") && !activity && until <= now) return [];
      const phase = activity ? Math.max(0, Math.min(1, (now - activity.start) / activity.duration)) : 0;
      const cycle = activity ? phase * (id === "butterfly" || id === "bird" ? 12 : 4) : 0;
      const poses = [0, 1, 2, 3, 0], index = Math.floor(cycle) % 4, fraction = cycle - Math.floor(cycle);
      const blend = Math.max(0, Math.min(1, (fraction - .5) * 2));
      const mix = blend * blend * (3 - 2 * blend);
      const transient = id === "bird" || id === "fox";
      const opacity = transient && activity && !celebrating ? Math.min(1, phase * activity.duration / 600, (1 - phase) * activity.duration / 600) : 1;
      return [{ id, moving: !!activity, phase, direction: activity?.direction ?? 1, frame: activity ? poses[index] : 0, nextFrame: activity ? poses[index + 1] : 0, mix, opacity }];
    });
    return { residents, celebrating };
  }

  nextWakeAt(now: number) {
    if (!this.enabled) return Infinity;
    if (this.activities.size) return now;
    return Math.min(this.celebrationUntil || Infinity, ...this.nextAt.values(), ...this.presentUntil.values());
  }

  cancel(now: number) { this.reset(now); }
  dispose() { this.enabled = false; this.unlocked.clear(); this.activities.clear(); this.nextAt.clear(); this.presentUntil.clear(); this.celebrationUntil = 0; }
}
