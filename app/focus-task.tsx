"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { ArrowLeft, BookOpen, Check, ChevronLeft, ChevronRight, CloudCheck, PanelRightClose, PanelRightOpen, CloudRain, Wind } from "lucide-react";
import { Dialog, DialogPortal, DialogOverlay, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ancestors, type QuestionPatch, type StudyNode } from "@/lib/notebook";
import { questionSubject, subjectStyles, TREE_STYLES } from "@/lib/forest";
import { windowGrowthStage } from "@/lib/rain-window-art";
import type { ProgressIntent } from "@/lib/progress-feedback";
import type { PetConfirmationEvent } from "@/lib/progress-confirmation";
import { focusTaskNeighbors } from "@/lib/focus-task-flow";
import { BackgroundAudioQuickControl, type useBackgroundAudio } from "./background-audio";
import { TaskProgressControls } from "./task-progress";
import { RainWindowScene } from "./rain-window-scene";
import type { FocusMotion } from "@/lib/rain-window-art";
import "./focus-task.css";
import { useFocusGrowthFeedback } from "./focus-growth-feedback";
import { FocusCountdown } from "./focus-countdown";
import type { FocusCountdownController } from "./use-focus-countdown";

type Props = {
  node: StudyNode;
  nodes: StudyNode[];
  audio: ReturnType<typeof useBackgroundAudio>;
  countdown: FocusCountdownController;
  saveLabel: string;
  saveError?: string;
  motion: boolean;
  notes: ReactNode;
  onChange: (patch: QuestionPatch, intent?: ProgressIntent) => void;
  onCommit: (celebrate?: boolean) => void;
  onClose: () => void;
  onNavigate: (id: string, fromId: string, session: number) => void;
  onStep: (direction: 1 | -1) => void;
  session: number;
  generation: number;
  petEvent: PetConfirmationEvent | null;
  petCancelRevision: number;
};

export function FocusTask({ node, nodes, audio, countdown, saveLabel, saveError, motion, notes, onChange, onCommit, onClose, onNavigate, onStep, session, generation, petEvent, petCancelRevision }: Props) {
  const [panelOpen, setPanelOpen] = useState(false);
  const focusSurface = useRef<HTMLDivElement>(null);
  const focusHeaderObserver = useRef<ResizeObserver | null>(null);
  const attachFocusHeader = useCallback((header: HTMLElement | null) => {
    focusHeaderObserver.current?.disconnect();
    focusHeaderObserver.current = null;
    if (!header) return;
    const measure = () => header.closest<HTMLElement>(".task-focus-dialog")?.style.setProperty("--focus-header-height", `${Math.ceil(header.getBoundingClientRect().height)}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    focusHeaderObserver.current = observer;
  }, []);
  const leaving = useRef(false);
  const [motionMode, setMotionMode] = useState<FocusMotion>(motion ? "lively" : "static");
  const growthFeedback = useFocusGrowthFeedback({ taskId: node.id, generation, session }, petEvent, petCancelRevision, motionMode, panelOpen);
  const motionEnabled = motionMode !== "static";
  const exitButton = useRef<HTMLButtonElement>(null);
  const panelButton = useRef<HTMLButtonElement>(null);
  const panelScroll = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const pendingNavigation = useRef<string | null>(null);
  const navigationFrame = useRef(0);
  const neighbors = focusTaskNeighbors(nodes, node);
  const subject = questionSubject(nodes, node);
  const style = subjectStyles(nodes).get(subject?.id ?? "") ?? TREE_STYLES[0];
  const progress = node.progress ?? 0;
  const stage = windowGrowthStage(progress);
  const path = ancestors(nodes, node.parentId).map(item => item.title).join(" / ");
  useEffect(() => { if (panelScroll.current) panelScroll.current.scrollTop = 0; pendingNavigation.current = null; return () => { if(navigationFrame.current)cancelAnimationFrame(navigationFrame.current); navigationFrame.current=0; }; }, [node.id,session]);
  const dragging = () => !!panelScroll.current?.querySelector(".progress-ring.is-dragging,[data-progress-dragging=true]");
  async function navigate(id: string) {
    if (composing.current) { pendingNavigation.current = id; return; }
    if (leaving.current) return; leaving.current = true;
    try { onCommit(!dragging()); onNavigate(id,node.id,session); }
    finally { leaving.current = false; }
  }
  async function exitFocus() { if (leaving.current) return; leaving.current = true; try { onClose(); } finally { leaving.current = false; } }

  useEffect(() => {
    try {
      const saved = localStorage.getItem("zhidu-focus-motion-v2");
      if (saved === "static" || saved === "gentle" || saved === "lively") setMotionMode(saved);
      else if (localStorage.getItem("zhidu-focus-motion-v1") === "false") setMotionMode("static");
    } catch { /* Motion is an optional device preference. */ }
  }, []);

  function toggleMotion() {
    const next: FocusMotion = motionMode === "static" ? "gentle" : motionMode === "gentle" ? "lively" : "static";
    setMotionMode(next);
    try { localStorage.setItem("zhidu-focus-motion-v2", next); } catch { /* Optional preference. */ }
  }

  function changePanel(open: boolean) {
    if (!open) onCommit(!dragging());
    setPanelOpen(open);
    if (!open) requestAnimationFrame(() => panelButton.current?.focus({ preventScroll: true }));
  }

  return <Dialog open onOpenChange={open => { if (!open) void exitFocus(); }}>
    <DialogPortal>
    <DialogOverlay />
    {/* A viewport surface has no centered-dialog translation or zoom animation. */}
    <DialogPrimitive.Content ref={focusSurface} data-slot="dialog-content" className={`task-focus-dialog ${motionEnabled ? "" : "focus-still"}`}
      data-tree-style={style.id}
      onOpenAutoFocus={event => { event.preventDefault(); exitButton.current?.focus({ preventScroll: true }); }}
      onCloseAutoFocus={event => event.preventDefault()}
      onEscapeKeyDown={event => {
        if (event.isComposing || event.keyCode === 229) { event.preventDefault(); return; }
        if (document.querySelector('.countdown-settings[data-state="open"]')) { event.preventDefault(); return; }
        if (panelOpen) { event.preventDefault(); changePanel(false); }
      }}
      onPointerDownOutside={event => event.preventDefault()}
      onCompositionStartCapture={() => { composing.current = true; }}
      onCompositionEndCapture={() => {
        composing.current = false;
        const id = pendingNavigation.current; pendingNavigation.current = null;
        if (id) navigationFrame.current=requestAnimationFrame(() => { navigationFrame.current=0; navigate(id); });
      }}
      onKeyDownCapture={event => {
        if ((event.key !== "ArrowUp" && event.key !== "ArrowDown") || event.ctrlKey || event.metaKey || event.altKey || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
        const target = event.target as HTMLElement;
        if (target.closest(".focus-countdown,.compact-countdown")) return;
        if (target.closest("input,textarea,select,[contenteditable=true],[role=menu],[role=menuitem],[role=combobox],[role=listbox],[role=dialog]:not(.task-focus-dialog),[data-slot=popover-content]")) return;
        if (target.closest("[role=slider]") && !target.closest(".progress-ring")) return;
        event.preventDefault(); event.stopPropagation(); if(!dragging())onStep(event.key === "ArrowUp" ? 1 : -1);
      }}
      onKeyDown={event => {
        const target = event.target as HTMLElement;
        if (target.closest(".focus-countdown,.compact-countdown")) return;
        if (event.ctrlKey || event.metaKey || event.altKey || composing.current || event.nativeEvent.isComposing || event.keyCode===229 || target.closest("input, textarea, select, [contenteditable=true], [role=menu],[role=menuitem],[role=combobox],[role=listbox],[role=dialog]:not(.task-focus-dialog), [data-slot=popover-content]")) return;
        if (event.key.toLowerCase() === "t") { event.preventDefault(); changePanel(!panelOpen); }
      }}>
      <header ref={attachFocusHeader} className="focus-header">
        <div className="focus-heading"><span className="focus-eyebrow"><CloudRain size={15}/>专注中</span><DialogTitle>{node.title}</DialogTitle><DialogDescription>{path || "我的学习森林"}</DialogDescription>
          <div className="focus-growth-label" aria-live="polite"><span>{style.name}</span><span className={growthFeedback.event ? "focus-confirmation-label" : undefined} role={growthFeedback.event ? "status" : undefined}>{growthFeedback.event ? `${growthFeedback.event.kind === "complete" ? "任务完成 · " : growthFeedback.event.kind === "milestone" ? `${stage.name} · ` : ""}${growthFeedback.event.gain ?? "已记录进展"}` : stage.name}</span><strong>{progress === 100 && <Check size={13}/>}<span>{progress}<small>%</small></span></strong>{node.progressMode === "count" && (node.targetCount ?? 0) > 0 && <small>{node.completedCount ?? 0} / {node.targetCount} 项</small>}</div>
          <nav className="focus-task-navigation" aria-label="同文件夹任务切换"><button type="button" disabled={!neighbors.previous} aria-label="上一项任务" title={neighbors.previous?.title} onClick={() => neighbors.previous && navigate(neighbors.previous.id)}><ChevronLeft size={15}/><span>上一项</span></button><span>{neighbors.position} / {neighbors.total}</span><button type="button" disabled={!neighbors.next} aria-label="下一项任务" title={neighbors.next?.title} onClick={() => neighbors.next && navigate(neighbors.next.id)}><span>下一项</span><ChevronRight size={15}/></button></nav>
        </div>
        <div className="focus-header-actions"><button type="button" className="focus-motion-button" aria-label={`动态强度：${motionMode === "static" ? "静态" : motionMode === "gentle" ? "柔和" : "明显"}，点击切换`} title="点击切换：静态、柔和、明显；遵循系统减少动态设置" onClick={toggleMotion}><Wind size={17}/><span>{motionMode === "static" ? "静态画面" : motionMode === "gentle" ? "柔和动态" : "明显动态"}</span></button><button ref={exitButton} type="button" className="focus-exit" onClick={() => void exitFocus()}><ArrowLeft size={16}/><span>退出专注</span></button></div>
        <FocusCountdown timer={countdown}/>
      </header>
      <Collapsible open={panelOpen} onOpenChange={changePanel} className="focus-layout" data-panel-open={panelOpen}>
        <RainWindowScene species={style} progress={progress} title={node.title} motion={motionMode} panelOpen={panelOpen} onToggleTask={() => changePanel(!panelOpen)} onCloseTask={() => changePanel(false)} petScope={{taskId:node.id,session,generation}} petEvent={petEvent} petCancelRevision={petCancelRevision}/>
        <CollapsibleContent forceMount asChild><aside id="focus-task-panel" className="focus-task-panel" hidden={!panelOpen} aria-label="当前任务面板">
          <div className="focus-panel-heading"><div><BookOpen size={18}/><h2>当前任务</h2></div><CollapsibleTrigger asChild><button type="button" aria-label="隐藏任务面板"><PanelRightClose size={18}/></button></CollapsibleTrigger></div>
          <div ref={panelScroll} className="focus-panel-scroll"><section className="focus-progress-section"><div className="focus-progress-heading"><h3>完成进度</h3><strong>{progress}<small>%</small></strong></div><TaskProgressControls key={node.id} node={node} enabled={panelOpen} compact showRing onChange={onChange} onCommit={onCommit}/></section>{notes}</div>
        </aside></CollapsibleContent>
        <footer className="focus-toolbar"><BackgroundAudioQuickControl audio={audio}/><span className={`focus-save ${saveError ? "has-error" : ""}`} role="status"><CloudCheck size={15}/>{saveError ? "保存未完成，请展开任务查看" : saveLabel}</span><div className="focus-toolbar-actions"><CollapsibleTrigger asChild><button ref={panelButton} type="button" className={`focus-task-toggle ${panelOpen ? "is-open" : ""}`} aria-label={panelOpen ? "隐藏任务面板" : "显示任务面板"}>{panelOpen ? <PanelRightClose size={19}/> : <PanelRightOpen size={19}/>}<span>{panelOpen ? "隐藏任务" : "显示任务"}</span><kbd>T</kbd></button></CollapsibleTrigger></div></footer>
      </Collapsible>
    </DialogPrimitive.Content>
    </DialogPortal>
  </Dialog>;
}
