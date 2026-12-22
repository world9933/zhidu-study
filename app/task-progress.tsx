"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { MAX_TASK_COUNT, hasPromptChecklist, progressColor, progressLabel, type StudyNode, type QuestionPatch, type TreeStyleId } from "@/lib/notebook";
import { ProgressRing } from "./progress-ring";
import { TreeArt } from "./tree-art";
import type { ProgressIntent } from "@/lib/progress-feedback";

export const PROGRESS_LEVELS=[{value:0,label:"未开始"},{value:25,label:"已起步"},{value:50,label:"完成一半"},{value:75,label:"接近完成"},{value:100,label:"已完成"}];

function CountInput({label,value,placeholder,onChange,onStep,onCommit,onStart,maxValue=MAX_TASK_COUNT,disabled=false}:{label:string;value:number;placeholder:string;onChange:(value:number)=>void;onStep:(value:number)=>void;onCommit:(celebrate?:boolean)=>void;onStart?:()=>void;maxValue?:number;disabled?:boolean}){
  const id=useId();
  const input=useRef<HTMLInputElement>(null);
  const [draft,setDraft]=useState(value?String(value):"");
  const focused=useRef(false);
  const typing=useRef(false);
  const composing=useRef(false);
  useEffect(()=>{if(!focused.current)setDraft(value?String(value):"");},[value]);
  const valid=draft===""||(/^\d+$/.test(draft)&&Number(draft)<=maxValue);
  const current=valid?Number(draft):value;
  function step(direction:number){
    if(composing.current)return;
    const next=Math.max(0,Math.min(maxValue,current+direction));
    if(next===value&&valid)return;
    typing.current=false;
    setDraft(next?String(next):"");
    if(next!==value)onStep(next);
    onCommit();
  }
  return <div className="count-field"><label htmlFor={id}>{label}</label><div className="count-field-row"><div className="count-input-wrap"><Input disabled={disabled} ref={input} id={id} type="text" role="spinbutton" inputMode="numeric" autoComplete="off" aria-label={label} aria-valuemin={0} aria-valuemax={maxValue} aria-valuenow={valid?Number(draft):value} aria-invalid={!valid} placeholder={placeholder} value={draft} onFocus={()=>{focused.current=true;typing.current=false;onStart?.();}} onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}} onChange={event=>{
    if(!typing.current){onStart?.();typing.current=true;}
    const text=event.target.value;setDraft(text);
  }} onBlur={()=>{focused.current=false;typing.current=false;const next=valid?Number(draft):value;if(valid&&next!==value)onChange(next);setDraft(next?String(next):"");if(!valid)toast.error(`${label}输入无效，已恢复为 ${value}。请填写 0–${maxValue} 的整数。`);onCommit(valid);}} onKeyDown={event=>{
    if(composing.current||event.nativeEvent.isComposing||event.keyCode===229)return;
    if((event.key==="ArrowUp"||event.key==="ArrowDown")&&!event.ctrlKey&&!event.metaKey&&!event.altKey){event.preventDefault();event.stopPropagation();step(event.key==="ArrowUp"?1:-1);}
    else if(event.key==="Enter")event.currentTarget.blur();
  }}/><div className="count-stepper"><button type="button" aria-label={`增加${label}`} title="加 1 · ↑" disabled={disabled||current>=maxValue} onPointerDown={event=>{event.preventDefault();input.current?.focus({preventScroll:true});}} onClick={()=>step(1)}><Plus size={13} strokeWidth={2}/></button><button type="button" aria-label={`减少${label}`} title="减 1 · ↓" disabled={disabled||current<=0} onPointerDown={event=>{event.preventDefault();input.current?.focus({preventScroll:true});}} onClick={()=>step(-1)}><Minus size={13} strokeWidth={2}/></button></div></div><span>项</span></div>{!valid&&<small role="alert">此输入未保存，请填 0–{maxValue} 的整数</small>}</div>;
}

function PercentInput({value,onChange,onCommit,onStart}:{value:number;onChange:(value:number)=>void;onCommit:(celebrate?:boolean)=>void;onStart:()=>void}){
  const [draft,setDraft]=useState(String(value));
  const focused=useRef(false);
  useEffect(()=>{if(!focused.current)setDraft(String(value));},[value]);
  const valid=draft===""||(/^\d+$/.test(draft)&&Number(draft)<=100);
  return <Input aria-label="完成进度百分比" aria-invalid={!valid} type="number" min={0} max={100} step={1} value={draft} onFocus={()=>{focused.current=true;onStart();}} onChange={event=>{
    const text=event.target.value;setDraft(text);
    if(text===""||(/^\d+$/.test(text)&&Number(text)<=100))onChange(Number(text));
  }} onBlur={()=>{focused.current=false;setDraft(String(value));if(!valid)toast.error(`请输入 0–100 的整数，已恢复为 ${value}%。`);onCommit(valid);}} onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing)event.currentTarget.blur();}}/>;
}

export function TaskProgressControls({node,onChange,onCommit,compact=false,showRing=!compact,treeStyle,enabled=true}:{node:StudyNode;onChange:(patch:QuestionPatch,intent?:ProgressIntent)=>void;onCommit:(celebrate?:boolean)=>void;compact?:boolean;showRing?:boolean;treeStyle?:TreeStyleId;enabled?:boolean}){
  const tracking=node.progressMode==="count",value=node.progress??0;
  const target=tracking?node.targetCount??0:0,completed=tracking?node.completedCount??0:0;
  const checklist=hasPromptChecklist(node),emptyChecklist=checklist&&target===0,targetId=useId();
  const totalEditBase=useRef<StudyNode|null>(null);
  const percentEditBase=useRef<StudyNode|null>(null);
  const sliderPointer=useRef<number|null>(null);
  const controlsRoot=useRef<HTMLDivElement>(null);
  const commitRef=useRef(onCommit);commitRef.current=onCommit;
  useEffect(()=>()=>{if(sliderPointer.current!==null){sliderPointer.current=null;commitRef.current(false);}},[]);
  function cancelSlider(){if(sliderPointer.current!==null){sliderPointer.current=null;controlsRoot.current?.querySelector("[data-progress-dragging]")?.removeAttribute("data-progress-dragging");onCommit(false);}}
  useEffect(()=>{if(!enabled&&sliderPointer.current!==null){sliderPointer.current=null;controlsRoot.current?.querySelector("[data-progress-dragging]")?.removeAttribute("data-progress-dragging");commitRef.current(false);}},[enabled]);
  function changeTarget(targetCount:number){
    if(targetCount===0){onChange({targetCount:0},"target");return;}
    // Keep the starting record while typing 2 -> 20, or clearing before replacement.
    const base=totalEditBase.current??node;
    const completedCount=base.progressMode==="count"?base.completedCount??0:Math.round((base.progress??0)*targetCount/100);
    onChange({targetCount,completedCount},"target");
  }
  function changePercent(progress:number){
    if(checklist){onChange({progress});return;}
    const base=percentEditBase.current??node;
    if(base.progressMode==="count"&&((base.targetCount??0)>0||progress===(base.progress??0))){
      // Re-entering the displayed percentage must preserve exact counts, including overachievement.
      const completedCount=progress===(base.progress??0)?base.completedCount??0:Math.round((base.targetCount??0)*progress/100);
      onChange({targetCount:base.targetCount??0,completedCount});
    }else onChange({progress});
  }
  return <div ref={controlsRoot} className={`task-progress-controls unified-progress ${compact?"compact":""}`}>
    {showRing&&<div className={"progress-ring-wrap"+(treeStyle?" with-growth":"")}><ProgressRing size="large" value={value} label={`${node.title}完成进度`} enabled={enabled} onChange={emptyChecklist?undefined:progress=>onChange({progress})} onCommit={onCommit}/>{treeStyle&&<TreeArt species={treeStyle} progress={value} fit="content" className={"progress-growth-art"+(value===0?" is-bud":"")}/>}</div>}
    {!compact&&<><span className="understanding-status" style={{color:progressColor(value)}}>{tracking&&target===0&&completed>0?"待设置计划总数":progressLabel(value)}</span><p className="drag-help">{emptyChecklist?"写下任务后即可调整进度":"拖动圆点，记录当前完成进度"}</p>{!emptyChecklist&&<div className="precise-progress"><span>百分比</span><div><PercentInput value={value} onStart={()=>{percentEditBase.current=node;}} onChange={changePercent} onCommit={celebrate=>{percentEditBase.current=null;onCommit(celebrate);}}/><span>%</span></div></div>}</>}
    {compact&&<div className="forest-slider-label"><span>完成进度</span><span>拖动圆点调整</span></div>}
    <Slider onKeyDownCapture={event=>{if(sliderPointer.current!==null&&["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Home","End","PageUp","PageDown"].includes(event.key)){event.preventDefault();event.stopPropagation();}}} disabled={emptyChecklist||!enabled} className={compact?"forest-slider":"precision-slider"} aria-label={`${node.title}的完成进度`} min={0} max={100} step={1} value={[value]} onPointerDownCapture={event=>{sliderPointer.current=event.pointerId;event.currentTarget.dataset.progressDragging="true";}} onPointerUpCapture={event=>{sliderPointer.current=null;delete event.currentTarget.dataset.progressDragging;}} onPointerCancel={event=>{delete event.currentTarget.dataset.progressDragging;cancelSlider();}} onLostPointerCapture={event=>{delete event.currentTarget.dataset.progressDragging;cancelSlider();}} onValueChange={([progress])=>{if(enabled)onChange({progress});}} onValueCommit={([progress])=>{if(enabled){onChange({progress});onCommit();}}}/>
    <div className="count-fields">{checklist?<div className="count-field"><label htmlFor={targetId}>计划总数</label><div className="count-field-row"><div className="count-input-wrap"><Input id={targetId} aria-label="计划总数" value={target} readOnly/></div><span>项</span></div><small className="checklist-count-source">任务行自动统计</small></div>:<CountInput label="计划总数" placeholder="可留空" value={target} onStart={()=>{totalEditBase.current=node;}} onChange={changeTarget} onStep={targetCount=>{totalEditBase.current=null;changeTarget(targetCount);}} onCommit={celebrate=>{totalEditBase.current=null;onCommit(celebrate);}}/>}<CountInput disabled={emptyChecklist} maxValue={checklist?target:MAX_TASK_COUNT} label="已完成数量" placeholder="0" value={completed} onChange={completedCount=>onChange({targetCount:target,completedCount})} onStep={completedCount=>onChange({targetCount:target,completedCount})} onCommit={onCommit}/></div>
    {(target>0||checklist)&&<p className="count-result" aria-live="polite"><strong>{completed} / {target}</strong><span>约 {value}%</span></p>}
    {target>0&&completed>target&&<p className="count-extra">已超出计划 {completed-target} 项，进度显示 100%。</p>}
    <p className="count-help">{checklist?"分支数量与进度同步。调整完成量或圆盘时，会按顺序增减分支；移除全部勾选框可恢复自由调整。":target>0?"数量与圆盘同步。拖动时，按最接近的整数项计算；总数留空可恢复自由调整。":tracking&&completed>0?"填写计划总数后，会按已完成数量自动换算。":"计划总数可留空。填写后，圆盘与完成数量自动联动。"}</p>
  </div>;
}
