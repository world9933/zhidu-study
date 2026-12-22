"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Check, Clock3, Pause, Play, RotateCcw, Settings2, Volume2, VolumeX, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { FOCUS_MINUTE_STEP, MAX_FOCUS_MINUTES, MIN_FOCUS_MINUTES, normalizeFocusMinutes } from "@/lib/focus-countdown";
import { beginCountdownDialDrag, countdownDialArcRatio, countdownDialClickMinutes, countdownDialPointAngle, moveCountdownDialDrag, type CountdownDialDragState } from "@/lib/focus-countdown-dial";
import type { FocusCountdownController } from "./use-focus-countdown";
import "./focus-countdown.css";

type CountdownProps = { timer: FocusCountdownController };
const PRESET_MINUTES = [15, 25, 45, 60];
const DIAL_RADIUS = 82;
const DIAL_CIRCUMFERENCE = 2 * Math.PI * DIAL_RADIUS;
const DIAL_ARC = DIAL_CIRCUMFERENCE * 300 / 360;

function clockText(seconds: number) {
  const total = Math.max(0, Math.ceil(seconds));
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
    .map(value => String(value).padStart(2, "0")).join(":");
}

function timerStatus(timer: FocusCountdownController) {
  if (!timer.ready) return "正在恢复计时";
  if (timer.status === "finished") return "本轮专注完成";
  if (timer.status === "running") return "专注进行中";
  if (timer.status === "paused") return "已暂停";
  return "等待开始";
}

function actionFor(timer: FocusCountdownController) {
  if (timer.status === "running") return { label: "暂停", Icon: Pause, run: timer.pause };
  if (timer.status === "paused") return { label: "继续", Icon: Play, run: timer.resume };
  if (timer.status === "finished") return { label: "再来一轮", Icon: RotateCcw, run: timer.start };
  return { label: "开始专注", Icon: Play, run: timer.start };
}

function CountdownDial({ timer }: CountdownProps) {
  const editable = timer.ready && timer.status === "idle";
  const svgRef = useRef<SVGSVGElement>(null);
  const activePointer = useRef<{ id: number; target: SVGPathElement; drag: CountdownDialDragState } | null>(null);
  const fraction = countdownDialArcRatio(timer.remainingMs, timer.scaleMaxMinutes);
  const thumbAngle = (210 + fraction * 300) * Math.PI / 180;
  const thumbX = 105 + Math.sin(thumbAngle) * DIAL_RADIUS;
  const thumbY = 105 - Math.cos(thumbAngle) * DIAL_RADIUS;
  const dialStatus = !timer.ready ? "恢复计时中" : timer.status === "running" ? "专注中" : timer.status === "paused" ? "已暂停" : timer.status === "finished" ? "已完成" : "拖动设时";

  function releasePointer() {
    const active = activePointer.current;
    activePointer.current = null;
    if (active?.target.hasPointerCapture(active.id)) active.target.releasePointerCapture(active.id);
  }

  useEffect(() => () => releasePointer(), [editable]);

  function pointerAngle(event: PointerEvent<SVGPathElement>, requireRing: boolean) {
    const bounds = svgRef.current?.getBoundingClientRect();
    if (!bounds) return null;
    return countdownDialPointAngle(event.clientX - bounds.left, event.clientY - bounds.top, bounds.width, requireRing);
  }

  function movePointer(event: PointerEvent<SVGPathElement>) {
    const active = activePointer.current;
    if (!editable || !active || active.id !== event.pointerId) return;
    const angle = pointerAngle(event, false);
    if (angle === null) return;
    const next = moveCountdownDialDrag(active.drag, angle);
    active.drag = next.state;
    if (next.minutes !== timer.durationMinutes) timer.setDuration(next.minutes);
  }

  function handleKeyDown(event: KeyboardEvent<SVGSVGElement>) {
    event.stopPropagation();
    if (!editable || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    let next = timer.durationMinutes;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") next += FOCUS_MINUTE_STEP;
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") next -= FOCUS_MINUTE_STEP;
    else if (event.key === "PageUp") next += FOCUS_MINUTE_STEP;
    else if (event.key === "PageDown") next -= FOCUS_MINUTE_STEP;
    else if (event.key === "Home") next = MIN_FOCUS_MINUTES;
    else if (event.key === "End") next = MAX_FOCUS_MINUTES;
    else return;
    event.preventDefault();
    timer.setDuration(normalizeFocusMinutes(next));
  }

  return <div className="focus-countdown-dial-area">
    <svg ref={svgRef} className="focus-countdown-dial" viewBox="0 0 210 210"
      role="slider" tabIndex={editable ? 0 : -1} aria-label="专注时长圆盘，每格 5 分钟"
      aria-valuemin={editable ? Math.min(MIN_FOCUS_MINUTES, timer.durationMinutes) : 0} aria-valuemax={timer.scaleMaxMinutes}
      aria-valuenow={editable ? timer.durationMinutes : Math.max(0, timer.remainingMs / 60_000)}
      aria-valuetext={editable ? `${timer.durationMinutes} 分钟，可设 5 至 120 分钟` : `剩余 ${clockText(timer.remainingMs / 1000)}，${dialStatus}`}
      aria-disabled={!editable} aria-orientation="horizontal" onKeyDown={handleKeyDown}>
      <circle className="focus-countdown-dial-track" cx="105" cy="105" r={DIAL_RADIUS}
        strokeDasharray={`${DIAL_ARC} ${DIAL_CIRCUMFERENCE}`} transform="rotate(120 105 105)" />
      {fraction > 0 && <circle className="focus-countdown-dial-fill" cx="105" cy="105" r={DIAL_RADIUS}
        data-arc-ratio={fraction} strokeDasharray={`${fraction * DIAL_ARC} ${DIAL_CIRCUMFERENCE}`} transform="rotate(120 105 105)" />}
      {Array.from({ length: 25 }, (_, index) => {
        const angle = (210 + index / 24 * 300) * Math.PI / 180;
        const major = index % 6 === 0;
        return <g key={index}><line className={major ? "focus-countdown-dial-tick is-major" : "focus-countdown-dial-tick"}
          x1={105 + Math.sin(angle) * (major ? 67 : 70)} y1={105 - Math.cos(angle) * (major ? 67 : 70)}
          x2={105 + Math.sin(angle) * 76} y2={105 - Math.cos(angle) * 76} />
          {major && <text className="focus-countdown-dial-label" x={105 + Math.sin(angle) * 101} y={105 - Math.cos(angle) * 101 + 4} textAnchor="middle">{index * FOCUS_MINUTE_STEP}</text>}</g>;
      })}
      {editable && <><circle className="focus-countdown-dial-thumb-halo" cx={thumbX} cy={thumbY} r="11"/><circle className="focus-countdown-dial-thumb" cx={thumbX} cy={thumbY} r="6.5"/></>}
      <text className="focus-countdown-dial-status" x="105" y="109" textAnchor="middle">{dialStatus}</text>
      <text className="focus-countdown-dial-unit" x="105" y="192" textAnchor="middle">分钟</text>
      <path className="focus-countdown-dial-hit" d="M 64 176.014 A 82 82 0 1 1 146 176.014" aria-hidden="true"
        onPointerDown={event => {
          if (!editable || event.button !== 0 || activePointer.current) return;
          const angle = pointerAngle(event, true);
          if (angle === null) return;
          const drag = beginCountdownDialDrag(angle);
          const minutes = countdownDialClickMinutes(angle);
          if (!drag || minutes === null) return;
          event.preventDefault(); event.stopPropagation();
          activePointer.current = { id: event.pointerId, target: event.currentTarget, drag };
          event.currentTarget.setPointerCapture(event.pointerId);
          svgRef.current?.focus({ preventScroll: true });
          timer.setDuration(minutes);
        }}
        onPointerMove={movePointer}
        onPointerUp={event => { if (activePointer.current?.id !== event.pointerId) return; movePointer(event); releasePointer(); }}
        onPointerCancel={event => { if (activePointer.current?.id === event.pointerId) releasePointer(); }}
        onLostPointerCapture={event => { if (activePointer.current?.id === event.pointerId) activePointer.current = null; }}/>
    </svg>
    <div className="focus-countdown-adjustments" aria-label="按 5 分钟微调时长"><button type="button" disabled={!editable || timer.durationMinutes <= MIN_FOCUS_MINUTES} aria-label="减少 5 分钟" onClick={() => { if (editable) timer.setDuration(normalizeFocusMinutes(timer.durationMinutes - FOCUS_MINUTE_STEP)); }}>−5</button><span>{editable ? "每格 5 分钟" : "重置后可调整"}</span><button type="button" disabled={!editable || timer.durationMinutes >= MAX_FOCUS_MINUTES} aria-label="增加 5 分钟" onClick={() => { if (editable) timer.setDuration(normalizeFocusMinutes(timer.durationMinutes + FOCUS_MINUTE_STEP)); }}>+5</button></div>
  </div>;
}

function CountdownSettings({ timer }: CountdownProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(String(timer.durationMinutes));
  const titleId = useId();
  const helpId = useId();
  const inputId = useId();
  const parsed = Number(draft);
  const editable = timer.ready && timer.status === "idle";
  const valid = draft.trim() !== "" && Number.isFinite(parsed);
  const selectedMinutes = valid ? normalizeFocusMinutes(parsed) : normalizeFocusMinutes(timer.durationMinutes);

  function normalizeDraft() {
    setDraft(String(selectedMinutes));
  }

  return <Popover open={open && editable} onOpenChange={next => { if (next && editable) setDraft(String(timer.durationMinutes)); setOpen(next && editable); }}>
    <PopoverTrigger asChild><button type="button" className="focus-countdown-settings" disabled={!editable} aria-label="设置专注倒计时时长" title={editable ? "设置专注时长" : "重置本轮后可调整时长"}><Settings2 size={14} aria-hidden="true"/><span>设置</span></button></PopoverTrigger>
    <PopoverContent className="countdown-settings" side="bottom" align="start" sideOffset={10} collisionPadding={12}
      aria-labelledby={titleId} aria-describedby={helpId}
      onKeyDown={event => event.stopPropagation()}
      onEscapeKeyDown={event => { event.preventDefault(); event.stopPropagation(); setOpen(false); }}>
      <form noValidate className="countdown-settings-form" onSubmit={event => {
        event.preventDefault();
        if (!valid || !editable) return;
        setDraft(String(selectedMinutes));
        timer.setDuration(selectedMinutes);
        setOpen(false);
      }}>
        <div className="countdown-settings-heading"><h3 id={titleId}>留一段专注时间</h3><button type="button" className="countdown-settings-close" aria-label="取消设置" onClick={() => setOpen(false)}><X size={17} aria-hidden="true"/></button></div>
        <p id={helpId} className="countdown-settings-help">设置 5–120 分钟，每次调整 5 分钟。</p>
        <div className="countdown-settings-input-row"><label htmlFor={inputId}>专注时长</label><div className="countdown-settings-input-wrap"><input id={inputId} type="number" inputMode="numeric" min={MIN_FOCUS_MINUTES} max={MAX_FOCUS_MINUTES} step={FOCUS_MINUTE_STEP} required disabled={!editable} value={draft}
          onChange={event => setDraft(event.target.value)} onBlur={normalizeDraft} aria-describedby={helpId}/><span>分钟</span></div></div>
        <div className="countdown-settings-presets" aria-label="常用专注时长">{PRESET_MINUTES.map(minutes => <button key={minutes} type="button" disabled={!editable} aria-pressed={valid && selectedMinutes === minutes} onClick={() => setDraft(String(minutes))}>{minutes}<small> 分钟</small></button>)}</div>
        <p className="countdown-settings-note">{valid ? `将设为 ${selectedMinutes} 分钟，应用后等待开始。` : "输入分钟数后，将吸附至最近的 5 分钟档位。"}</p>
        <div className="countdown-settings-actions"><button type="button" className="countdown-settings-cancel" onClick={() => setOpen(false)}>取消</button><button type="submit" className="countdown-settings-apply" disabled={!valid || !editable}><Check size={15} aria-hidden="true"/>应用时长</button></div>
      </form>
    </PopoverContent>
  </Popover>;
}

export function FocusCountdown({ timer }: CountdownProps) {
  const action = actionFor(timer);
  const status = timerStatus(timer);
  return <section className="focus-countdown" data-status={timer.status} aria-label="专注倒计时" onKeyDown={event => event.stopPropagation()}>
    <div className="focus-countdown-heading"><span><Clock3 size={14} aria-hidden="true"/>专注倒计时</span><CountdownSettings timer={timer}/></div>
    <CountdownDial timer={timer}/>
    <div className="focus-countdown-display"><time className="focus-countdown-digits" role="timer" aria-label={`剩余时间 ${clockText(timer.remainingMs / 1000)}`} aria-live="off">{timer.ready ? clockText(timer.remainingMs / 1000) : "--:--:--"}</time><p className="focus-countdown-status" role="status" aria-live="polite"><span className="focus-countdown-status-dot" aria-hidden="true"/>{status}<span className="focus-countdown-duration"> · {timer.status === "running" || timer.status === "paused" ? "设定 " : ""}{timer.durationMinutes} 分钟</span></p></div>
    <div className="focus-countdown-controls"><button type="button" className="focus-countdown-primary" disabled={!timer.ready} onClick={action.run}><action.Icon size={15} aria-hidden="true"/>{action.label}</button><button type="button" className="focus-countdown-reset" disabled={!timer.ready || timer.status === "idle"} onClick={timer.reset} aria-label="重置本轮倒计时" title="重置本轮，等待重新开始"><RotateCcw size={15} aria-hidden="true"/></button><button type="button" className="focus-countdown-sound" aria-label={timer.soundEnabled ? "到时提示音已开启，点击关闭" : "到时提示音已关闭，点击开启"} title={timer.soundEnabled ? "到时轻响 · 点击关闭" : "提示音已关 · 点击开启"} aria-pressed={timer.soundEnabled} disabled={!timer.ready} onClick={() => timer.setSoundEnabled(!timer.soundEnabled)}>{timer.soundEnabled ? <Volume2 size={15} aria-hidden="true"/> : <VolumeX size={15} aria-hidden="true"/>}<span>{timer.soundEnabled ? "到时轻响" : "提示音已关"}</span></button></div>
  </section>;
}

export function CompactFocusCountdown({ timer }: CountdownProps) {
  const action = actionFor(timer);
  return <div className="compact-countdown" data-status={timer.status} role="group" aria-label="专注倒计时" onKeyDown={event => event.stopPropagation()}>
    <Clock3 className="compact-countdown-icon" size={14} aria-hidden="true"/>
    <div className="compact-countdown-readout"><time role="timer" aria-label={`剩余时间 ${clockText(timer.remainingMs / 1000)}`} aria-live="off">{timer.ready ? clockText(timer.remainingMs / 1000) : "--:--:--"}</time><span className="compact-countdown-status" role="status" aria-live="polite">{timer.status === "finished" ? "本轮完成" : timer.status === "paused" ? "已暂停" : "专注倒计时"}</span></div>
    <button type="button" className="compact-countdown-action" disabled={!timer.ready} aria-label={`${action.label}倒计时`} title={action.label} onClick={action.run}><action.Icon size={14} aria-hidden="true"/><span>{timer.status === "idle" ? "开始" : action.label}</span></button>
  </div>;
}
