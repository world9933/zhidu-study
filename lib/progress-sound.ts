import type { RewardKind } from "./progress-feedback";

// Original short arpeggios, synthesized locally with no audio downloads.
export const REWARD_NOTES: Record<RewardKind, readonly [number, number, number][]> = {
  progress: [[1046.5, 0, .17], [1318.51, .075, .23]],
  milestone: [[659.25, 0, .23], [783.99, .09, .26], [1046.5, .18, .42]],
  complete: [[523.25, 0, .3], [659.25, .12, .3], [783.99, .24, .32], [1046.5, .42, .65], [1318.51, .62, .7], [1567.98, .9, .9]],
};
export const rewardSoundDuration = (kind: RewardKind) => Math.max(...REWARD_NOTES[kind].map(([, offset, duration]) => offset + duration)) * 1000 + 35;

export class ProgressSound {
  private context: AudioContext | null = null;
  private voices = new Set<{ oscillator: OscillatorNode; gain: GainNode }>();

  async arm(): Promise<boolean> {
    try {
      const Audio = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Audio) return false;
      if (!this.context || this.context.state === "closed") this.context = new Audio();
      if (this.context.state === "suspended") await this.context.resume();
      return this.context.state === "running";
    } catch { return false; /* A sound device or autoplay restriction must never block a progress update. */ }
  }

  play(kind: RewardKind, volume: number): boolean {
    const ctx = this.context;
    if (!ctx || ctx.state !== "running" || volume <= 0) return false;
    this.stop();
    try {
      const start = ctx.currentTime + .015;
      for (const [frequency, offset, duration] of REWARD_NOTES[kind]) {
        const oscillator = ctx.createOscillator(), gain = ctx.createGain();
        const voice = { oscillator, gain };
        this.voices.add(voice);
        gain.gain.value = 0;
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0, start + offset);
        gain.gain.linearRampToValueAtTime(Math.min(100, volume) / 100 * .13, start + offset + .008);
        gain.gain.exponentialRampToValueAtTime(.0001, start + offset + duration);
        oscillator.connect(gain); gain.connect(ctx.destination);
        oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); this.voices.delete(voice); };
        oscillator.start(start + offset); oscillator.stop(start + offset + duration + .02);
      }
      return true;
    } catch { this.stop(); return false; }
  }

  stop(): void {
    const ctx = this.context;
    if (!ctx) return;
    for (const voice of this.voices) {
      try { const level = Math.max(0, Math.min(.13, voice.gain.gain.value)); voice.gain.gain.cancelScheduledValues(ctx.currentTime); voice.gain.gain.setValueAtTime(level, ctx.currentTime); voice.gain.gain.linearRampToValueAtTime(0, ctx.currentTime + .04); voice.oscillator.stop(ctx.currentTime + .045); } catch { /* Already ended. */ }
    }
  }

  dispose(): void {
    this.stop();
    for (const voice of this.voices) { voice.oscillator.disconnect(); voice.gain.disconnect(); }
    this.voices.clear();
    if (this.context && this.context.state !== "closed") void this.context.close().catch(() => {});
    this.context = null;
  }
}
