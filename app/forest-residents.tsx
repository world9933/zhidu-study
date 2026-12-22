"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { RESIDENT_IDS, RESIDENT_NAMES, RESIDENT_THRESHOLDS, type ForestResidentsState, type ResidentId } from "@/lib/forest-residents";
import type { TreeStyleId } from "@/lib/notebook";
import { RESIDENT_ASSETS, forestBranchAnchor } from "@/lib/resident-assets";
import { ResidentMotionController, residentScenePose, type ForestResidentEvent, type ResidentMotionSnapshot, type ResidentPlayback, type ResidentAnchor } from "@/lib/resident-motion";
import "./forest-residents.css";

export type { ForestResidentEvent } from "@/lib/resident-motion";
export type ForestResidentCell = { col: number; row: number; hasTree: boolean };
export type ForestResidentTree = { key: string; x: number; depth: number; species: TreeStyleId; progress: number; content: ReactNode };

function seedFor(value: string) { let seed = 2166136261; for (const char of value) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619); return seed >>> 0; }

/** Anchors stay inside a logical tile and clear the root bed and progress badge. */
function anchorsFor(cells: ForestResidentCell[], sceneKey: string, trees: ForestResidentTree[]): Record<ResidentId, ResidentAnchor> {
  const used = new Set<number>();
  const anchors = {} as Record<ResidentId, ResidentAnchor>;
  for (const id of RESIDENT_IDS) {
    const seed = seedFor(`${sceneKey}:${id}`), free = cells.map((cell, index) => ({ ...cell, index })).filter(cell => !used.has(cell.index));
    const empty = free.filter(cell => !cell.hasTree), nearTrees = free.filter(cell => cell.hasTree);
    const candidates = id === "squirrel" && nearTrees.length ? nearTrees : empty.length ? empty : free;
    const cell = candidates[seed % candidates.length] ?? { col: 1, row: 1, index: 0 };
    used.add(cell.index);
    const side = seed % 2 ? -1 : 1;
    const x = (cell.col - cell.row) * 48 + side * 22, y = (cell.col + cell.row) * 25 + 1;
    anchors[id] = { x, y, flightX: side * 25, flightY: id === "bird" ? -66 : -12, rootDirection: side > 0 ? -1 : 1 };
  }
  const branches = trees.flatMap(tree => { const branch = forestBranchAnchor(tree.species, tree.progress, tree.x, tree.depth - 4); return branch ? [branch] : []; });
  if (branches.length) anchors.bird.branch = branches[seedFor(`${sceneKey}:bird-perch`) % branches.length];
  return anchors;
}

function useResidentMotion(state: ForestResidentsState, event: ForestResidentEvent | null, motion: boolean, sceneKey: string, hasTasks: boolean) {
  const [snapshot, setSnapshot] = useState<ResidentMotionSnapshot & { sceneKey: string }>({ residents: [], celebrating: false, sceneKey });
  const latest = useRef({ state, event, motion, hasTasks });
  useEffect(() => { latest.current = { state, event, motion, hasTasks }; }, [state, event, motion, hasTasks]);
  const controls = useRef<{ refresh: () => void; receive: () => void } | null>(null);
  const unlockedKey = state.unlocked.join(",");
  useEffect(() => {
    const machine = new ResidentMotionController(latest.current.event?.sequence ?? 0);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)"), phone = matchMedia("(max-width: 650px)");
    let disposed = false, frame = 0, timer: ReturnType<typeof setTimeout> | null = null, lastPaint = 0;
    const allowed = () => latest.current.motion && !reduced.matches && !document.hidden && latest.current.hasTasks;
    function cancel() { if (frame) cancelAnimationFrame(frame); frame = 0; if (timer) clearTimeout(timer); timer = null; }
    function paint(now: number) {
      const value = machine.tick(now);
      setSnapshot({ ...(latest.current.hasTasks ? value : { residents: [], celebrating: false }), sceneKey });
      return value;
    }
    function wake(now: number) {
      frame = 0; timer = null;
      if (disposed || !allowed()) return;
      const interval = 1000 / (phone.matches ? 16 : 24);
      if (now - lastPaint >= interval) { paint(now); lastPaint = now; }
      const next = machine.nextWakeAt(now);
      if (next <= now) frame = requestAnimationFrame(wake);
      else if (Number.isFinite(next)) timer = setTimeout(() => wake(performance.now()), Math.max(16, next - now));
    }
    function refresh() {
      if (disposed) return;
      cancel(); const now = performance.now();
      machine.configure(latest.current.state.unlocked, allowed(), now); paint(now); lastPaint = now;
      if (allowed()) {
        const next = machine.nextWakeAt(now);
        if (next <= now) frame = requestAnimationFrame(wake);
        else if (Number.isFinite(next)) timer = setTimeout(() => wake(performance.now()), Math.max(16, next - now));
      }
    }
    controls.current = { refresh, receive: () => { const now = performance.now(); machine.configure(latest.current.state.unlocked, allowed(), now); if (latest.current.event) machine.accept(latest.current.event, now); else machine.cancel(now); refresh(); } };
    reduced.addEventListener("change", refresh); phone.addEventListener("change", refresh); document.addEventListener("visibilitychange", refresh);
    refresh();
    return () => { disposed = true; cancel(); machine.dispose(); controls.current = null; reduced.removeEventListener("change", refresh); phone.removeEventListener("change", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [sceneKey]);
  useEffect(() => { controls.current?.refresh(); }, [motion, unlockedKey, hasTasks]);
  useEffect(() => { controls.current?.receive(); }, [event]);
  return snapshot.sceneKey === sceneKey ? snapshot : { residents: [], celebrating: false };
}

function ResidentSprite({ playback, anchor }: { playback: ResidentPlayback; anchor: ResidentAnchor }) {
  const asset = RESIDENT_ASSETS[playback.id], pose = residentScenePose(playback, anchor);
  const bird = playback.id === "bird", butterfly = playback.id === "butterfly";
  const facing = bird ? (anchor.flightX < 0 ? -1 : 1) : playback.id === "squirrel" && playback.moving ? (anchor.rootDirection ?? 1) * (playback.phase > .7 ? -1 : 1) : playback.direction;
  const image = (pose: number, opacity: number) => <svg key={pose} x={-asset.width * asset.anchor[0]} y={-asset.width * asset.anchor[1]} width={asset.width} height={asset.width} viewBox={`${pose % asset.columns * asset.cell} ${Math.floor(pose / asset.columns) * asset.cell} ${asset.cell} ${asset.cell}`} overflow="hidden" opacity={opacity} aria-hidden="true"><image href={asset.src} width={asset.cell * asset.columns} height={asset.cell * Math.ceil(asset.frames / asset.columns)}/></svg>;
  return <g className={`forest-resident resident-${playback.id}`} data-resident-id={playback.id} data-resident-moving={pose.moving} data-resident-behavior={pose.behavior} transform={`translate(${pose.x} ${pose.depth})`} opacity={playback.opacity} aria-hidden="true" pointerEvents="none">
    {!bird && <ellipse className="forest-resident-shadow" cx={0} cy={1} rx={butterfly ? 3 : asset.width * .2} ry={butterfly ? 1 : 1.8} opacity={butterfly ? .45 : 1}/>}
    <g transform={`translate(0 ${pose.y - pose.depth})${facing < 0 ? " scale(-1 1)" : ""}`}>
      {image(pose.frame, 1 - pose.mix)}
      {pose.mix > 0 && pose.nextFrame !== pose.frame && image(pose.nextFrame, pose.mix)}
    </g>
  </g>;
}

export function ForestResidents({ state, event, motion, sceneKey, cells, trees, hasTasks }: { state: ForestResidentsState; event: ForestResidentEvent | null; motion: boolean; sceneKey: string; cells: ForestResidentCell[]; trees: ForestResidentTree[]; hasTasks: boolean }) {
  const snapshot = useResidentMotion(state, event, motion, sceneKey, hasTasks);
  const anchors = anchorsFor(cells, sceneKey, trees), glowId = useId().replaceAll(":", "");
  const ground = snapshot.residents.filter(item => residentScenePose(item, anchors[item.id]).layer === "ground");
  const layers = [
    ...trees.map(tree => ({ key: `tree-${tree.key}`, x: tree.x, depth: tree.depth, content: tree.content })),
    ...ground.map(playback => { const anchor = anchors[playback.id], pose = residentScenePose(playback, anchor); return { key: `resident-${playback.id}`, x: pose.x, depth: pose.depth, content: <ResidentSprite playback={playback} anchor={anchor}/> }; }),
  ].sort((a, b) => a.depth - b.depth || a.x - b.x);
  const centerX = cells.reduce((sum, cell) => sum + (cell.col - cell.row) * 48, 0) / Math.max(1, cells.length);
  const centerY = cells.reduce((sum, cell) => sum + (cell.col + cell.row) * 25, 0) / Math.max(1, cells.length);
  return <>
    {snapshot.celebrating && <g className="forest-resident-celebration" aria-hidden="true" pointerEvents="none"><defs><radialGradient id={`${glowId}-resident-glow`}><stop stopColor="#ecedac" stopOpacity=".3"/><stop offset="1" stopColor="#e8edb0" stopOpacity="0"/></radialGradient></defs><ellipse cx={centerX} cy={centerY} rx={Math.max(130, cells.length * 3)} ry={Math.max(75, cells.length * 1.8)} fill={`url(#${glowId}-resident-glow)`}/></g>}
    {layers.map(layer => <g key={layer.key}>{layer.content}</g>)}
    {snapshot.residents.filter(item => residentScenePose(item, anchors[item.id]).layer === "air").map(playback => <ResidentSprite key={playback.id} playback={playback} anchor={anchors[playback.id]}/>)}
  </>;
}

export function ForestResidentLegend({ state }: { state: ForestResidentsState }) {
  return <div className="forest-resident-legend"><strong>森林居民</strong><p>按全部任务的平均进度解锁，各片森林共用。解锁后永久保留，狐狸偶尔来访。</p><div className="forest-resident-thresholds">{RESIDENT_IDS.map(id => <span key={id} data-unlocked={state.unlocked.includes(id)}><span>{RESIDENT_NAMES[id]} · {RESIDENT_THRESHOLDS[id]}%</span><small>{state.unlocked.includes(id) ? "已解锁" : "未解锁"}</small></span>)}</div><small className="forest-resident-celebration-label">全部任务完成时，森林短暂庆祝。</small></div>;
}
