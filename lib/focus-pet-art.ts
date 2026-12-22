import type { FocusMotion } from "./rain-window-art";
import type { FocusScope, PetConfirmationEvent } from "./progress-confirmation";

export const PET_ASSETS = {
  rest: "/forest/pet/cat-rest.webp",
  books: "/forest/pet/books.webp",
  roomRepair: "/forest/pet/room-repair.webp",
  idle: "/forest/pet/cat-idle.webp",
  environment: "/forest/pet/cat-env.webp",
  progress: "/forest/pet/cat-progress.webp",
  complete: "/forest/pet/cat-celebrate.webp",
};
export type PetGroup = "idle" | "environment" | "progress" | "complete";
export type PetAction = { id: string; group: PetGroup; firstFrame: number; frames: number; duration: number };
const actions = (group: PetGroup, ids: string[], frames: number, duration: number): PetAction[] => ids.map((id, index) => ({ id, group, firstFrame: index * frames, frames, duration }));
export const PET_ACTIONS: PetAction[] = [
  ...actions("idle", ["breathing", "ear-twitch", "tail-tip", "blink", "light-head-lift"], 4, 2400),
  ...actions("environment", ["tree-look-sniff", "rain-listen", "window-look"], 4, 2400),
  ...actions("progress", ["raise-head", "attentive-gaze", "tail-swish", "half-sit", "extend-paw-tree"], 4, 1200),
  ...actions("complete", ["sit-up", "stretch", "happy-paw-raise"], 8, 4000),
];
export const PET_FRAME = { size: 384, columns: 4, contact: [192, 350] } as const;

/** Playback has one slot. Consumed events never become a replay queue. */
export class PetMotionController {
  active: { action: PetAction; start: number } | null = null;
  private lastSequence = 0;
  private lastAction = "";
  private scope: FocusScope;
  private allowed = false;
  private mode: FocusMotion = "static";
  private idleAt = Infinity;
  constructor(scope: FocusScope, sequence = 0, private random = Math.random) { this.scope = scope; this.lastSequence = sequence; }
  reset(scope: FocusScope, sequence: number, now: number) { this.scope = scope; this.lastSequence = sequence; this.cancel(now); }
  private schedule(now: number) { this.idleAt = this.allowed ? now + (this.mode === "gentle" ? 25000 : 15000) + this.random() * 15000 : Infinity; }
  cancel(now: number) { this.active = null; this.schedule(now); }
  configure(allowed: boolean, mode: FocusMotion, now: number) {
    if (allowed !== this.allowed || mode !== this.mode) { this.allowed = allowed; this.mode = mode; this.cancel(now); }
  }
  private choose(group: PetGroup, milestone = false) {
    const candidates = PET_ACTIONS.filter(action => action.group === group && action.id !== this.lastAction && (!milestone || action.id === "half-sit" || action.id === "extend-paw-tree"));
    const action = candidates[Math.min(candidates.length - 1, Math.floor(this.random() * candidates.length))];
    this.lastAction = action.id; return action;
  }
  accept(event: PetConfirmationEvent | null, now: number) {
    if (!event || event.sequence <= this.lastSequence) return false;
    this.lastSequence = event.sequence;
    if (this.active && now - this.active.start >= this.active.action.duration) this.active = null;
    if (!this.allowed || event.taskId !== this.scope.taskId || event.generation !== this.scope.generation || event.session !== this.scope.session) return false;
    if (event.kind !== "complete" && this.active?.action.group === "complete") return false;
    const action = this.choose(event.kind === "complete" ? "complete" : "progress", event.kind === "milestone");
    this.active = { action: event.kind === "milestone" ? { ...action, duration: 1800 } : action, start: now };
    this.idleAt = Infinity; return true;
  }
  tick(now: number) {
    if (this.active && now - this.active.start >= this.active.action.duration) { this.active = null; this.schedule(now); }
    if (this.allowed && !this.active && now >= this.idleAt) {
      this.active = { action: this.choose(this.random() < .18 ? "environment" : "idle"), start: now }; this.idleAt = Infinity;
    }
    return this.active;
  }
}
