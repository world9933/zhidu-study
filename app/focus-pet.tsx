"use client";

import { useEffect, useRef } from "react";
import { PET_ASSETS, PET_FRAME, PetMotionController, type PetGroup } from "@/lib/focus-pet-art";
import type { FocusScope, PetConfirmationEvent } from "@/lib/progress-confirmation";
import type { FocusMotion } from "@/lib/rain-window-art";

const images = new Map<string, Promise<HTMLImageElement>>();
function image(src: string) {
  let promise = images.get(src);
  if (!promise) {
    promise = new Promise<HTMLImageElement>((resolve, reject) => { const item = new Image(); item.onload = () => resolve(item); item.onerror = () => reject(new Error("Pet image unavailable")); item.src = src; });
    images.set(src, promise);
  }
  return promise;
}

export function FocusPet({ scope, event, cancelRevision, motion, panelOpen }: { scope: FocusScope; event: PetConfirmationEvent | null; cancelRevision: number; motion: FocusMotion; panelOpen: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const controls = useRef<{ refresh: () => void; receive: () => void; cancel: () => void } | null>(null);
  const latest = useRef({ event, motion, panelOpen }); latest.current = { event, motion, panelOpen };
  useEffect(() => {
    const element = canvas.current, root = group.current, context = element?.getContext("2d");
    if (!element || !root || !context) return;
    const machine = new PetMotionController(scope, latest.current.event?.sequence ?? 0);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)"), mobile = matchMedia("(max-width: 650px)");
    const loaded = new Map<PetGroup | "rest", HTMLImageElement>();
    let disposed = false, frame = 0, lastPaint = 0;
    const allowed = () => latest.current.motion !== "static" && !reduced.matches && !document.hidden && !(latest.current.panelOpen && mobile.matches);
    function paintPose(pose: number, atlas: HTMLImageElement, alpha: number) {
      if (alpha <= 0) return;
      context!.globalAlpha = alpha;
      if (pose < 0) context!.drawImage(atlas, 0, 0, PET_FRAME.size, PET_FRAME.size);
      else context!.drawImage(atlas, pose % PET_FRAME.columns * PET_FRAME.size, Math.floor(pose / PET_FRAME.columns) * PET_FRAME.size, PET_FRAME.size, PET_FRAME.size, 0, 0, PET_FRAME.size, PET_FRAME.size);
    }
    function draw(now: number) {
      const playback = machine.tick(now), rest = loaded.get("rest") ?? loaded.get("idle") ?? loaded.get("progress") ?? loaded.get("complete");
      const restFrame = loaded.has("rest") ? -1 : 0;
      context!.clearRect(0, 0, PET_FRAME.size, PET_FRAME.size);
      root!.dataset.petAction = playback?.action.id ?? "rest";
      root!.dataset.petMotion = allowed() ? "running" : "paused";
      if (!rest) return;
      const atlas = playback && loaded.get(playback.action.group);
      if (!playback || !atlas) { paintPose(restFrame, rest, 1); root!.dataset.petFrame = "rest"; }
      else {
        const { action, start } = playback;
        // A short dissolve joins actual painted keyframes; the contact stays fixed.
        const age = Math.min(1, (now - start) / action.duration);
        const position = age * (action.frames + 1), index = Math.floor(position), fraction = position - index;
        const previous = index === 0 ? -1 : action.firstFrame + index - 1;
        const next = index >= action.frames ? -1 : action.firstFrame + index;
        const mix = Math.max(0, Math.min(1, (fraction - .68) / .32));
        const ease = mix * mix * (3 - 2 * mix);
        paintPose(previous < 0 ? restFrame : previous, previous < 0 ? rest : atlas, 1 - ease); paintPose(next < 0 ? restFrame : next, next < 0 ? rest : atlas, ease);
        root!.dataset.petFrame = `${previous}:${next}:${ease.toFixed(2)}`;
      }
      context!.globalAlpha = 1; root!.dataset.petReady = "true";
    }
    function tick(now: number) {
      frame = 0; if (disposed || !allowed()) return;
      if (now - lastPaint >= 1000 / 24) { draw(now); lastPaint = now; }
      frame = requestAnimationFrame(tick);
    }
    function refresh() {
      if (disposed) return;
      const now = performance.now(); machine.configure(allowed(), latest.current.motion, now);
      if (frame) cancelAnimationFrame(frame); frame = 0;
      draw(now); if (allowed()) frame = requestAnimationFrame(tick);
    }
    controls.current = {
      refresh,
      receive: () => { const now = performance.now(); machine.configure(allowed(), latest.current.motion, now); machine.accept(latest.current.event, now); refresh(); },
      cancel: () => { machine.cancel(performance.now()); refresh(); },
    };
    reduced.addEventListener("change", refresh); mobile.addEventListener("change", refresh); document.addEventListener("visibilitychange", refresh);
    void image(PET_ASSETS.rest).then(rest => { if (!disposed) { loaded.set("rest", rest); refresh(); } }).catch(() => {});
    for (const name of ["idle", "environment", "progress", "complete"] as const) {
      void image(PET_ASSETS[name]).then(atlas => { if (!disposed) { loaded.set(name, atlas); refresh(); } }).catch(() => { /* Keep the independent quiet cat if an atlas fails. */ });
    }
    refresh();
    return () => { disposed = true; controls.current = null; if (frame) cancelAnimationFrame(frame); reduced.removeEventListener("change", refresh); mobile.removeEventListener("change", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [scope.taskId, scope.generation, scope.session]);
  useEffect(() => { controls.current?.refresh(); }, [motion, panelOpen]);
  useEffect(() => { controls.current?.cancel(); }, [cancelRevision]);
  useEffect(() => { controls.current?.receive(); }, [event]);
  return <><img className="rain-window-room-repair" src={PET_ASSETS.roomRepair} alt="" draggable={false}/><div ref={group} className="focus-pet-group" data-pet-action="rest" data-pet-ready="false" aria-hidden="true"><span className="focus-pet-desk-shadow"/><img className="focus-pet-books" src={PET_ASSETS.books} alt="" draggable={false}/><span className="focus-pet-contact-shadow"/><img className="focus-pet-rest" src={PET_ASSETS.rest} alt="" draggable={false}/><canvas ref={canvas} width={PET_FRAME.size} height={PET_FRAME.size} className="focus-pet-canvas"/></div></>;
}
