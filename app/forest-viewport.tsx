"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Minus, Plus, RotateCcw, Hand } from "lucide-react";
import { clamp } from "@/lib/notebook";

type Point={x:number;y:number};
type Camera={x:number;y:number;scale:number};
type Bounds=Point&{width:number;height:number};
type PointerSample={clientX:number;clientY:number;point:Point};
type Gesture={camera:Camera;origin:Point;clientX:number;clientY:number;targetId:string|null;moved:boolean;multiple:boolean;distance:number};
const INITIAL:Camera={x:0,y:0,scale:1};
const MIN_SCALE=.5,MAX_SCALE=3;

function svgPoint(svg:SVGSVGElement,clientX:number,clientY:number):Point|null{
  const matrix=svg.getScreenCTM();if(!matrix)return null;
  const point=svg.createSVGPoint();point.x=clientX;point.y=clientY;
  try{const result=point.matrixTransform(matrix.inverse());return {x:result.x,y:result.y};}catch{return null;}
}
function midpoint(a:Point,b:Point):Point{return {x:(a.x+b.x)/2,y:(a.y+b.y)/2};}

export function ForestViewport({bounds,sceneKey,onSelect,onBlankClick,children}:{bounds:Bounds;sceneKey:string;onSelect:(id:string)=>void;onBlankClick:()=>void;children:ReactNode}){
  const svgRef=useRef<SVGSVGElement>(null);
  const boundsRef=useRef(bounds);boundsRef.current=bounds;
  const [camera,setCamera]=useState<Camera>(INITIAL);
  const cameraRef=useRef<Camera>(INITIAL);
  const pointers=useRef(new Map<number,PointerSample>());
  const gesture=useRef<Gesture|null>(null);
  const [dragging,setDragging]=useState(false);
  const cancelGesture=useCallback(()=>{
    const ids=[...pointers.current.keys()],svg=svgRef.current;
    pointers.current.clear();gesture.current=null;setDragging(false);
    for(const id of ids)if(svg?.hasPointerCapture(id))svg.releasePointerCapture(id);
  },[]);

  const applyCamera=useCallback((next:Camera)=>{
    const b=boundsRef.current,scale=clamp(next.scale,MIN_SCALE,MAX_SCALE);
    // Keep part of the scene in reach; the reset control is always outside the map.
    const x=clamp(next.x,b.x+b.width*.18-(b.x+b.width)*scale,b.x+b.width*.82-b.x*scale);
    const y=clamp(next.y,b.y+b.height*.18-(b.y+b.height)*scale,b.y+b.height*.82-b.y*scale);
    const value={x,y,scale};cameraRef.current=value;setCamera(value);
  },[]);
  const zoomAt=useCallback((nextScale:number,anchor:Point)=>{
    const current=cameraRef.current,scale=clamp(nextScale,MIN_SCALE,MAX_SCALE),ratio=scale/current.scale;
    applyCamera({scale,x:anchor.x-(anchor.x-current.x)*ratio,y:anchor.y-(anchor.y-current.y)*ratio});
  },[applyCamera]);
  function zoomBy(factor:number){cancelGesture();const b=boundsRef.current;zoomAt(cameraRef.current.scale*factor,{x:b.x+b.width/2,y:b.y+b.height/2});}
  function reset(){cancelGesture();applyCamera(INITIAL);}

  useEffect(()=>{cancelGesture();applyCamera(INITIAL);},[sceneKey,applyCamera,cancelGesture]);
  useEffect(()=>{
    const svg=svgRef.current;if(!svg)return;
    const wheel=(event:WheelEvent)=>{
      event.preventDefault();if(pointers.current.size)return;
      const anchor=svgPoint(svg,event.clientX,event.clientY);if(!anchor)return;
      const pixels=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?svg.clientHeight:1);
      zoomAt(cameraRef.current.scale*Math.exp(-clamp(pixels,-300,300)*.0015),anchor);
    };
    svg.addEventListener("wheel",wheel,{passive:false});
    return()=>svg.removeEventListener("wheel",wheel);
  },[zoomAt]);

  function rebase(targetId:string|null=null,alreadyMoved=false){
    const samples=[...pointers.current.values()];if(!samples.length){gesture.current=null;return;}
    const a=samples[0],b=samples[1];
    gesture.current={camera:{...cameraRef.current},origin:b?midpoint(a.point,b.point):a.point,clientX:a.clientX,clientY:a.clientY,targetId,moved:alreadyMoved||!!b,multiple:alreadyMoved||!!b,distance:b?Math.max(1,Math.hypot(a.point.x-b.point.x,a.point.y-b.point.y)):0};
    if(b)setDragging(true);
  }
  function pointerDown(event:ReactPointerEvent<SVGSVGElement>){
    if(event.button!==0)return;
    const point=svgPoint(event.currentTarget,event.clientX,event.clientY);if(!point)return;
    event.preventDefault();
    pointers.current.set(event.pointerId,{clientX:event.clientX,clientY:event.clientY,point});
    event.currentTarget.setPointerCapture(event.pointerId);
    const target=event.target instanceof Element?event.target.closest("[data-tree-id]")?.getAttribute("data-tree-id")??null:null;
    rebase(target,pointers.current.size>1);
  }
  function pointerMove(event:ReactPointerEvent<SVGSVGElement>){
    if(!pointers.current.has(event.pointerId)||!gesture.current)return;
    const point=svgPoint(event.currentTarget,event.clientX,event.clientY);if(!point)return;
    pointers.current.set(event.pointerId,{clientX:event.clientX,clientY:event.clientY,point});
    const samples=[...pointers.current.values()],g=gesture.current;
    if(samples.length>1){
      const a=samples[0].point,b=samples[1].point,center=midpoint(a,b);
      const scale=clamp(g.camera.scale*Math.hypot(a.x-b.x,a.y-b.y)/g.distance,MIN_SCALE,MAX_SCALE);
      const ratio=scale/g.camera.scale;
      applyCamera({scale,x:center.x-(g.origin.x-g.camera.x)*ratio,y:center.y-(g.origin.y-g.camera.y)*ratio});
      g.moved=true;setDragging(true);return;
    }
    if(!g.moved&&Math.hypot(event.clientX-g.clientX,event.clientY-g.clientY)<6)return;
    g.moved=true;setDragging(true);
    applyCamera({...g.camera,x:g.camera.x+point.x-g.origin.x,y:g.camera.y+point.y-g.origin.y});
  }
  function finishPointer(event:ReactPointerEvent<SVGSVGElement>,cancel=false){
    if(!pointers.current.has(event.pointerId))return;
    const g=gesture.current;
    const wasTap=!cancel&&pointers.current.size===1&&g&&!g.multiple&&!g.moved&&Math.hypot(event.clientX-g.clientX,event.clientY-g.clientY)<6;
    pointers.current.delete(event.pointerId);
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
    if(pointers.current.size){rebase(null,true);return;}
    gesture.current=null;setDragging(false);
    if(wasTap){if(g.targetId)onSelect(g.targetId);else onBlankClick();}
  }
  function keyboard(event:KeyboardEvent<SVGSVGElement>){
    if(event.target!==event.currentTarget)return;
    if(!["+","=","-","0","Home","ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key))return;
    cancelGesture();
    const c=cameraRef.current,step=Math.min(bounds.width,bounds.height)*.08*(event.shiftKey?3:1);
    if(event.key==="+"||event.key==="=")zoomBy(1.25);
    else if(event.key==="-")zoomBy(.8);
    else if(event.key==="0"||event.key==="Home")reset();
    else if(event.key==="ArrowLeft")applyCamera({...c,x:c.x+step});
    else if(event.key==="ArrowRight")applyCamera({...c,x:c.x-step});
    else if(event.key==="ArrowUp")applyCamera({...c,y:c.y+step});
    else if(event.key==="ArrowDown")applyCamera({...c,y:c.y-step});
    else return;
    event.preventDefault();
  }

  return <>
    <div className="forest-view-controls" role="toolbar" aria-label="森林视图控制">
      <span className="forest-pan-hint"><Hand size={14}/>拖动平移 · 滚轮 / 双指缩放</span>
      <div className="forest-zoom-actions">
        <button type="button" aria-label="缩小森林" title="缩小" disabled={camera.scale<=MIN_SCALE} onClick={()=>zoomBy(.8)}><Minus size={16}/></button>
        <output aria-label="森林缩放比例">{Math.round(camera.scale*100)}%</output>
        <button type="button" aria-label="放大森林" title="放大" disabled={camera.scale>=MAX_SCALE} onClick={()=>zoomBy(1.25)}><Plus size={16}/></button>
        <button type="button" className="forest-reset-view" aria-label="复位森林视图" title="恢复完整森林" onClick={reset}><RotateCcw size={14}/>复位</button>
      </div>
    </div>
    <div className={`forest-viewport ${dragging?"is-dragging":""}`}>
      <svg ref={svgRef} className="forest-map" viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`} aria-label="每一块带标记的地块代表一个任务，树的大小表示完成进度" role="group" tabIndex={0} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={event=>finishPointer(event)} onPointerCancel={event=>finishPointer(event,true)} onLostPointerCapture={event=>finishPointer(event,true)} onKeyDown={keyboard} onDragStart={event=>event.preventDefault()} onClickCapture={event=>{
        // Pointer gestures are resolved above, including clicks retargeted by capture.
        if(event.detail===0){if(event.target instanceof Element&&event.target.closest("[data-tree-id]"))return;onBlankClick();}
        event.stopPropagation();
      }}>
        <g className="forest-scene" transform={`translate(${camera.x} ${camera.y}) scale(${camera.scale})`}>{children}</g>
      </svg>
    </div>
  </>;
}
