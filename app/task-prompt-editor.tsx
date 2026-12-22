"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlignLeft, Check, ListTodo, Minus, Plus, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { applyQuestionPatch, MAX_PROMPT_LENGTH, MAX_TASK_COUNT, newId, normalizePromptLine, promptChecklistStats, promptLineCounts, setPromptLineQuantity, withPromptLineCompleted, type PromptLine, type QuestionPatch, type StudyNode } from "@/lib/notebook";
import type { ProgressIntent } from "@/lib/progress-feedback";
import "./task-prompt-editor.css";

type QuantityDraft = { id:string; total:string; completed:string; originalTotal:number; originalCompleted:number };

function ordinaryLine(line:PromptLine):PromptLine {
  return {id:line.id,text:line.text};
}

/** Keep the old plan on the row that still carries the original content. */
function rowsFromParts(line:PromptLine,parts:string[],originalIndex=0,emptyTasks=true):PromptLine[] {
  return parts.map((text,index)=>index===originalIndex?{...line,text}:{id:newId(),text,...(typeof line.checked==="boolean"&&(emptyTasks||text.trim())?{checked:false}:{})});
}

function mergedLine(first:PromptLine,second:PromptLine):PromptLine {
  const text=first.text+second.text;
  const firstTask=typeof first.checked==="boolean",secondTask=typeof second.checked==="boolean";
  if(!firstTask&&!secondTask)return {id:first.id,text};
  if(!firstTask)return {...second,id:first.id,text};
  if(!secondTask)return {...first,text};
  // Empty task rows contribute no extra item when folded into existing text.
  const a=promptLineCounts(first),b=promptLineCounts(second);
  const quantity=(first.text.trim()?a.quantity:0)+(second.text.trim()?b.quantity:0);
  const completedQuantity=a.completedQuantity+b.completedQuantity;
  if(quantity>MAX_TASK_COUNT)throw new Error("合并后分支总数不能超过 1,000,000。");
  return quantity?{id:first.id,text,quantity,completedQuantity,checked:completedQuantity===quantity}:{id:first.id,text,checked:false};
}

function draftInteger(text:string):number|null {
  const value=text.trim();
  if(!/^\d+$/.test(value))return null;
  const number=Number(value);
  return Number.isSafeInteger(number)?number:null;
}

export function TaskPromptEditor({node,onChange,onCommit,onProgressCommit}:{node:StudyNode;onChange:(patch:QuestionPatch,intent?:ProgressIntent)=>void;onCommit:()=>void;onProgressCommit:()=>void}) {
  const plain=useRef<HTMLTextAreaElement>(null);
  const inputs=useRef(new Map<string,HTMLTextAreaElement>());
  const composing=useRef<string|null>(null);
  const pending=useRef<{id?:string;position:number}|null>(null);
  const [active,setActive]=useState<string|null>(null);
  const [drafts,setDrafts]=useState<Record<string,string>>({});
  const [quantityDraft,setQuantityDraft]=useState<QuantityDraft|null>(null);
  const [conversionUndo,setConversionUndo]=useState<PromptLine[]|null>(null);
  const conversionProgress=useRef<string|null>(null);
  const progressSnapshot=(item:StudyNode)=>JSON.stringify([item.id,item.progress,item.progressMode,item.targetCount,item.completedCount]);
  const lines=node.promptLines;
  const current=lines?.find(line=>line.id===active)??lines?.[0];
  const isTask=typeof current?.checked==="boolean";
  useEffect(()=>{
    setActive(null);setDrafts({});setQuantityDraft(null);setConversionUndo(null);
    conversionProgress.current=null;composing.current=null;pending.current=null;
  },[node.id]);
  useEffect(()=>{if(conversionUndo&&progressSnapshot(node)!==conversionProgress.current)setConversionUndo(null);},[node.id,node.progress,node.progressMode,node.targetCount,node.completedCount,conversionUndo]);
  useEffect(()=>{if(quantityDraft&&!lines?.some(line=>line.id===quantityDraft.id&&typeof line.checked==="boolean"))setQuantityDraft(null);},[lines,quantityDraft]);
  useLayoutEffect(()=>{
    for(const input of inputs.current.values()){input.style.height="auto";input.style.height=input.scrollHeight+"px";}
    const focus=pending.current;if(!focus)return;
    const input=focus.id?inputs.current.get(focus.id):plain.current;
    if(input){pending.current=null;input.focus({preventScroll:true});input.setSelectionRange(focus.position,focus.position);input.scrollIntoView({block:"nearest",inline:"nearest"});}
  },[lines,node.prompt,drafts]);

  function write(next:PromptLine[],focus?:{id?:string;position:number},intent:ProgressIntent="target"):boolean {
    if(next.map(line=>line.text).join("\n").length>MAX_PROMPT_LENGTH){toast.error("正文最多保留 30,000 字。");return false;}
    next=next.map(normalizePromptLine);
    if(promptChecklistStats(next).targetCount>MAX_TASK_COUNT){toast.error("本任务的分支总数不能超过 1,000,000。");return false;}
    const hasTask=next.some(line=>typeof line.checked==="boolean");
    setConversionUndo(null);
    if(focus){
      if(!hasTask&&focus.id){const focusId=focus.id,index=next.findIndex(line=>line.id===focusId);focus={position:next.slice(0,index).reduce((n,line)=>n+line.text.length+1,0)+focus.position};}
      pending.current=focus;
    }
    onChange({promptLines:hasTask?next:undefined,prompt:next.map(line=>line.text).join("\n")},intent);
    return true;
  }

  function toggleFormat(){
    if(composing.current)return;
    if(!lines){
      const text=node.prompt??"",position=plain.current?.selectionStart??text.length;
      const index=text.slice(0,position).split("\n").length-1;
      const next=text.split("\n").map(value=>({id:newId(),text:value} as PromptLine));
      next[index].checked=false;setActive(next[index].id);
      write(next,{id:next[index].id,position:position-text.slice(0,position).lastIndexOf("\n")-1});
    }else if(current){
      const input=inputs.current.get(current.id),position=input?.selectionStart??current.text.length;
      write(lines.map(line=>line.id!==current.id?line:typeof line.checked==="boolean"?ordinaryLine(line):{...line,checked:false}),{id:current.id,position});
    }
    onCommit();
  }

  function editLine(line:PromptLine,text:string,selectionStart=text.length){
    if(!lines)return;
    const normalized=text.replace(/\r\n?/g,"\n"),parts=normalized.split("\n"),index=lines.findIndex(row=>row.id===line.id);
    if(parts.length===2&&!parts[0].trim()&&!parts[1].trim()&&typeof line.checked==="boolean"){
      write(lines.map(row=>row.id===line.id?ordinaryLine({...line,text:""}):row),{id:line.id,position:0});return;
    }
    const originalIndex=parts.length>1&&!parts[0].trim()?Math.max(0,parts.findIndex(part=>!!part.trim())):0;
    const next=rowsFromParts(line,parts,originalIndex);
    const prefix=text.slice(0,selectionStart).replace(/\r\n?/g,"\n").split("\n"),focusIndex=Math.min(next.length-1,prefix.length-1);
    write([...lines.slice(0,index),...next,...lines.slice(index+1)],parts.length>1?{id:next[focusIndex].id,position:prefix[prefix.length-1].length}:undefined);
  }

  function openQuantity(line:PromptLine){
    const counts=promptLineCounts(line);
    setQuantityDraft({id:line.id,total:String(counts.quantity),completed:String(counts.completedQuantity),originalTotal:counts.quantity,originalCompleted:counts.completedQuantity});
  }

  function adjustDraft(field:"total"|"completed",direction:-1|1){
    if(!quantityDraft)return;
    const value=draftInteger(quantityDraft[field]);
    if(value===null){toast.error("请先填写有效整数，再使用加减按钮。");return;}
    const minimum=field==="total"?1:0;
    setQuantityDraft({...quantityDraft,[field]:String(Math.max(minimum,Math.min(MAX_TASK_COUNT,value+direction)))});
  }

  function confirmQuantity(){
    if(!quantityDraft||!lines)return;
    const line=lines.find(row=>row.id===quantityDraft.id);
    if(!line||typeof line.checked!=="boolean")return;
    const now=promptLineCounts(line);
    if(now.quantity!==quantityDraft.originalTotal||now.completedQuantity!==quantityDraft.originalCompleted){toast.info("这行的数量已更新，请核对后再确认。");openQuantity(line);return;}
    const total=draftInteger(quantityDraft.total),completed=draftInteger(quantityDraft.completed);
    if(total===null||total<1||total>MAX_TASK_COUNT){toast.error("分支总数须为 1 至 1,000,000 的整数，原数据未变。");return;}
    const completedChanged=completed!==quantityDraft.originalCompleted;
    if(completed===null||completed<0||completed>MAX_TASK_COUNT||(completedChanged&&completed>total)){toast.error("已完成须为 0 至分支总数之间的整数，原数据未变。");return;}
    const totalChanged=total!==now.quantity;
    let updated=setPromptLineQuantity(line,total);
    if(completedChanged)updated=withPromptLineCompleted(updated,completed);
    const intent:ProgressIntent=totalChanged?"target":"progress";
    if(!write(lines.map(row=>row.id===line.id?updated:row),undefined,intent))return;
    setQuantityDraft(null);
    if(!totalChanged&&completedChanged)onProgressCommit();else onCommit();
  }

  function stepLine(line:PromptLine,direction:-1|1){
    if(!lines||composing.current)return;
    const counts=promptLineCounts(line),completed=Math.max(0,Math.min(counts.quantity,counts.completedQuantity+direction));
    if(completed===counts.completedQuantity)return;
    if(write(lines.map(row=>row.id===line.id?withPromptLineCompleted(row,completed):row),undefined,"progress"))onProgressCommit();
  }

  function joinLines(firstIndex:number,position:number){
    if(!lines)return;
    try{
      const first=lines[firstIndex],joined=mergedLine(first,lines[firstIndex+1]);
      write([...lines.slice(0,firstIndex),joined,...lines.slice(firstIndex+2)],{id:first.id,position});
    }catch(error){toast.error(error instanceof Error?error.message:"无法合并任务行。");}
  }

  function convertAll(){
    if(!lines||composing.current)return;
    setConversionUndo(lines.map(line=>({...line})));
    conversionProgress.current=progressSnapshot(applyQuestionPatch(node,{promptLines:undefined,progress:node.progress??0}));
    setQuantityDraft(null);pending.current={position:lines.map(line=>line.text).join("\n").length};
    onChange({prompt:lines.map(line=>line.text).join("\n"),promptLines:undefined,progress:node.progress??0},"target");onCommit();
  }

  function undoConversion(){
    if(!conversionUndo||composing.current)return;
    if(progressSnapshot(node)!==conversionProgress.current){setConversionUndo(null);return;}
    const restored=conversionUndo;setConversionUndo(null);setActive(restored[0]?.id??null);
    pending.current={id:restored[0]?.id,position:0};onChange({promptLines:restored,prompt:restored.map(line=>line.text).join("\n")},"target");onCommit();
  }

  return <div className="prompt-task-editor">
    <div className="prompt-task-toolbar">
      <button type="button" className="note-text-action" aria-label={isTask?"当前行转为普通文字":"当前行转为勾选任务"} aria-pressed={isTask} onPointerDown={event=>event.preventDefault()} onClick={toggleFormat}><ListTodo size={15} aria-hidden="true"/>{isTask?"转为普通文字":"勾选任务"}</button>
      {lines&&<button type="button" className="note-text-action prompt-convert-all" onPointerDown={event=>event.preventDefault()} onClick={convertAll}><AlignLeft size={15}/>全部转为文字</button>}
      {conversionUndo&&<button type="button" className="note-text-action" onPointerDown={event=>event.preventDefault()} onClick={undoConversion}><Undo2 size={15}/>撤销转为文字</button>}
      <span>{lines?"勾选补满 · 分支逐项推进 · 回车继续添加":"将当前行设为任务"}</span>
    </div>
    {!lines?<Textarea ref={plain} id="question-prompt" className="prompt-editor" value={node.prompt||""} maxLength={MAX_PROMPT_LENGTH} placeholder="写下任务、计划目标，或记录来源……" onChange={event=>{setConversionUndo(null);onChange({prompt:event.target.value});}} onBlur={onCommit} onCompositionStart={()=>{composing.current="plain";}} onCompositionEnd={()=>{composing.current=null;}}/>:
      <div className="prompt-lines" role="group" aria-label="题目与勾选任务">
        {lines.map((line,index)=>{
          const task=typeof line.checked==="boolean",counts=promptLineCounts(line),full=task&&!!line.text.trim()&&counts.completedQuantity===counts.quantity,partial=task&&counts.completedQuantity>0&&!full;
          const configured=line.quantity!==undefined||line.completedQuantity!==undefined,editing=quantityDraft?.id===line.id;
          return <div key={line.id} className={"prompt-line"+(task?" is-task":"")+(full?" is-done":"")+(partial?" is-partial":"")} data-prompt-line-id={line.id}>
            {task?<Checkbox className="prompt-line-checkbox" checked={partial?"indeterminate":full} disabled={!line.text.trim()||composing.current!==null} aria-label={(full?"清零任务：":"补满任务：")+(line.text||"空白任务")} onCheckedChange={()=>{if(write(lines.map(row=>row.id===line.id?withPromptLineCompleted(row,full?0:counts.quantity):row),undefined,"progress"))onProgressCommit();}}/>:<span className="prompt-line-spacer" aria-hidden="true"/>}
            <Textarea ref={input=>{if(input)inputs.current.set(line.id,input);else inputs.current.delete(line.id);}} value={drafts[line.id]??line.text} rows={1} className="prompt-line-text" aria-label={(task?"任务行 ":"文字行 ")+(index+1)} placeholder={task?"写下一个任务…":undefined} onFocus={()=>setActive(line.id)} onBlur={()=>{if(!composing.current)onCommit();}} onCompositionStart={()=>{composing.current=line.id;}} onCompositionEnd={event=>{composing.current=null;const value=event.currentTarget.value;setDrafts(old=>{const next={...old};delete next[line.id];return next;});editLine(line,value,event.currentTarget.selectionStart);}} onChange={event=>{if(composing.current===line.id)setDrafts(old=>({...old,[line.id]:event.target.value}));else editLine(line,event.target.value,event.target.selectionStart);}} onPaste={event=>{
              if(Array.from(event.clipboardData.items).some(item=>item.kind==="file"))return;
              const text=event.clipboardData.getData("text/plain").replace(/\r\n?/g,"\n");
              if(!text.includes("\n")||composing.current)return;
              event.preventDefault();const input=event.currentTarget;
              const before=line.text.slice(0,input.selectionStart),after=line.text.slice(input.selectionEnd),parts=(before+text+after).split("\n");
              const originalIndex=!before.trim()&&!!after.trim()?parts.length-1:0;
              const inserted=rowsFromParts(line,parts,originalIndex,false);
              write([...lines.slice(0,index),...inserted,...lines.slice(index+1)],{id:inserted[inserted.length-1].id,position:inserted[inserted.length-1].text.length-after.length});
            }} onKeyDown={event=>{
              if(composing.current||event.nativeEvent.isComposing||event.keyCode===229)return;
              const input=event.currentTarget,start=input.selectionStart,end=input.selectionEnd;
              if(event.key==="Enter"){
                event.preventDefault();event.stopPropagation();
                if(!line.text.trim()&&task){write(lines.map(row=>row.id===line.id?ordinaryLine(row):row),{id:line.id,position:0});return;}
                const before=line.text.slice(0,start),after=line.text.slice(end),originalIndex=!before.trim()&&!!after.trim()?1:0;
                const split=rowsFromParts(line,[before,after],originalIndex);
                write([...lines.slice(0,index),...split,...lines.slice(index+1)],{id:split[1].id,position:0});
              }else if(event.key==="Backspace"&&start===0&&end===0){
                if(task&&!line.text){event.preventDefault();write(lines.map(row=>row.id===line.id?ordinaryLine(row):row),{id:line.id,position:0});}
                else if(index>0){event.preventDefault();joinLines(index-1,lines[index-1].text.length);}
              }else if(event.key==="Delete"&&start===line.text.length&&start===end&&index<lines.length-1){event.preventDefault();joinLines(index,start);}
            }}/>
            {task?<div className="prompt-line-tools prompt-line-count">
              <button type="button" className="prompt-line-quantity" aria-expanded={editing} aria-label={"编辑第 "+(index+1)+" 行分支数量"} title="设置分支总数与已完成" onClick={()=>editing?setQuantityDraft(null):openQuantity(line)}>{configured?<><span>{counts.completedQuantity.toLocaleString()}</span><span className="prompt-count-divider">/</span><span>{counts.quantity.toLocaleString()}</span></>:"分支"}</button>
              {configured&&<><button type="button" className="prompt-count-step" disabled={!line.text.trim()||counts.completedQuantity===0||!!composing.current} aria-label={"第 "+(index+1)+" 行已完成减 1"} onClick={()=>stepLine(line,-1)}><Minus size={12}/></button><button type="button" className="prompt-count-step" disabled={!line.text.trim()||full||!!composing.current} aria-label={"第 "+(index+1)+" 行已完成加 1"} onClick={()=>stepLine(line,1)}><Plus size={12}/></button></>}
              <button type="button" className="prompt-line-remove" aria-label={"移除第 "+(index+1)+" 行勾选框，保留文字"} title="移除勾选框，保留文字" onClick={()=>{if(write(lines.map(row=>row.id===line.id?ordinaryLine(row):row),{id:line.id,position:line.text.length}))onCommit();}}><X size={14}/></button>
            </div>:<span/>}
            {task&&editing&&quantityDraft&&<div className="prompt-quantity-editor prompt-line-count" role="group" aria-label={"第 "+(index+1)+" 行分支设置"} onKeyDown={event=>{event.stopPropagation();if(event.key==="Enter"){event.preventDefault();confirmQuantity();}else if(event.key==="Escape"){event.preventDefault();setQuantityDraft(null);}}}>
              <label className="prompt-quantity-field"><span>分支总数</span><div><button type="button" className="prompt-count-step" aria-label="分支总数减 1" onClick={()=>adjustDraft("total",-1)}><Minus size={12}/></button><input type="text" inputMode="numeric" value={quantityDraft.total} aria-label="分支总数" onChange={event=>setQuantityDraft({...quantityDraft,total:event.target.value})}/><button type="button" className="prompt-count-step" aria-label="分支总数加 1" onClick={()=>adjustDraft("total",1)}><Plus size={12}/></button></div></label>
              <label className="prompt-quantity-field"><span>已完成</span><div><button type="button" className="prompt-count-step" aria-label="分支已完成减 1" onClick={()=>adjustDraft("completed",-1)}><Minus size={12}/></button><input type="text" inputMode="numeric" value={quantityDraft.completed} aria-label="分支已完成" onChange={event=>setQuantityDraft({...quantityDraft,completed:event.target.value})}/><button type="button" className="prompt-count-step" aria-label="分支已完成加 1" onClick={()=>adjustDraft("completed",1)}><Plus size={12}/></button></div></label>
              <div className="prompt-quantity-actions"><button type="button" className="note-text-action" onClick={confirmQuantity}><Check size={14}/>确认</button><button type="button" className="note-text-action" onClick={()=>setQuantityDraft(null)}>取消</button></div>
              <span className="prompt-quantity-hint">确认后保存 · 改总数保留已完成</span>
            </div>}
          </div>;
        })}
      </div>}
  </div>;
}
