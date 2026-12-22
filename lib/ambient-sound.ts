export const AMBIENT_TRACKS = [
  { id: "rainstorm", title: "雨幕与远雷", description: "连续的花园雨声，伴随远处低雷", source: "/audio/garden-rain-thunder.mp3", loopSeconds: 2.5, author: "vilmuhametshin", page: "https://freesound.org/people/vilmuhametshin/sounds/577846/" },
  { id: "rain", title: "轻柔细雨", description: "纯粹的自然细雨，没有雷声", source: "/audio/light-rain.mp3", author: "soundrecorder7", page: "https://freesound.org/people/soundrecorder7/sounds/167034/" },
  { id: "indoor", title: "窗边听雨", description: "隔着窗听雨，低沉柔和", source: "/audio/indoor-rain.mp3", author: "samesamesame", page: "https://freesound.org/people/samesamesame/sounds/242889/" },
  { id: "roof", title: "屋檐雨滴", description: "雨落屋顶，清晰的滴答层次", source: "/audio/roof-gutter-rain.mp3", author: "Ogrebane", page: "https://opengameart.org/content/rain-gutter-loop" },
  { id: "white", title: "白噪音", description: "细密、均匀的沙沙声" },
  { id: "pink", title: "粉红噪音", description: "柔和、均衡的沙沙声" },
  { id: "brown", title: "棕噪音", description: "低沉、绵密的底噪" },
  { id: "ocean", title: "海浪", description: "缓缓起落的合成海浪" },
] as const;
export type AmbientKind = typeof AMBIENT_TRACKS[number]["id"];
export type AmbientPreferences = { kind: AmbientKind; volume: number };
export const DEFAULT_AMBIENT: AmbientPreferences = { kind: "rainstorm", volume: 25 };

export function parseAmbientPreferences(value: unknown): AmbientPreferences {
  const v = value && typeof value === "object" ? value as Partial<AmbientPreferences> : {};
  return {
    kind: AMBIENT_TRACKS.some(track => track.id === v.kind) ? v.kind! : DEFAULT_AMBIENT.kind,
    volume: typeof v.volume === "number" && Number.isFinite(v.volume) ? Math.max(0, Math.min(100, v.volume)) : DEFAULT_AMBIENT.volume,
  };
}

// Generated once per chosen sound, then looped by the audio engine rather than a JS timer.
export function createAmbientSamples(kind: AmbientKind, sampleRate: number, random = Math.random): Float32Array {
  const length = Math.round(sampleRate * 12), overlap = Math.round(sampleRate * .16), warmup = Math.round(sampleRate * .5);
  const raw = new Float32Array(length + overlap), samples = new Float32Array(length);
  const rows = new Float64Array(12);
  let sum = 0, brown = 0, filtered = 0;
  const brownKeep = Math.exp(-2 * Math.PI * 35 / sampleRate), oceanKeep = Math.exp(-2 * Math.PI * 1100 / sampleRate);
  for (let i = 0; i < rows.length; i++) { rows[i] = random() * 2 - 1; sum += rows[i]; }
  for (let i = 0; i < warmup + raw.length; i++) {
    const white = random() * 2 - 1;
    let sample = white;
    if (kind === "pink" || kind === "ocean") {
      // Equal contributions at successive octave rates approximate a pink spectrum.
      let row = 0;
      while (row < rows.length - 1 && (((i + 1) >>> row) & 1) === 0) row++;
      const next = random() * 2 - 1;
      sum += next - rows[row]; rows[row] = next;
      sample = (sum + white) / Math.sqrt(rows.length + 1);
      if (kind === "ocean") { filtered = oceanKeep * filtered + (1 - oceanKeep) * sample; sample = filtered; }
    } else if (kind === "brown") {
      brown = brownKeep * brown + .02 * white; sample = brown;
    }
    if (i >= warmup) raw[i - warmup] = sample;
  }
  let mean = 0;
  for (let i = 0; i < length; i++) {
    const mix = i / overlap;
    // The last sample joins its original next sample; blend the extra tail into the head.
    samples[i] = i < overlap ? raw[length + i] * (1 - mix) + raw[i] * mix : raw[i];
    mean += samples[i];
  }
  mean /= length;
  let energy = 0, peak = 0;
  for (let i = 0; i < length; i++) { samples[i] -= mean; energy += samples[i] ** 2; peak = Math.max(peak, Math.abs(samples[i])); }
  const scale = Math.min(.18 / Math.max(.0001, Math.sqrt(energy / length)), .8 / Math.max(.0001, peak));
  for (let i = 0; i < length; i++) {
    const swell = kind === "ocean" ? .35 + .65 * ((1 - Math.cos(4 * Math.PI * i / length)) / 2) ** 1.5 : 1;
    samples[i] *= scale * swell;
  }
  return samples;
}

type Envelope = { from: number; to: number; start: number; end: number };
type Voice = { source: AudioBufferSourceNode; gain: GainNode; envelope: Envelope; retiring: boolean };
const steady = (value: number): Envelope => ({ from: value, to: value, start: 0, end: 0 });
function ramp(param: AudioParam, previous: Envelope, to: number, now: number, duration: number): Envelope {
  const fraction = previous.end > previous.start ? Math.max(0, Math.min(1, (now - previous.start) / (previous.end - previous.start))) : 1;
  const from = previous.from + (previous.to - previous.from) * fraction;
  param.cancelScheduledValues(now); param.setValueAtTime(from, now); param.linearRampToValueAtTime(to, now + duration);
  return { from, to, start: now, end: now + duration };
}

export class AmbientSound {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private masterEnvelope = steady(0);
  private buffers = new Map<AmbientKind, AudioBuffer>();
  private voices = new Set<Voice>();
  private active: Voice | null = null;
  private kind: AmbientKind | null = null;
  private volume = DEFAULT_AMBIENT.volume;
  private wanted = false;
  private operation = 0;
  private pendingLoad: AbortController | null = null;
  private ducked = false;
  private duckTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private onState: (state: "playing" | "interrupted") => void = () => {}) {}

  async play(kind: AmbientKind, volume: number): Promise<boolean> {
    const ticket = ++this.operation;
    this.pendingLoad?.abort();
    const controller = new AbortController();
    this.pendingLoad = controller;
    this.wanted = true;
    this.setVolume(volume);
    let ctx: AudioContext | null = null;
    try {
      if (!this.context || this.context.state === "closed") {
        const Audio = typeof window !== "undefined" ? window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext : undefined;
        if (!Audio) throw new Error("Audio unavailable");
        this.buffers.clear(); this.context = new Audio();
        this.master = this.context.createGain(); this.master.gain.value = 0; this.masterEnvelope = steady(0);
        this.master.connect(this.context.destination);
        const created = this.context;
        created.onstatechange = () => {
          if (this.context === created && this.wanted && this.active) this.onState(created.state === "running" ? "playing" : "interrupted");
        };
      }
      ctx = this.context;
      // Queue resume in this user gesture, even if an earlier fade just queued suspend.
      await ctx.resume();
      if (ticket !== this.operation || !this.wanted || this.context !== ctx) return false;
      if (ctx.state !== "running") return false;
      this.setVolume(this.volume);
      if (this.active && !this.active.retiring && this.kind === kind) return true;
      let buffer = this.buffers.get(kind);
      if (!buffer) {
        const track = AMBIENT_TRACKS.find(item => item.id === kind)!;
        if ("source" in track) {
          const response = await fetch(track.source, { signal: controller.signal });
          if (!response.ok) throw new Error("Background recording unavailable");
          const bytes = await response.arrayBuffer();
          if (ticket !== this.operation || !this.wanted || this.context !== ctx) return false;
          buffer = await ctx.decodeAudioData(bytes);
          if (ticket !== this.operation || !this.wanted || this.context !== ctx) return false;
          // Preserve the stereo field recording. Match loudness without flattening its dynamics.
          let energy = 0, peak = 0;
          for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
            const data = buffer.getChannelData(channel);
            for (let i = 0; i < data.length; i++) { energy += data[i] * data[i]; peak = Math.max(peak, Math.abs(data[i])); }
          }
          const scale = Math.min(.18 / Math.max(.0001, Math.sqrt(energy / (buffer.length * buffer.numberOfChannels))), .85 / Math.max(.0001, peak));
          const seamSeconds = "loopSeconds" in track ? track.loopSeconds : .12;
          const overlap = Math.min(Math.round(buffer.sampleRate * seamSeconds), Math.floor(buffer.length / 4));
          const loop = ctx.createBuffer(buffer.numberOfChannels, buffer.length - overlap, buffer.sampleRate);
          for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
            const raw = buffer.getChannelData(channel), data = loop.getChannelData(channel);
            for (let i = 0; i < data.length; i++) {
              const mix = i / overlap;
              // Equal-power crossfade keeps the continuous rain level through the seam.
              data[i] = (i < overlap ? raw[data.length + i] * Math.cos(mix * Math.PI / 2) + raw[i] * Math.sin(mix * Math.PI / 2) : raw[i]) * scale;
            }
          }
          buffer = loop;
        } else {
          buffer = ctx.createBuffer(2, Math.round(ctx.sampleRate * 12), ctx.sampleRate);
          for (let channel = 0; channel < 2; channel++) buffer.getChannelData(channel).set(createAmbientSamples(kind, ctx.sampleRate));
        }
        // Long stereo recordings are decoded on demand; keep memory bounded on phones.
        if (this.buffers.size >= 2) this.buffers.delete(this.buffers.keys().next().value!);
        this.buffers.set(kind, buffer);
      }
      if (ticket !== this.operation || !this.wanted || this.context !== ctx) return false;
      this.pendingLoad = null;
      const source = ctx.createBufferSource(), gain = ctx.createGain();
      const voice: Voice = { source, gain, envelope: steady(0), retiring: false };
      gain.gain.value = 0; source.buffer = buffer; source.loop = true;
      source.connect(gain); gain.connect(this.master!);
      this.voices.add(voice);
      source.onended = () => this.release(voice, ctx!);
      const old = this.active;
      this.active = voice; this.kind = kind;
      source.start(); voice.envelope = ramp(gain.gain, voice.envelope, 1, ctx.currentTime, .55);
      if (old) this.retire(old, ctx);
      return true;
    } catch (error) {
      if (ticket !== this.operation || controller.signal.aborted) return false;
      if (ticket === this.operation) this.stop();
      throw error;
    }
  }

  setVolume(volume: number): void {
    this.volume = Number.isFinite(volume) ? Math.max(0, Math.min(100, volume)) : DEFAULT_AMBIENT.volume;
    if (this.context && this.master) this.masterEnvelope = ramp(this.master.gain, this.masterEnvelope, this.volume / 100 * .45 * (this.ducked ? .25 : 1), this.context.currentTime, this.ducked ? .08 : .4);
  }

  /** Temporarily lower rain beneath an actually played chime; saved volume is untouched. */
  duck(milliseconds: number): void {
    if (!this.wanted || !this.context || this.context.state !== "running") return;
    if (this.duckTimer) clearTimeout(this.duckTimer);
    this.ducked = true; this.setVolume(this.volume);
    this.duckTimer = setTimeout(() => this.releaseDuck(), milliseconds);
  }
  releaseDuck(): void {
    if (this.duckTimer) clearTimeout(this.duckTimer);
    this.duckTimer = null; this.ducked = false; this.setVolume(this.volume);
  }

  private retire(voice: Voice, ctx: AudioContext): void {
    if (ctx.state !== "running") {
      voice.retiring = true;
      try { voice.source.stop(); } catch { /* Already stopped. */ }
      this.release(voice, ctx); return;
    }
    if (voice.retiring) return;
    voice.retiring = true;
    voice.envelope = ramp(voice.gain.gain, voice.envelope, 0, ctx.currentTime, .45);
    try { voice.source.stop(ctx.currentTime + .48); } catch { this.release(voice, ctx); }
  }

  private release(voice: Voice, ctx: AudioContext): void {
    if (!this.voices.delete(voice)) return;
    voice.source.onended = null; voice.source.disconnect(); voice.gain.disconnect();
    if (this.active === voice) this.active = null;
    if (!this.wanted && !this.voices.size && this.context === ctx && ctx.state !== "closed") void ctx.suspend().catch(() => {});
  }

  stop(): void {
    this.releaseDuck();
    this.operation++; this.wanted = false; this.active = null; this.kind = null;
    this.pendingLoad?.abort(); this.pendingLoad = null;
    const ctx = this.context;
    if (!ctx || ctx.state === "closed") return;
    for (const voice of this.voices) this.retire(voice, ctx);
    if (!this.voices.size) void ctx.suspend().catch(() => {});
  }

  dispose(): void {
    this.releaseDuck();
    this.operation++; this.wanted = false; this.active = null; this.kind = null;
    this.pendingLoad?.abort(); this.pendingLoad = null;
    const ctx = this.context; this.context = null;
    for (const voice of this.voices) {
      voice.source.onended = null;
      try { voice.source.stop(); } catch { /* Already stopped. */ }
      voice.source.disconnect(); voice.gain.disconnect();
    }
    this.voices.clear(); this.buffers.clear(); this.master?.disconnect(); this.master = null;
    if (ctx) { ctx.onstatechange = null; if (ctx.state !== "closed") void ctx.close().catch(() => {}); }
  }
}
