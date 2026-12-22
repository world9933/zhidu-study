"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Check, Headphones, Sparkles, Star, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Notebook, StudyNode } from "@/lib/notebook";
import { DEFAULT_FEEDBACK, describeProgressReward, parseFeedbackPreferences, type FeedbackPreferences, type ProgressIntent, type ProgressReward } from "@/lib/progress-feedback";
import { ProgressSound, rewardSoundDuration } from "@/lib/progress-sound";
import { ProgressConfirmationQueue, type FocusScope, type PetConfirmationEvent } from "@/lib/progress-confirmation";
import { BackgroundAudioSettings, useBackgroundAudio } from "./background-audio";
import "./progress-feedback.css";

const PREFERENCE_KEY = "zhidu-feedback-v1";
type VisibleReward = ProgressReward & { sequence: number; animate: boolean; focused: boolean };

export function useProgressFeedback(notebook: RefObject<Notebook>, generation: number, loaded: boolean, background?: Pick<ReturnType<typeof useBackgroundAudio>, "duck" | "releaseDuck">) {
  const backgroundRef = useRef(background); backgroundRef.current = background;
  const [preferences, setPreferences] = useState<FeedbackPreferences>(DEFAULT_FEEDBACK);
  const preferencesRef = useRef(preferences);
  const [reward, setReward] = useState<VisibleReward | null>(null);
  const rewardRef = useRef<VisibleReward | null>(null);
  const [audioNotice, setAudioNotice] = useState("");
  const audio = useRef<ProgressSound | null>(null);
  if (!audio.current) audio.current = new ProgressSound();
  const queue = useRef(new ProgressConfirmationQueue());
  const focusScope = useRef<FocusScope | null>(null);
  const [petEvent, setPetEvent] = useState<PetConfirmationEvent | null>(null);
  const [petCancelRevision, setPetCancelRevision] = useState(0);
  const petSequence = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sequence = useRef(0);
  const residentAnnotation = useRef<{ names: string[]; complete: boolean; expires: number } | null>(null);
  const previewToken = useRef(0);
  const activeTasks = useRef(new Set<string>());
  const activeComplete = useRef(false);
  const generationRef = useRef(generation); generationRef.current = generation;
  const alive = useRef(true);

  const clear = useCallback(() => {
    residentAnnotation.current = null;
    previewToken.current++;
    activeTasks.current.clear();
    activeComplete.current = false;
    queue.current.reset(generationRef.current, focusScope.current);
    setPetEvent(null); setPetCancelRevision(value => value + 1);
    if (timer.current) clearTimeout(timer.current);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    timer.current = null; hideTimer.current = null;
    rewardRef.current = null; setReward(null); audio.current?.stop(); backgroundRef.current?.releaseDuck();
  }, []);

  useEffect(() => {
    alive.current = true;
    try { const restored = parseFeedbackPreferences(JSON.parse(localStorage.getItem(PREFERENCE_KEY) || "{}")); preferencesRef.current = restored; setPreferences(restored); } catch { /* Optional device preference. */ }
    const unlock = (event: Event) => {
      if (preferencesRef.current.sound && event.target instanceof Element && event.target.closest(".task-progress-controls, .progress-ring, .outline-check, .prompt-line-checkbox, .prompt-line-count")) void audio.current?.arm();
    };
    document.addEventListener("pointerdown", unlock, true);
    document.addEventListener("keydown", unlock, true);
    return () => {
      alive.current = false;
      previewToken.current++; activeTasks.current.clear();
      document.removeEventListener("pointerdown", unlock, true); document.removeEventListener("keydown", unlock, true);
      if (timer.current) clearTimeout(timer.current); if (hideTimer.current) clearTimeout(hideTimer.current);
      queue.current.reset(generationRef.current); audio.current?.dispose(); backgroundRef.current?.releaseDuck();
    };
  }, []);
  useEffect(() => { clear(); }, [generation, loaded, clear]);
  useEffect(() => {
    const hide = () => { if (document.hidden) clear(); };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, [clear]);

  function setFocusScope(scope: FocusScope | null) { focusScope.current = scope; clear(); }
  function arm() { if (preferencesRef.current.sound) void audio.current?.arm(); }

  function updatePreferences(patch: Partial<FeedbackPreferences>) {
    previewToken.current++;
    const next = { ...preferencesRef.current, ...patch };
    preferencesRef.current = next; setPreferences(next); setAudioNotice("");
    try { localStorage.setItem(PREFERENCE_KEY, JSON.stringify(next)); } catch { /* Notebook saving remains independent. */ }
    if (!next.sound || !next.volume) { audio.current?.stop(); backgroundRef.current?.releaseDuck(); }
    else void audio.current?.arm();
    if (!next.effects) { rewardRef.current = null; setReward(null); setPetEvent(null); setPetCancelRevision(value => value + 1); }
  }

  const emit = useCallback((next: ProgressReward, taskIds = [next.taskId], playSound = true) => {
    if (!alive.current || document.visibilityState === "hidden") return false;
    const residents = residentAnnotation.current;
    if (residents && residents.expires > Date.now()) {
      const detail = next.detail.replace(/ · (?:新居民：.*|森林全部任务已完成)$/, "");
      next = { ...next,
        ...(residents.complete ? { kind: "complete", heading: "森林已长成！" } : {}),
        detail: `${detail} · ${residents.names.length ? `新居民：${residents.names.join("、")}` : "森林全部任务已完成"}` };
    }
    // Drain later confirmations without cutting short a completed task's
    // melody, ducking, or four-second celebration across operation batches.
    if (next.kind !== "complete" && activeComplete.current) return false;
    const settings = preferencesRef.current;
    activeTasks.current = new Set(taskIds);
    activeComplete.current = next.kind === "complete";
    const played = playSound && settings.sound ? audio.current?.play(next.kind, settings.volume) ?? false : false;
    if (played) backgroundRef.current?.duck(rewardSoundDuration(next.kind));
    if (settings.effects) {
      let staticFocus = false;
      try { staticFocus = !!focusScope.current && localStorage.getItem("zhidu-focus-motion-v2") === "static"; } catch { /* Optional preference. */ }
      const visible = { ...next, sequence: ++sequence.current, animate: !staticFocus && !matchMedia("(prefers-reduced-motion: reduce)").matches, focused: !!focusScope.current };
      rewardRef.current = visible; setReward(visible);
    }
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => { activeTasks.current.clear(); activeComplete.current = false; rewardRef.current = null; setReward(null); }, next.kind === "complete" ? 4000 : next.kind === "milestone" ? 1800 : 2100);
    return played;
  }, []);

  // Fold a persisted resident award into the current progress card. The
  // normal 180ms progress confirmation may arrive later, and inherits it.
  function announceResidents(names: string[], complete: boolean) {
    if (!preferencesRef.current.effects || document.hidden) return;
    const previous = residentAnnotation.current;
    const current = previous && previous.expires > Date.now() ? previous : null;
    residentAnnotation.current = { names: [...new Set([...(current?.names ?? []), ...names])],
      complete: complete || !!current?.complete, expires: Date.now() + (complete ? 4000 : 2100) };
    const visible = rewardRef.current;
    emit(visible ?? { taskId: "forest-residents", taskTitle: "学习森林", kind: complete ? "complete" : "milestone",
      heading: complete ? "森林已长成！" : "新居民来啦", detail: "每一点推进，都让森林更鲜活", progress: complete ? 100 : 0 },
      visible ? [...activeTasks.current] : ["forest-residents"], false);
  }

  function stage(before: StudyNode, after: StudyNode, intent: ProgressIntent) {
    const cancelled = queue.current.stage(before, after, intent);
    if (cancelled && focusScope.current?.taskId === before.id) { setPetEvent(null); setPetCancelRevision(value => value + 1); }
    if (cancelled && activeTasks.current.has(before.id)) {
      activeTasks.current.clear(); activeComplete.current = false; rewardRef.current = null; setReward(null); audio.current?.stop(); backgroundRef.current?.releaseDuck();
    }
  }

  function commit(taskId: string, celebrate = true) {
    queue.current.commit(taskId, notebook.current.nodes.find(node => node.id === taskId && node.kind === "question"), celebrate);
    if (!celebrate) {
      if (focusScope.current?.taskId === taskId) { setPetEvent(null); setPetCancelRevision(value => value + 1); }
      if (activeTasks.current.has(taskId)) { activeTasks.current.clear(); activeComplete.current = false; rewardRef.current = null; setReward(null); audio.current?.stop(); backgroundRef.current?.releaseDuck(); }
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    // One chime after a rapid run of clicks/keys, and after a drag is released.
    timer.current = setTimeout(() => {
      timer.current = null;
      const accepted = queue.current.drain(notebook.current.nodes);
      const rewards = accepted.map(item => item.reward);
      const scope = focusScope.current;
      const pet = accepted.find(item => scope && item.reward.taskId === scope.taskId && item.scope?.generation === scope.generation && item.scope?.session === scope.session);
      if (pet && scope && !document.hidden && preferencesRef.current.effects) setPetEvent({ ...scope, sequence: ++petSequence.current, kind: pet.reward.kind, gain: pet.reward.gain, progress: pet.reward.progress });
      const priority = { progress: 0, milestone: 1, complete: 2 };
      rewards.sort((a, b) => priority[b.kind] - priority[a.kind]);
      if (rewards.length > 1) {
        const completed = rewards.filter(item => item.kind === "complete").length;
        emit({ ...rewards[0], taskTitle: `${rewards.length} 项任务有了新进展`, heading: completed ? `完成 ${completed} 项任务！` : "又推进了一步！" }, rewards.map(item => item.taskId));
      } else if (rewards[0]) emit(rewards[0]);
    }, 180);
  }

  async function preview() {
    const token = ++previewToken.current, startedIn = generationRef.current;
    if (preferencesRef.current.sound) await audio.current?.arm();
    if (!alive.current || token !== previewToken.current || startedIn !== generationRef.current) return;
    const played = emit({ taskId: "preview", taskTitle: "完成效果预览", kind: "complete", heading: "任务完成！", detail: "100% · 一份努力，一次收获", progress: 100 });
    if (alive.current) setAudioNotice(!preferencesRef.current.sound ? "音效已关闭，当前只预览动画。" : !preferencesRef.current.volume ? "音量为 0，可调大后再试听。" : played ? "已播放完成旋律，可继续调整音量。" : "暂时无法播放声音，请检查浏览器或设备的声音设置。");
  }

  return { reward, preferences, updatePreferences, stage, commit, clear, preview, audioNotice, setFocusScope, arm, petEvent, petCancelRevision, announceResidents };
}

type Feedback = ReturnType<typeof useProgressFeedback>;
export function ProgressFeedbackSettings({ feedback, background }: { feedback: Feedback; background: ReturnType<typeof useBackgroundAudio> }) {
  const { preferences, updatePreferences } = feedback;
  const [tab, setTab] = useState("background");
  const backgroundPlaying = background.status === "playing" && background.preferences.volume > 0;
  return <Dialog onOpenChange={open => { if (open) setTab("background"); }}><DialogTrigger asChild><button type="button" className={`feedback-settings-button ${backgroundPlaying ? "has-background-audio" : ""}`} aria-label="背景音与进度反馈设置" title="背景音、进度音效与特效"><Headphones size={16}/><span>背景音</span><small>{background.enabled ? "已开启" : "关闭"}</small></button></DialogTrigger>
    <DialogContent className="feedback-settings-dialog paper-theme"><DialogHeader><DialogTitle>声音与反馈</DialogTitle><DialogDescription>选一份安静的陪伴，也为每次推进留一点回响。</DialogDescription></DialogHeader>
      <Tabs value={tab} onValueChange={setTab} className="feedback-tabs"><TabsList aria-label="声音设置分类"><TabsTrigger value="background"><Headphones size={15}/>背景音</TabsTrigger><TabsTrigger value="feedback"><Sparkles size={15}/>进度反馈</TabsTrigger></TabsList><TabsContent value="feedback" className="feedback-tab-panel">
      <div className="feedback-setting-row"><label htmlFor="reward-sound"><strong>进度音效</strong><span>清脆短音与完成旋律</span></label><Switch id="reward-sound" checked={preferences.sound} onCheckedChange={sound => updatePreferences({ sound })}/></div>
      <div className="feedback-volume"><div><span>音量</span><strong>{preferences.volume}%</strong></div><Slider aria-label="进度音效音量" min={0} max={100} step={5} value={[preferences.volume]} disabled={!preferences.sound} onValueChange={([volume]) => updatePreferences({ volume })}/></div>
      <div className="feedback-setting-row"><label htmlFor="reward-effects"><strong>庆祝特效</strong><span>进度提示、星光与完成粒子</span></label><Switch id="reward-effects" checked={preferences.effects} onCheckedChange={effects => updatePreferences({ effects })}/></div>
      <div className="feedback-setting-row"><label htmlFor="resident-motion"><strong>居民动态</strong><span>森林里的安静活动，关闭后保留静态居民</span></label><Switch id="resident-motion" checked={preferences.residentMotion} onCheckedChange={residentMotion => updatePreferences({ residentMotion })}/></div>
      <p className="feedback-settings-note">在记录进展后播放。连续操作会合并提示，声音与动画可以分别关闭。</p>
      <Button type="button" className="feedback-preview-button" onClick={() => void feedback.preview()}><Sparkles size={16}/>体验完成效果</Button>
      {feedback.audioNotice && <p className="feedback-audio-notice" role="status">{feedback.audioNotice}</p>}
      </TabsContent><TabsContent value="background" className="feedback-tab-panel"><BackgroundAudioSettings audio={background}/></TabsContent></Tabs>
    </DialogContent>
  </Dialog>;
}

export function ProgressFeedbackLayer({ reward }: { reward: VisibleReward | null }) {
  if (!reward) return null;
  const Icon = reward.kind === "complete" ? Trophy : reward.kind === "milestone" ? Star : Check;
  return <div className={`progress-reward reward-${reward.kind}${reward.animate ? "" : " reward-static"}${reward.focused ? " reward-in-focus" : ""}`} key={reward.sequence} role="status" aria-live="polite" data-reward-kind={reward.kind}>
    {reward.animate && <div className="reward-particles" aria-hidden="true">{Array.from({ length: reward.kind === "complete" ? 10 : 5 }, (_, index) => <i key={index} style={{ "--particle-x": `${Math.cos(index * 2.399) * (55 + index * 6)}px`, "--particle-y": `${Math.sin(index * 2.399) * (45 + index * 4)}px`, "--particle-turn": `${index * 73}deg`, "--particle-delay": `${index % 4 * 35}ms` } as CSSProperties}/>)}</div>}
    <div className="reward-emblem" aria-hidden="true"><Icon size={26} strokeWidth={1.8}/></div><div className="reward-copy"><small>{reward.taskTitle}</small><strong>{reward.heading}</strong><span>{reward.detail}</span></div>
  </div>;
}
