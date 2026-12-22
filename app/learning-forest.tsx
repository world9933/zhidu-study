"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, Leaf, Plus, Sprout, Trees, PanelRightClose, PanelRightOpen, Focus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ancestors, progressLabel, summarize, type StudyNode, type QuestionPatch } from "@/lib/notebook";
import { TREE_STYLES, subjectStyles, questionSubject } from "@/lib/forest";
import { ForestViewport } from "./forest-viewport";
import { TaskProgressControls } from "./task-progress";
import type { ProgressIntent } from "@/lib/progress-feedback";
import { TreeArt, ForestTreeArt } from "./tree-art";
import { windowGrowthStage } from "@/lib/rain-window-art";
import { WOODLAND_ASSETS, WOODLAND_GROUND_FRAMES, woodlandEdgeTransform, woodlandVariant } from "@/lib/woodland-art";
import type { ForestResidentsState } from "@/lib/forest-residents";
import { ForestResidents, ForestResidentLegend, type ForestResidentEvent } from "./forest-residents";

const PAGE_SIZE=64;
export function growthStage(progress:number){return windowGrowthStage(progress);}

export function LearningForest({questions,nodes,title,onUpdate,onCommit,onOpen,onFocus,onCreate,detailsVisible,onDetailsVisibleChange,residents,residentEvent,residentMotion}:{questions:StudyNode[];nodes:StudyNode[];title:string;onUpdate:(id:string,patch:QuestionPatch,intent?:ProgressIntent)=>void;onCommit:(id:string,celebrate?:boolean)=>void;onOpen:(id:string)=>void;onFocus:(id:string)=>void;onCreate:()=>void;detailsVisible:boolean;onDetailsVisibleChange:(visible:boolean)=>void;residents:ForestResidentsState;residentEvent:ForestResidentEvent|null;residentMotion:boolean}){
  const forestRef=useRef<HTMLElement>(null);
  const inspectorRef=useRef<HTMLElement>(null);
  const artId=useId().replaceAll(":", "");
  const [activeId,setActiveId]=useState<string|null>(questions[0]?.id??null);
  const [page,setPage]=useState(0);
  useEffect(()=>{
    if(!detailsVisible)return;
    function dismissDetails(event:MouseEvent){
      const target=event.target;
      if(!(target instanceof Element))return;
      if(forestRef.current?.contains(target)&&target.closest(".forest-viewport, .forest-view-controls, .forest-tree, .forest-map-badge, .forest-inspector, .forest-details-toggle"))return;
      onDetailsVisibleChange(false);
    }
    // Wait until release so closing the panel cannot move a drag target mid-gesture.
    document.addEventListener("click",dismissDetails,true);
    return()=>document.removeEventListener("click",dismissDetails,true);
  },[detailsVisible,onDetailsVisibleChange]);
  const pageCount=Math.max(1,Math.ceil(questions.length/PAGE_SIZE));
  const safePage=Math.min(page,pageCount-1);
  const visible=questions.slice(safePage*PAGE_SIZE,(safePage+1)*PAGE_SIZE);
  const active=visible.find(q=>q.id===activeId)??visible[0];
  useEffect(()=>{if(inspectorRef.current)inspectorRef.current.scrollTop=0;},[active?.id,detailsVisible]);
  const styles=subjectStyles(nodes);
  const subjectFor=(item:StudyNode)=>questionSubject(nodes,item);
  const styleFor=(item:StudyNode)=>styles.get(subjectFor(item)?.id??"")??TREE_STYLES[0];
  const activeSubject=active?subjectFor(active):null;
  const activeStyle=active?styleFor(active):TREE_STYLES[0];
  const shownSubjects=nodes.filter(node=>node.kind==="folder"&&node.parentId===null&&questions.some(item=>subjectFor(item)?.id===node.id));
  const progress=active?.progress??0;
  const stage=growthStage(progress);
  const stats=summarize(questions);
  const columns=Math.max(3,Math.ceil(Math.sqrt(visible.length)));
  const rows=Math.max(3,Math.ceil(visible.length/columns));
  const width=(columns+rows)*48+68;
  const height=(columns+rows)*25+140;
  const left=-(rows-1)*48-82;
  const cells=Array.from({length:columns*rows},(_,i)=>({index:i,col:i%columns,row:Math.floor(i/columns),question:visible[i]}));
  const sorted=[...cells].sort((a,b)=>(a.col+a.row)-(b.col+b.row)||a.col-b.col);
  const sceneKey=`${safePage}:${visible.map(q=>q.id).join(",")}`;
  const top=[0,-25],right=[columns*48,columns*25-25],bottom=[(columns-rows)*48,(columns+rows)*25-25],west=[-rows*48,rows*25-25];
  function selectTree(id:string){if(id===active?.id&&detailsVisible){onDetailsVisibleChange(false);return;}setActiveId(id);onDetailsVisibleChange(true);}
  function tileKey(event:KeyboardEvent<SVGGElement>,id:string){if(event.key==="Enter"||event.key===" "){event.preventDefault();selectTree(id);}}
  function changePage(next:number){setPage(next);setActiveId(questions[next*PAGE_SIZE]?.id??null);}

  return <section ref={forestRef} className="learning-forest" aria-label={`${title}的学习森林`}>
    <div className="forest-heading"><h2><Trees size={20}/><span title={title}>{title==="全部科目"?"学习森林":title}</span></h2><div className="forest-heading-actions"><span className="forest-completion">已完成 <strong>{stats.done}<small> / {stats.count}</small></strong></span><button className="forest-details-toggle" aria-expanded={detailsVisible} aria-controls="forest-tree-details" onClick={()=>onDetailsVisibleChange(!detailsVisible)}>{detailsVisible?<PanelRightClose size={16}/>:<PanelRightOpen size={16}/>}<span>{detailsVisible?"隐藏详情":"显示详情"}</span></button></div></div>
    <div className={`forest-body ${detailsVisible?"":"details-hidden"}`}><div className="forest-landscape">
      <details className="forest-key"><summary><Leaf size={15}/>图例<ChevronDown size={13}/></summary><div className="forest-key-content"><div className="forest-subject-legend" aria-label="科目与树种">{shownSubjects.map(subject=>{const style=styles.get(subject.id)!;return <span key={subject.id}><TreeArt species={style.id}/><span>{subject.title}<small>{style.name}</small></span></span>;})}</div><div className="forest-legend"><span><Sprout size={15}/>0% 发芽</span><span><Sprout size={15}/>1–19% 小苗</span><span><Leaf size={15}/>20–44% 幼苗</span><span><Trees size={15}/>45–69% 幼树</span><span><Trees size={15}/>70–89% 成长树</span><span><Trees size={15}/>90–99% 枝叶渐丰</span><span><Trees size={15}/>100% 成树</span></div><ForestResidentLegend state={residents}/></div></details>
      <ForestViewport bounds={{x:left,y:-115,width,height}} sceneKey={sceneKey} onSelect={selectTree} onBlankClick={()=>onDetailsVisibleChange(false)}>
        <defs>
          <linearGradient id={`${artId}-light`} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#e5efad" stopOpacity=".12"/><stop offset=".55" stopColor="#b7c985" stopOpacity="0"/><stop offset="1" stopColor="#254634" stopOpacity=".16"/></linearGradient>
          <radialGradient id={`${artId}-selection`}><stop stopColor="#83b8a6" stopOpacity=".27"/><stop offset=".7" stopColor="#71a994" stopOpacity=".19"/><stop offset="1" stopColor="#70a490" stopOpacity=".07"/></radialGradient>
          <linearGradient id={`${artId}-soil`} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#596443"/><stop offset=".35" stopColor="#485238"/><stop offset="1" stopColor="#303d2c"/></linearGradient>
        </defs>
        <polygon className="island-shadow" points={`${top[0]},${top[1]+18} ${right[0]},${right[1]+18} ${bottom[0]},${bottom[1]+18} ${west[0]},${west[1]+18}`}/>
        <polygon fill={`url(#${artId}-soil)`} points={`${west} ${bottom} ${bottom[0]},${bottom[1]+14} ${west[0]},${west[1]+14}`}/>
        <polygon fill={`url(#${artId}-soil)`} className="woodland-side-shade" points={`${bottom} ${right} ${right[0]},${right[1]+14} ${bottom[0]},${bottom[1]+14}`}/>
        <polygon aria-hidden="true" pointerEvents="none" points={`${top} ${right} ${bottom} ${west}`} fill="#91ad62"/>
        {sorted.map(({col,row,question:q,index})=>{
          const x=(col-row)*48,y=(col+row)*25,variation=woodlandVariant(q?.id??`empty-${index}`),selected=q?.id===active?.id;
          const frame=WOODLAND_GROUND_FRAMES[variation.ground];
          const points=`${x},${y-25} ${x+48},${y} ${x},${y+25} ${x-48},${y}`;
          return <g key={index} className="woodland-ground" aria-hidden="true" pointerEvents="none">
            <image href={WOODLAND_ASSETS.grounds[variation.ground]} x={x-frame.anchorX} y={y-frame.anchorY} width={frame.width} height={frame.height}/>
            <polygon points={points} fill={`url(#${artId}-light)`}/>
            {selected&&<polygon className="active-ground woodland-selection" points={points} fill={`url(#${artId}-selection)`} stroke="#b3d3b6" strokeOpacity=".7" strokeWidth="1.25"/>}
          </g>;
        })}
        <g className="woodland-edges" aria-hidden="true" pointerEvents="none">
          {sorted.filter(cell=>cell.row===rows-1||cell.col===columns-1).map(({col,row,index})=>{
            const x=(col-row)*48,y=(col+row)*25;
            return <g key={index}>
              {row===rows-1&&<image href={WOODLAND_ASSETS.edgeLeft} transform={woodlandEdgeTransform("left",x,y)} width={1536} height={1024}/>}
              {col===columns-1&&<image href={WOODLAND_ASSETS.edgeRight} transform={woodlandEdgeTransform("right",x,y)} width={1536} height={1024}/>}
            </g>;
          })}
        </g>
        <ForestResidents state={residents} event={residentEvent} motion={residentMotion} sceneKey={sceneKey} cells={cells.map(cell=>({col:cell.col,row:cell.row,hasTree:!!cell.question}))} hasTasks={visible.length>0} trees={sorted.filter(cell=>cell.question).map(({col,row,question:q})=>{
          const item=q!,x=(col-row)*48,y=(col+row)*25,style=styleFor(item),subject=subjectFor(item);
          return {key:item.id,x,depth:y+4,species:style.id,progress:item.progress??0,content:<g key={item.id} role="button" tabIndex={0} data-tree-id={item.id} aria-pressed={item.id===active?.id} aria-label={`${subject?.title??"未归类"}，${item.title}，${item.progress??0}%，${style.name}，查看并调整`} className={`forest-tree ${item.id===active?.id?"is-selected":""}`} onClick={()=>selectTree(item.id)} onKeyDown={e=>tileKey(e,item.id)}>
            <title>{`${subject?.title??"未归类"} · ${item.title} · ${item.progress??0}% · ${style.name}`}</title>
            <polygon className="tree-hit-area" points={`${x},${y-25} ${x+47},${y} ${x},${y+25} ${x-47},${y}`} fill="transparent"/>
            <g className="woodland-root" aria-hidden="true" pointerEvents="none">
              <ellipse cx={x+4} cy={y+5} rx={item.progress===0?9:14} ry={3.2} fill="#263e2d" opacity=".23"/>
              <image href={WOODLAND_ASSETS.rootBed} x={x-(item.progress===0?12:16)} y={y+4-(item.progress===0?12:16)} width={item.progress===0?24:32} height={item.progress===0?24:32}/>
            </g>
            <ForestTreeArt species={style.id} progress={item.progress??0} x={x} y={y}/>

          </g>};
        })}/>
        <g aria-hidden="true">{sorted.filter(cell=>cell.question).map(({col,row,question:q})=>{const item=q!,x=(col-row)*48,y=(col+row)*25;return <g key={item.id} className="forest-map-badge" data-tree-id={item.id} transform={`translate(${x},${y+12})`} onClick={()=>selectTree(item.id)}><rect x={-14} y={-5.5} width={28} height={11} rx={5.5} fill={item.id===active?.id?"#f9f6de":item.progress===100?"#e7d68f":styleFor(item).color}/><text textAnchor="middle" dominantBaseline="central" fill="#254d3d" fontSize={7.5} fontWeight={650}>{item.progress??0}%</text></g>;})}</g>
      </ForestViewport>
      {!questions.length&&<div className="forest-empty"><Sprout size={24}/><strong>你的森林，从一个任务开始。</strong><Button onClick={onCreate}><Plus size={15}/>新建第一个任务</Button></div>}
      {pageCount>1&&<div className="forest-pagination"><button aria-label="上一片林地" disabled={safePage===0} onClick={()=>changePage(safePage-1)}><ChevronLeft size={16}/></button><span>第 {safePage+1} / {pageCount} 片林地</span><button aria-label="下一片林地" disabled={safePage===pageCount-1} onClick={()=>changePage(safePage+1)}><ChevronRight size={16}/></button></div>}
    </div>{detailsVisible&&<aside ref={inspectorRef} className="forest-inspector" id="forest-tree-details">
      {active?<><Button className="focus-from-forest" variant="outline" onClick={()=>onFocus(active.id)}><Focus size={15}/>专注这项任务</Button><span className="inspector-eyebrow"><span className="subject-tree-chip" style={{color:activeStyle.color}}>{activeSubject?.title??"未归类"} · {activeStyle.name}</span></span><h3>{active.title}</h3><p className="inspector-path">{ancestors(nodes,active.parentId).map(n=>n.title).join(" / ")||"未归入科目"}</p><div className="inspector-growth"><TreeArt species={activeStyle.id} progress={progress} label={stage.name}/><div><strong>{progress}<span>%</span></strong><p>{stage.name}</p></div></div><TaskProgressControls key={active.id} node={active} compact onChange={(patch,intent)=>onUpdate(active.id,patch,intent)} onCommit={celebrate=>onCommit(active.id,celebrate)}/><p className="inspector-status">{progressLabel(progress)}</p><Button className="open-forest-note" variant="outline" onClick={()=>onOpen(active.id)}>打开任务与笔记<ArrowUpRight size={15}/></Button><p className="forest-adjust-hint">点击森林空白处，可收起详情。</p></>:<div className="inspector-empty"><Trees size={28}/><h3>从一个任务开始</h3><p>新建任务后，这里可以直接调整它的进度。章节和科目自动汇总。</p></div>}
    </aside>}</div>
  </section>;
}
