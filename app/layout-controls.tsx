"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSidebar } from "@/components/ui/sidebar";
import { clamp } from "@/lib/notebook";

export type LayoutPreferences={sidebarWidth:number;directoryPercent:number;forestDetails:boolean};
const defaults:LayoutPreferences={sidebarWidth:300,directoryPercent:68,forestDetails:true};
const key="zhidu-layout-v3";
export function useLayoutPreferences(){
  const [preferences,setPreferences]=useState(defaults);
  const current=useRef(preferences);
  const [ready,setReady]=useState(false);
  useEffect(()=>{
    try{
      const value=JSON.parse(localStorage.getItem(key)||"{}");
      const restored={sidebarWidth:typeof value.sidebarWidth==="number"&&Number.isFinite(value.sidebarWidth)?clamp(value.sidebarWidth,240,520):defaults.sidebarWidth,directoryPercent:typeof value.directoryPercent==="number"&&Number.isFinite(value.directoryPercent)?clamp(value.directoryPercent,0,100):defaults.directoryPercent,forestDetails:typeof value.forestDetails==="boolean"?value.forestDetails:true};
      current.current=restored;setPreferences(restored);
    }catch{/* A layout preference must never prevent the notebook from opening. */}
    setReady(true);
  },[]);
  const update=useCallback((patch:Partial<LayoutPreferences>,persist=true)=>{
    const previous=current.current,next={...previous,...patch};current.current=next;
    if(next.sidebarWidth!==previous.sidebarWidth||next.directoryPercent!==previous.directoryPercent||next.forestDetails!==previous.forestDetails)setPreferences(next);
    if(persist){try{localStorage.setItem(key,JSON.stringify(next));}catch{/* Learning records use their own visible save status. */}}
  },[]);
  return {preferences,update,ready};
}

export function SidebarWidthHandle({width,onChange}:{width:number;onChange:(width:number,persist?:boolean)=>void}){
  const {open,isMobile}=useSidebar();
  const drag=useRef<{x:number;start:number;latest:number}|null>(null);
  const unconstrainedWidth=useRef<number|null>(null);
  const [dragging,setDragging]=useState(false);
  function maximum(){const shell=document.querySelector("[data-slot=sidebar-wrapper]");const style=shell?getComputedStyle(shell):null;const frame=style?parseFloat(style.paddingLeft)+parseFloat(style.paddingRight):0;return Math.max(240,Math.min(520,window.innerWidth-frame-420));}
  function finish(){if(drag.current){onChange(drag.current.latest,true);drag.current=null;}setDragging(false);}
  useEffect(()=>{
    const resized=()=>{
      // A temporary narrow viewport must not replace the user's chosen width.
      if(isMobile||window.innerWidth<768)return;
      const desired=unconstrainedWidth.current??width,next=Math.min(desired,maximum());
      unconstrainedWidth.current=next<desired?desired:null;
      if(next!==width)onChange(next,false);
    };
    window.addEventListener("resize",resized);resized();
    return()=>window.removeEventListener("resize",resized);
  },[width,isMobile,onChange]);
  if(isMobile||!open)return null;
  return <div className={dragging?"sidebar-width-dragging":""}><button className="sidebar-width-handle" role="separator" aria-orientation="vertical" aria-label="调整侧栏宽度" aria-valuenow={Math.round(width)} aria-valuemin={240} aria-valuemax={520} title="左右拖动调整侧栏宽度；双击恢复默认" onPointerDown={event=>{if(event.button!==0)return;event.preventDefault();unconstrainedWidth.current=null;drag.current={x:event.clientX,start:width,latest:width};setDragging(true);event.currentTarget.setPointerCapture(event.pointerId);}} onPointerMove={event=>{if(!drag.current)return;const next=clamp(drag.current.start+event.clientX-drag.current.x,240,maximum());drag.current.latest=next;onChange(next,false);}} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish} onDoubleClick={()=>{unconstrainedWidth.current=null;onChange(defaults.sidebarWidth);}} onKeyDown={event=>{let next=width;if(event.key==="ArrowLeft")next-=event.shiftKey?30:10;else if(event.key==="ArrowRight")next+=event.shiftKey?30:10;else if(event.key==="Home")next=240;else if(event.key==="End")next=maximum();else return;event.preventDefault();unconstrainedWidth.current=null;onChange(clamp(next,240,maximum()));}}><span/></button></div>;
}
