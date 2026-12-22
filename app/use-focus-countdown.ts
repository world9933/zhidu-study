"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { createFocusCountdownState, DEFAULT_FOCUS_MINUTES, finishFocusCountdownIfDue, focusCountdownRemainingMs, focusCountdownRemainingSeconds, focusCountdownStorageKey, MAX_FOCUS_MINUTES, parseFocusCountdownState, transitionFocusCountdown, type FocusCountdownAction, type FocusCountdownState, type FocusCountdownStatus } from "@/lib/focus-countdown";
import { ProgressSound } from "@/lib/progress-sound";

export type FocusCountdownController = {
  ready: boolean;
  status: FocusCountdownStatus;
  durationMinutes: number;
  remainingMs: number;
  remainingSeconds: number;
  scaleMaxMinutes: number;
  soundEnabled: boolean;
  start: () => void;
  pause: () => void;
  resume: () => void;
  reset: () => void;
  setDuration: (minutes: number) => void;
  setSoundEnabled: (enabled: boolean) => void;
};

type Binding = {
  scopeKey?: string;
  storageKey?: string;
  state: FocusCountdownState;
  lastRaw: string | null;
  storageUsable: boolean;
  ready: boolean;
  alive: boolean;
  ticking: boolean;
  sound: ProgressSound;
  announced: Set<string>;
  observedRunId: string | null;
  soundClaimedRunId: string | null;
  toastId?: string;
};

type View = Pick<FocusCountdownController, "ready" | "status" | "durationMinutes" | "remainingMs" | "remainingSeconds" | "scaleMaxMinutes" | "soundEnabled"> & { scopeKey?: string };

const initialView = (scopeKey?: string): View => ({ scopeKey, ready: false, status: "idle", durationMinutes: DEFAULT_FOCUS_MINUTES, remainingMs: DEFAULT_FOCUS_MINUTES * 60_000, remainingSeconds: DEFAULT_FOCUS_MINUTES * 60, scaleMaxMinutes: MAX_FOCUS_MINUTES, soundEnabled: true });

export function useFocusCountdown(scopeKey?: string): FocusCountdownController {
  const [view, setView] = useState<View>(() => initialView(scopeKey));
  const bindingRef = useRef<Binding | null>(null);

  const active = (binding: Binding) => binding.alive && bindingRef.current === binding;

  function publish(binding: Binding) {
    if (!active(binding)) return;
    const state = binding.state, remainingMs = focusCountdownRemainingMs(state, Date.now());
    if (state.status === "running" && remainingMs > 0) binding.observedRunId = state.runId;
    else if (state.status === "idle") binding.observedRunId = null;
    const next: View = { scopeKey: binding.scopeKey, ready: binding.ready, status: state.status, durationMinutes: state.durationMinutes, remainingMs, remainingSeconds: Math.ceil(remainingMs / 1000), scaleMaxMinutes: MAX_FOCUS_MINUTES, soundEnabled: state.soundEnabled };
    setView(previous => Object.keys(next).every(key => previous[key as keyof View] === next[key as keyof View]) ? previous : next);
  }

  function readLatest(binding: Binding): FocusCountdownState {
    if (!binding.storageKey || !binding.storageUsable) return binding.state;
    try {
      const raw = localStorage.getItem(binding.storageKey);
      if (raw !== binding.lastRaw) {
        binding.lastRaw = raw;
        binding.state = parseFocusCountdownState(raw) ?? createFocusCountdownState();
      }
    } catch { binding.storageUsable = false; }
    return binding.state;
  }

  function persist(binding: Binding, state: FocusCountdownState) {
    binding.state = state;
    if (binding.storageKey && binding.storageUsable) {
      const raw = JSON.stringify(state);
      try { localStorage.setItem(binding.storageKey, raw); binding.lastRaw = raw; }
      catch { binding.storageUsable = false; /* A blocked device store must not stop the current timer. */ }
    }
  }

  async function exclusive(binding: Binding, work: () => void) {
    let entered = false;
    const run = () => { entered = true; if (active(binding)) work(); };
    // Web Locks serialize both commands and the completion claim across tabs.
    // Older browsers still re-read the stored status before claiming a round.
    try {
      if (binding.storageKey && typeof navigator !== "undefined" && navigator.locks) await navigator.locks.request(`${binding.storageKey}:write`, run);
      else run();
    } catch { if (!entered) run(); }
  }

  function announce(binding: Binding, finished: FocusCountdownState) {
    if (!active(binding) || !finished.runId || binding.announced.has(finished.runId)) return;
    binding.announced.add(finished.runId);
    binding.toastId = `focus-countdown:${binding.storageKey ?? "temporary"}:${finished.runId}`;
    toast.success("本轮专注完成", { id: binding.toastId, description: "休息一下，再开始下一轮。", duration: 6000 });
  }

  function completionSound(binding: Binding) {
    const state = binding.state, runId = state.runId;
    if (!active(binding) || state.status !== "finished" || !state.soundEnabled || !runId
      || binding.observedRunId !== runId || binding.soundClaimedRunId === runId) return;
    const claimKey = binding.storageKey ? `${binding.storageKey}:sound-claimed` : undefined;
    if (claimKey && binding.storageUsable) {
      try {
        if (localStorage.getItem(claimKey) === runId) { binding.soundClaimedRunId = runId; return; }
      } catch { binding.storageUsable = false; }
    }
    // An unarmed restored tab must not consume another tab's audible reminder.
    // Only pages which observed the round running may participate; reopening an
    // already expired round never qualifies for delayed playback.
    if (!binding.sound.play("progress", 20)) return;
    binding.soundClaimedRunId = runId;
    if (claimKey && binding.storageUsable) {
      try { localStorage.setItem(claimKey, runId); }
      catch { binding.storageUsable = false; }
    }
  }

  function apply(action: FocusCountdownAction) {
    const binding = bindingRef.current;
    if (!binding || !binding.ready || !active(binding)) return;
    if (action.type === "duration" && binding.state.status !== "idle") return;
    if ((action.type === "start" || action.type === "resume") && binding.state.soundEnabled || action.type === "sound" && action.enabled) void binding.sound.arm();
    if (action.type === "reset" || action.type === "duration" || action.type === "sound" && !action.enabled) binding.sound.stop();
    void exclusive(binding, () => {
      const now = Date.now(), previous = readLatest(binding);
      const settled = finishFocusCountdownIfDue(previous, now);
      const next = transitionFocusCountdown(settled, action, now);
      if (next !== previous) persist(binding, next);
      publish(binding);
      if (settled !== previous) announce(binding, settled);
      completionSound(binding);
    });
  }

  useEffect(() => {
    const binding: Binding = { scopeKey, storageKey: focusCountdownStorageKey(scopeKey), state: createFocusCountdownState(), lastRaw: null, storageUsable: true, ready: false, alive: true, ticking: false, sound: new ProgressSound(), announced: new Set(), observedRunId: null, soundClaimedRunId: null };
    bindingRef.current = binding;

    const tick = () => {
      if (!active(binding) || !binding.ready) return;
      if (binding.state.status === "idle" || binding.state.status === "paused"
        || binding.state.status === "running" && focusCountdownRemainingSeconds(binding.state, Date.now()) > 0
        || binding.state.status === "finished" && (binding.observedRunId !== binding.state.runId || binding.soundClaimedRunId === binding.state.runId)) { publish(binding); return; }
      if (binding.ticking) return;
      binding.ticking = true;
      void exclusive(binding, () => {
        const previous = readLatest(binding), next = finishFocusCountdownIfDue(previous, Date.now());
        if (next !== previous) { persist(binding, next); announce(binding, next); }
        completionSound(binding);
        publish(binding);
      }).finally(() => { binding.ticking = false; });
    };

    const sync = () => {
      void exclusive(binding, () => { readLatest(binding); publish(binding); completionSound(binding); }).then(tick);
    };
    const storage = (event: StorageEvent) => { if (binding.storageKey && (event.key === binding.storageKey || event.key === null)) sync(); };
    const visibility = () => { if (!document.hidden) sync(); };
    const unlock = () => {
      if (active(binding) && binding.ready && binding.state.status === "running" && binding.state.soundEnabled) void binding.sound.arm();
    };

    void exclusive(binding, () => {
      const restored = readLatest(binding), settled = finishFocusCountdownIfDue(restored, Date.now());
      // A page reopened after the deadline shows completion without replaying it.
      if (settled !== restored) persist(binding, settled);
      binding.ready = true;
      publish(binding);
    });
    const interval = window.setInterval(tick, 250);
    window.addEventListener("storage", storage);
    window.addEventListener("focus", sync);
    window.addEventListener("pageshow", sync);
    document.addEventListener("visibilitychange", visibility);
    document.addEventListener("pointerdown", unlock, true);
    document.addEventListener("keydown", unlock, true);
    return () => {
      binding.alive = false;
      window.clearInterval(interval);
      window.removeEventListener("storage", storage);
      window.removeEventListener("focus", sync);
      window.removeEventListener("pageshow", sync);
      document.removeEventListener("visibilitychange", visibility);
      document.removeEventListener("pointerdown", unlock, true);
      document.removeEventListener("keydown", unlock, true);
      binding.sound.dispose();
      if (binding.toastId) toast.dismiss(binding.toastId);
    };
    // The binding owns its listeners; ordinary renders must not restart a round.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  return {
    ...view,
    ready: view.ready && view.scopeKey === scopeKey,
    start: () => apply({ type: "start", runId: crypto.randomUUID() }),
    pause: () => apply({ type: "pause" }),
    resume: () => apply({ type: "resume" }),
    reset: () => apply({ type: "reset" }),
    setDuration: minutes => apply({ type: "duration", minutes }),
    setSoundEnabled: enabled => apply({ type: "sound", enabled }),
  };
}
