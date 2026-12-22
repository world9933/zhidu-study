"use client";
import { useEffect, useRef, useState, type PointerEvent, type KeyboardEvent } from "react";
import { angleDelta, relativeAngle, clamp, progressColor } from "@/lib/notebook";

const point=(angle:number,r=78)=>({x:100+Math.cos(angle*Math.PI/180)*r,y:100+Math.sin(angle*Math.PI/180)*r});
const start=point(135),end=point(405);
const arc=`M ${start.x} ${start.y} A 78 78 0 1 1 ${end.x} ${end.y}`;

export function ProgressRing({value,label,onChange,onCommit,size="card",empty=false,enabled=true}:{value:number;label:string;onChange?:(n:number)=>void;onCommit?:(celebrate?:boolean)=>void;size?:"card"|"large"|"summary";empty?:boolean;enabled?:boolean}){
  const root=useRef<HTMLDivElement>(null);
  const active=useRef<{pointerId:number;angle:number;position:number}|null>(null);
  const commitRef=useRef(onCommit);commitRef.current=onCommit;
  useEffect(()=>()=>{if(active.current){active.current=null;commitRef.current?.(false);}},[]);
  const [dragging,setDragging]=useState(false);
  useEffect(()=>{if(!enabled&&active.current){const id=active.current.pointerId;active.current=null;setDragging(false);if(root.current?.hasPointerCapture(id))root.current.releasePointerCapture(id);commitRef.current?.(false);}},[enabled]);
  const color=size==="summary"?"#ffffff":progressColor(value);
  const handle=point(135+2.7*value);
  const coordinates=(event:PointerEvent<HTMLDivElement>)=>{
    const rect=root.current!.getBoundingClientRect();
    const x=(event.clientX-rect.left)/rect.width*200-100;
    const y=(event.clientY-rect.top)/rect.height*200-100;
    return {x:x+100,y:y+100,angle:Math.atan2(y,x)*180/Math.PI,radius:Math.hypot(x,y)};
  };
  const down=(event:PointerEvent<HTMLDivElement>)=>{
    if(!enabled||!onChange||active.current||event.button!==0)return;
    const pos=coordinates(event),relative=relativeAngle(pos.angle);
    // The complete thumb is draggable, including the half extending into the gap.
    const hitRadius=event.pointerType==="touch"?23:17;
    const onHandle=Math.hypot(pos.x-handle.x,pos.y-handle.y)<=hitRadius;
    if(!onHandle&&(pos.radius<53||pos.radius>103||relative>270))return;
    event.preventDefault();event.stopPropagation();
    root.current?.focus({preventScroll:true});
    event.currentTarget.setPointerCapture(event.pointerId);
    active.current={pointerId:event.pointerId,angle:pos.angle,position:onHandle?clamp(value)*2.7:relative};
    setDragging(true);if(!onHandle)onChange(Math.round(relative/2.7));
  };
  const move=(event:PointerEvent<HTMLDivElement>)=>{
    const drag=active.current;
    if(!drag||drag.pointerId!==event.pointerId||!onChange)return;
    const pos=coordinates(event);
    if(pos.radius<25)return;
    const position=clamp(drag.position+angleDelta(drag.angle,pos.angle),0,270);
    active.current={...drag,angle:pos.angle,position};
    onChange(Math.round(position/2.7));
  };
  const up=(event:PointerEvent<HTMLDivElement>)=>{
    if(active.current?.pointerId!==event.pointerId)return;
    active.current=null;setDragging(false);
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
    onCommit?.(event.type==="pointerup");
  };
  const keyboard=(event:KeyboardEvent<HTMLDivElement>)=>{
    if(!enabled||!onChange)return;
    const step=event.shiftKey?10:1;
    const values:Record<string,number>={ArrowRight:value+step,ArrowUp:value+step,ArrowLeft:value-step,ArrowDown:value-step,Home:0,End:100,PageUp:value+10,PageDown:value-10};
    if(event.key in values){event.preventDefault();if(active.current){event.stopPropagation();return;}onChange(clamp(values[event.key]));onCommit?.();}
  };
  return <div ref={root} className={`progress-ring ring-${size} ${onChange?"editable-ring":""} ${dragging?"is-dragging":""}`} role={onChange?"slider":"img"} tabIndex={onChange?0:undefined} aria-label={onChange?label:`${label} ${value}%`} aria-valuemin={onChange?0:undefined} aria-valuemax={onChange?100:undefined} aria-valuenow={onChange?value:undefined} aria-valuetext={onChange?`${value}% 完成进度`:undefined} onKeyDown={keyboard} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} style={{"--progress-color":color} as React.CSSProperties}>
    <svg viewBox="0 0 200 200" aria-hidden="true">
      <path d={arc} className="ring-track" fill="none" strokeWidth={size==="card"?9:10} strokeLinecap="round"/>
      {value>0&&!empty&&<path d={arc} fill="none" stroke={color} strokeWidth={size==="card"?9:10} pathLength="100" strokeDasharray={`${value} 100`} strokeLinecap="round"/>}
      {onChange&&<><circle cx={handle.x} cy={handle.y} r="11" fill="white" stroke={color} strokeWidth="4"/><circle cx={handle.x} cy={handle.y} r="3" fill={color}/></>}
    </svg>
    <div className="ring-number">{empty?"—":<><strong>{value}</strong><span>%</span></>}{size!=="card"&&<small>{size==="summary"?"平均完成进度":"完成进度"}</small>}</div>
    {size==="large"&&<div className="ring-endpoints"><span>0%</span><span>100%</span></div>}
  </div>;
}
