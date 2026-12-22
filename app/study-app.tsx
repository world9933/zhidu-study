"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronDown, ChevronRight, CircleHelp, CircleCheck, CloudCheck, CloudOff, FileText, Folder, FolderOpen, FolderPlus, LayoutGrid, LoaderCircle, MoreHorizontal, Move, PenLine, Plus, RotateCcw, Trash2, X, Sprout, CornerDownRight, Download, Upload, Trees, HardDrive, LogOut, Check, ListTree, GripVertical, IndentIncrease, IndentDecrease, Keyboard, Undo2, Focus, Maximize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sidebar, SidebarProvider, SidebarContent, SidebarHeader, SidebarFooter, SidebarInset, SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogAction, AlertDialogCancel } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable";
import { SidebarWidthHandle, useLayoutPreferences, type LayoutPreferences } from "./layout-controls";
import { TREE_STYLES, subjectStyles, nextTreeStyle } from "@/lib/forest";
import { TreeArt } from "./tree-art";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyMedia } from "@/components/ui/empty";
import { Toaster, toast } from "sonner";
import { ProgressRing } from "./progress-ring";
import { TaskProgressControls, PROGRESS_LEVELS as levels } from "./task-progress";
import { TaskNotes } from "./task-notes";
import { ProgressFeedbackLayer, ProgressFeedbackSettings, useProgressFeedback } from "./progress-feedback";
import { useBackgroundAudio } from "./background-audio";
import { FocusTask } from "./focus-task";
import { useFocusCountdown } from "./use-focus-countdown";
import type { ProgressIntent } from "@/lib/progress-feedback";
import { stepTaskProgress } from "@/lib/focus-task-flow";
import { useNotebook, type StorageMode } from "./use-notebook";
import { LearningForest } from "./learning-forest";
import type { ForestResidentEvent } from "./forest-residents";
import { RESIDENT_NAMES, type ResidentId } from "@/lib/forest-residents";
import "./directory-outline.css";
import "./rain-study-theme.css";
import { insertOutlineNode, moveOutlineNode, moveOutlineToRoot, outlineIndentLocation, deleteOutlineNode, restoreOutlineDeletion, type OutlineDeletion, type OutlinePosition } from "@/lib/notebook-outline";
import { makeFullStudyBackup, parseFullStudyBackup, restoreFullStudyBackup, type FullStudyImport } from "@/lib/study-backup";
import { localWorkspaceIdentity } from "@/lib/local-workspace";
import { prepareTaskAttachment, saveTaskAttachment, type ImageStorageMode } from "@/lib/task-image-storage";
import { getTaskAttachments, MAX_ATTACHMENTS_PER_SECTION, type TaskAttachment, type AttachmentSection } from "@/lib/task-attachments";
import release from "@/lib/app-release.json";
import { ancestors, descendants, questionsIn, summarize, formatMean, progressColor, progressLabel, moveNode, applyQuestionPatch, newId, type QuestionPatch, type StudyNode, type TreeStyleId, type Notebook } from "@/lib/notebook";

type EditModal = {mode:"create"|"rename"|"move"; kind:"folder"|"question"; id?:string; parent:string|null};
const UNTITLED_NAME="无标题";
type InlineEdit={key:string;kind:"folder"|"question";parentId:string|null;id:string;title:string;error?:string};
type InlineTarget={id:string};
type PendingInline={owner:string|null;request:number;closed:boolean;kind:"folder"|"question";parentId:string|null;node?:StudyNode;afterId?:string;target?:InlineTarget};
type OutlineDrop={id:string|null;position:OutlinePosition};
type OutlineDrag={id:string;pointerId:number;x:number;y:number;active:boolean};
type Confirmation = {type:"delete";id:string}|{type:"clear"|"reload"|"overwrite"};

export default function StudyApp({signedIn,storageMode="cloud",ownerKey}:{signedIn:boolean;storageMode?:StorageMode;ownerKey?:string}) {
  const layout=useLayoutPreferences();
  return <SidebarProvider style={{"--sidebar-width":`${layout.preferences.sidebarWidth}px`} as CSSProperties}><Workspace signedIn={signedIn} storageMode={storageMode} ownerKey={ownerKey} layout={layout.preferences} updateLayout={layout.update} layoutReady={layout.ready}/><Toaster position="bottom-center" richColors/></SidebarProvider>;
}

function Workspace({signedIn,storageMode,ownerKey,layout,updateLayout,layoutReady}:{signedIn:boolean;storageMode:StorageMode;ownerKey?:string;layout:LayoutPreferences;updateLayout:(patch:Partial<LayoutPreferences>,persist?:boolean)=>void;layoutReady:boolean}) {
  const local=storageMode==="local";
  const store=useNotebook(signedIn,storageMode);
  const {notebook,flush}=store;
  function mutate(updater:(old:Notebook)=>Notebook){
    store.mutate(updater);
    store.settleResidents("structure");
  }
  const backgroundAudio=useBackgroundAudio();
  const feedback=useProgressFeedback(store.current,store.getGeneration(),store.loaded,backgroundAudio);
  const [focusedId,setFocusedId]=useState<string|null>(null);
  const [focusSession,setFocusSession]=useState(0);
  const focusSessionRef=useRef(0);
  const focusIdentity=useRef<{taskId:string;session:number}|null>(null);
  const focusTrigger=useRef<HTMLElement|null>(null);
  const {setOpenMobile,isMobile}=useSidebar();
  const [selected,setSelected]=useState<string|null>(null);
  const [expanded,setExpanded]=useState<Set<string>>(new Set(["math","linear","chapter2","section4","control","stability"]));
  const [view,setView]=useState("forest");
  const [residentEvent,setResidentEvent]=useState<ForestResidentEvent|null>(null);
  const residentSequence=useRef(0);
  const residentPresentation=useRef({generation:store.getGeneration(),forestVisible:false});
  const pendingResidentNotice=useRef<{generation:number;unlocked:ResidentId[];complete:boolean}|null>(null);
  const residentProgressIntents=useRef(new Map<string,ProgressIntent>());
  const importInput=useRef<HTMLInputElement>(null);
  const importReadRequest=useRef(0);
  const [pendingImport,setPendingImport]=useState<(FullStudyImport&{name:string})|null>(null);
  const [importing,setImporting]=useState(false);
  const [exporting,setExporting]=useState(false);
  const [backupProgress,setBackupProgress]=useState("");
  const imageMode:ImageStorageMode=local?"local":signedIn?"cloud":"preview";
  const draftScopeKey=(()=>{try{return local?`local:${localWorkspaceIdentity()}`:ownerKey?`cloud:${ownerKey}`:undefined;}catch{return undefined;}})();
  const focusCountdown=useFocusCountdown(draftScopeKey);
  const attachmentJobs=useRef(new Map<string,{taskId:string;section:AttachmentSection;controller:AbortController;generation:number}>());
  const [uploadingKeys,setUploadingKeys]=useState<Set<string>>(new Set());
  const importController=useRef<AbortController|null>(null);
  const mounted=useRef(true);
  const [inlineEdit,setInlineEdit]=useState<InlineEdit|null>(null);
  const inlineRef=useRef<InlineEdit|null>(null);
  const inlineInput=useRef<HTMLInputElement>(null);
  const pendingInline=useRef<PendingInline|null>(null);
  const inlineRequest=useRef(0);
  const inlineComposition=useRef<{key:string;active:boolean;blurred:boolean}|null>(null);
  const loadedRef=useRef(store.loaded);loadedRef.current=store.loaded;
  const [modal,setModal]=useState<EditModal|null>(null);
  const [name,setName]=useState("");
  const [targetFolder,setTargetFolder]=useState("root");
  const [modalError,setModalError]=useState("");
  const [confirm,setConfirm]=useState<Confirmation|null>(null);
  const [showGuide,setShowGuide]=useState(false);
  const [showDirectoryHelp,setShowDirectoryHelp]=useState(false);
  const [outlineExpanded,setOutlineExpanded]=useState(false);
  const outlineExpandedRef=useRef(false);outlineExpandedRef.current=outlineExpanded;
  const outlineViewport=useRef<HTMLElement|null>(null);
  const outlineExpandButton=useRef<HTMLButtonElement|null>(null);
  const outlineCloseButton=useRef<HTMLButtonElement|null>(null);
  const outlineScroll=useRef({sidebar:0,expanded:0});
  const deletionHistory=useRef<Array<{key:string;deletion:OutlineDeletion}>>([]);
  const [canUndoDeletion,setCanUndoDeletion]=useState(false);
  useEffect(()=>{if(!store.loaded){deletionHistory.current=[];setCanUndoDeletion(false);}},[store.loaded]);
  const [dropTarget,setDropTarget]=useState<OutlineDrop|null>(null);
  const [draggingId,setDraggingId]=useState<string|null>(null);
  const outlineDrag=useRef<OutlineDrag|null>(null);
  const nodes=notebook.nodes;
  const current=nodes.find(n=>n.id===selected);
  const focusedTask=nodes.find(n=>n.id===focusedId&&n.kind==="question");
  const question=current?.kind==="question"?current:null;
  const folder=current?.kind==="folder"?current:null;
  const scopedQuestions=questionsIn(nodes,folder?.id??null);
  const stats=summarize(scopedQuestions);
  const path=ancestors(nodes,current?.id??null);
  const allStats=summarize(questionsIn(nodes,null));
  residentPresentation.current={generation:store.getGeneration(),forestVisible:!question&&!focusedTask&&view==="forest"};
  const currentParent=question?.parentId??folder?.id??null;
  const styles=subjectStyles(nodes);
  const rootSubject=path[0]?.kind==="folder"?path[0]:null;
  const subjects=nodes.filter(n=>n.kind==="folder"&&n.parentId===null);
  const childFolders=nodes.filter(n=>n.kind==="folder"&&n.parentId===(folder?.id??null));

  useEffect(()=>{
    pendingResidentNotice.current=null;setResidentEvent(null);
  },[selected,focusedId,focusSession,view,store.loaded]);
  useEffect(()=>{if(!store.loaded)residentProgressIntents.current.clear();},[store.loaded]);
  useEffect(()=>{
    const cancel=()=>{if(document.hidden){pendingResidentNotice.current=null;setResidentEvent(null);}};
    document.addEventListener("visibilitychange",cancel);
    return()=>document.removeEventListener("visibilitychange",cancel);
  },[]);
  useEffect(()=>{if(!feedback.preferences.effects){pendingResidentNotice.current=null;setResidentEvent(null);}},[feedback.preferences.effects]);
  useEffect(()=>{
    if(!residentEvent)return;
    const timer=setTimeout(()=>setResidentEvent(null),12000);
    return()=>clearTimeout(timer);
  },[residentEvent]);

  function cancelResidentPresentation(){pendingResidentNotice.current=null;setResidentEvent(null);}

  async function settleAndSaveResidents(celebrate=true,reason:"progress"|"structure"="progress"){
    const generation=store.getGeneration();
    const delta=celebrate?store.settleResidents(reason):null;
    if(delta&&celebrate&&feedback.preferences.effects&&!document.hidden){
      const pending=pendingResidentNotice.current;
      pendingResidentNotice.current={generation,
        unlocked:[...new Set([...(pending?.generation===generation?pending.unlocked:[]),...delta.unlocked])],
        complete:delta.complete||!!(pending?.generation===generation&&pending.complete)};
    }
    const saved=await flush();
    const pending=pendingResidentNotice.current;
    if(!saved){pendingResidentNotice.current=null;return false;}
    if(!pending||pending.generation!==generation||store.getGeneration()!==generation||residentPresentation.current.generation!==generation||document.hidden)return true;
    pendingResidentNotice.current=null;
    if(!mounted.current)return true;
    feedback.announceResidents(pending.unlocked.map(id=>RESIDENT_NAMES[id]),pending.complete);
    if(residentPresentation.current.forestVisible)setResidentEvent({sequence:++residentSequence.current,unlocked:pending.unlocked,complete:pending.complete});
    return true;
  }

  useEffect(()=>{
    mounted.current=true;
    const beforeUnload=(event:BeforeUnloadEvent)=>{
      if((local||signedIn)&&(attachmentJobs.current.size||importController.current)){event.preventDefault();event.returnValue="";}
    };
    window.addEventListener("beforeunload",beforeUnload);
    return()=>{mounted.current=false;for(const job of attachmentJobs.current.values())job.controller.abort();attachmentJobs.current.clear();importController.current?.abort();window.removeEventListener("beforeunload",beforeUnload);};
  },[local,signedIn]);
  useEffect(()=>{
    const invalid=new Set(Array.from(attachmentJobs.current.values()).filter(job=>!store.loaded||job.generation!==store.getGeneration()||!nodes.some(node=>node.id===job.taskId&&node.kind==="question")).map(job=>job.taskId));
    if(invalid.size)cancelAttachmentUploads(invalid);
  },[nodes,store.loaded]);

  useEffect(()=>{
    if(!inlineEdit)return;
    const key=inlineEdit.key;
    const frame=requestAnimationFrame(()=>{if(inlineRef.current?.key!==key)return;const input=inlineInput.current;input?.focus();input?.setSelectionRange(input.value.length,input.value.length);input?.scrollIntoView({block:"nearest"});});
    return()=>cancelAnimationFrame(frame);
  },[inlineEdit?.key]);
  useEffect(()=>{
    const edit=inlineRef.current;
    if(edit&&(!nodes.some(node=>node.id===edit.id)||edit.parentId&&!nodes.some(node=>node.id===edit.parentId&&node.kind==="folder"))){inlineRef.current=null;setInlineEdit(null);}
  },[nodes]);
  useEffect(()=>{
    if(!outlineExpanded){
      const frame=requestAnimationFrame(()=>{if(!outlineExpandedRef.current&&outlineViewport.current)outlineViewport.current.scrollTop=outlineScroll.current.sidebar;});
      return()=>cancelAnimationFrame(frame);
    }
    // The mobile Sheet stays open below the expanded outline, including while a child dialog is open.
    const stopSidebarShortcut=(event:KeyboardEvent)=>{
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="b"){event.preventDefault();event.stopImmediatePropagation();}
    };
    window.addEventListener("keydown",stopSidebarShortcut,true);
    return()=>window.removeEventListener("keydown",stopSidebarShortcut,true);
  },[outlineExpanded]);

  function invalidatePendingInline(){inlineRequest.current++;pendingInline.current=null;}
  function prepareInline(kind:"folder"|"question",parentId:string|null,node?:StudyNode,afterId?:string):InlineTarget|null{
    if(!loadedRef.current){toast.info("请等待学习记录载入后再创建或改名。");return null;}
    if(!finishInline())return null;
    try{
      const existing=store.current.current.nodes;
      const item=node?existing.find(n=>n.id===node.id):undefined;
      if(node&&!item)throw new Error("这个项目已不存在，请选择当前目录中的项目。");
      if(item)return {id:item.id};
      if(existing.length>=2000)throw new Error("目录项目已达到上限，请先整理不需要的项目。");
      if(parentId&&!existing.some(n=>n.id===parentId&&n.kind==="folder"))throw new Error("请选择一个有效的上级文件夹。");
      // New rows are real records immediately, even before a name is entered.
      return {id:createNode(kind,UNTITLED_NAME,parentId,true,afterId).id};
    }catch(error){toast.error(error instanceof Error?error.message:"创建失败，请重试。");return null;}
  }
  function activateInline(target:InlineTarget){
    if(!loadedRef.current)return;
    const item=store.current.current.nodes.find(n=>n.id===target.id);if(!item)return;
    const edit:InlineEdit={id:item.id,key:newId(),kind:item.kind,parentId:item.parentId,title:item.title===UNTITLED_NAME?"":item.title};
    inlineComposition.current=null;inlineRef.current=edit;setInlineEdit(edit);
    setSelected(item.id);
    if(edit.parentId)setExpanded(old=>new Set([...old,...ancestors(store.current.current.nodes,edit.parentId).map(n=>n.id)]));
  }
  function advanceInline(){
    const pending=pendingInline.current;
    if(!pending||pending.request!==inlineRequest.current)return;
    if(!pending.target){
      const target=prepareInline(pending.kind,pending.parentId,pending.node,pending.afterId);
      if(!target){
        // Keep the next command until the previous Chinese/IME composition has finished.
        if(!inlineComposition.current?.active)pendingInline.current=null;
        return;
      }
      if(pendingInline.current!==pending)return;
      pending.target=target;
    }
    if(pending.closed){pendingInline.current=null;activateInline(pending.target);}
  }
  function requestInline(owner:string|null,kind:"folder"|"question",parentId:string|null,node?:StudyNode,afterId?:string){
    invalidatePendingInline();
    pendingInline.current={owner,kind,parentId,node,afterId,closed:owner===null,request:inlineRequest.current};
    advanceInline();
  }
  function beginInline(kind:"folder"|"question",parentId:string|null,node?:StudyNode,afterId?:string){
    requestInline(null,kind,parentId,node,afterId);
  }
  function queueInline(owner:string,kind:"folder"|"question",parentId:string|null,node?:StudyNode){
    requestInline(owner,kind,parentId,node);
  }
  function closeInlineMenu(owner:string,event:Event){
    const pending=pendingInline.current;
    if(pending?.owner===owner&&pending.request===inlineRequest.current){
      // Focus only after this menu has fully unmounted, including its exit animation.
      pending.closed=true;event.preventDefault();advanceInline();
    }else if(inlineRef.current)event.preventDefault();
  }
  function changeInlineDraft(key:string,title:string){
    if(inlineRef.current?.key!==key)return;
    const next={...inlineRef.current,title,error:undefined};inlineRef.current=next;setInlineEdit(next);
  }
  function finishInline(cancel=false,key?:string,restoreFocus=false,value?:string):boolean{
    const edit=inlineRef.current;if(!edit||(key&&edit.key!==key))return true;
    const composition=inlineComposition.current;
    if(!cancel&&composition?.key===edit.key&&composition.active){composition.blurred=true;return false;}
    const input=inlineInput.current;
    const title=(value??(input?.dataset.inlineKey===edit.key?input.value:edit.title)).trim();
    inlineRef.current=null;inlineComposition.current=null;setInlineEdit(null);
    try{
      if(!cancel)renameNode(edit.id,title||UNTITLED_NAME);
      if(restoreFocus)requestAnimationFrame(()=>{if(!inlineRef.current&&!pendingInline.current)document.getElementById(`study-node-${edit.id}`)?.focus();});
      return true;
    }catch(error){const next={...edit,title,error:error instanceof Error?error.message:"请检查名称。"};inlineRef.current=next;setInlineEdit(next);requestAnimationFrame(()=>{if(inlineRef.current?.key===edit.key)inlineInput.current?.focus();});return false;}
  }
  function renameNode(id:string,title:string){
    const trimmed=title.trim();if(!trimmed||trimmed.length>120)throw new Error("请输入 1–120 个字的名称。");
    const existing=store.current.current.nodes.find(node=>node.id===id);
    if(!existing||existing.title===trimmed)return;
    mutate(old=>({...old,nodes:old.nodes.map(node=>node.id===id?{...node,title:trimmed,updatedAt:new Date().toISOString()}:node)}));void flush();
  }
  function chooseTreeStyle(id:string,treeStyle:TreeStyleId){
    mutate(old=>{const assigned=subjectStyles(old.nodes);return {...old,nodes:old.nodes.map(node=>node.kind==="folder"&&node.parentId===null?{...node,treeStyle:node.id===id?treeStyle:assigned.get(node.id)!.id,updatedAt:node.id===id?new Date().toISOString():node.updatedAt}:node)};});void flush();
  }
  function continueInline(edit:InlineEdit,value:string,saveOnly=false){
    if(inlineRef.current?.key!==edit.key)return;
    if(!value.trim()){finishInline(false,edit.key,true,value);return;}
    if(!finishInline(false,edit.key,saveOnly,value)||saveOnly)return;
    const saved=store.current.current.nodes.find(node=>node.id===edit.id);
    if(saved)beginInline(saved.kind,saved.parentId,undefined,saved.id);
  }
  function shiftInline(outdent:boolean){
    const edit=inlineRef.current;if(!edit||inlineComposition.current?.active)return;
    const value=inlineInput.current?.dataset.inlineKey===edit.key?inlineInput.current.value:edit.title;
    const location=outlineIndentLocation(store.current.current.nodes,edit,outdent);
    if(!location){toast.info(outdent?"已经在最外层了。":"前一个同级项目需要是文件夹，才能缩进到里面。");return;}
    invalidatePendingInline();
    if(!finishInline(false,edit.key,false,value))return;
    try{mutate(old=>moveOutlineNode(old,edit.id,location.afterId??location.parentId!,location.afterId?"after":"inside"));void flush();}
    catch(error){toast.error(error instanceof Error?error.message:"移动失败。");activateInline(edit);return;}
    const next:InlineEdit={...edit,parentId:location.parentId,key:newId(),title:value,error:undefined};
    inlineComposition.current=null;inlineRef.current=next;setInlineEdit(next);
    if(location.parentId)setExpanded(old=>new Set([...old,...ancestors(store.current.current.nodes,location.parentId).map(node=>node.id)]));
  }
  function inlineField(){
    if(!inlineEdit)return null;
    const edit=inlineEdit;
    return <div className="inline-name-field"><Input key={edit.key} ref={inlineInput} data-inline-key={edit.key} className="tree-name-input" aria-label={edit.kind==="folder"?"文件夹名称":"任务名称"} placeholder={UNTITLED_NAME} maxLength={120} autoComplete="off" value={edit.title} onChange={event=>changeInlineDraft(edit.key,event.currentTarget.value)} onCompositionStart={()=>{inlineComposition.current={key:edit.key,active:true,blurred:false};}} onCompositionEnd={event=>{
      if(inlineRef.current?.key!==edit.key)return;
      const input=event.currentTarget,blurred=inlineComposition.current?.key===edit.key&&inlineComposition.current.blurred;
      const nextRequest=pendingInline.current;
      inlineComposition.current=null;changeInlineDraft(edit.key,input.value);
      if(blurred)requestAnimationFrame(()=>{
        if(inlineRef.current?.key===edit.key){
          if((document.activeElement!==input||pendingInline.current)&&finishInline(false,edit.key,false,input.value))advanceInline();
        }else if(!inlineRef.current&&nextRequest&&pendingInline.current===nextRequest&&nextRequest.request===inlineRequest.current){
          // A normal blur can finish the old input before this frame; still continue its queued command.
          advanceInline();
        }
      });
    }} onBlur={event=>{changeInlineDraft(edit.key,event.currentTarget.value);finishInline(false,edit.key,false,event.currentTarget.value);}} onPointerDown={event=>event.stopPropagation()} onContextMenu={event=>event.stopPropagation()} onKeyDown={event=>{
      event.stopPropagation();
      if(inlineRef.current?.key!==edit.key||event.nativeEvent.isComposing||event.keyCode===229||(inlineComposition.current?.key===edit.key&&inlineComposition.current.active))return;
      if((event.key==="Backspace"||event.key==="Delete")&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&event.currentTarget.value===""){
        event.preventDefault();
        // The key that removes the last character still only edits text. A new
        // press on an already-empty name deletes the record, preserving its saved name for undo.
        if(!event.repeat&&store.loaded&&!outlineDrag.current){invalidatePendingInline();if(finishInline(true,edit.key))deleteFromOutline(edit.id);}
      }else if(event.key==="Enter"){event.preventDefault();if(!event.repeat)continueInline(edit,event.currentTarget.value,event.ctrlKey||event.metaKey);}
      else if(event.key==="Escape"){event.preventDefault();invalidatePendingInline();finishInline(true,edit.key,true);}
      else if(event.key==="Tab"&&!event.ctrlKey&&!event.metaKey){event.preventDefault();if(!event.repeat)shiftInline(event.shiftKey);}
    }}/>{edit.error&&<span className="inline-name-error" role="alert">{edit.error}</span>}</div>;
  }
  function rightClickMenu(node:StudyNode|null){
    const owner=`context:${node?.id??"root"}`;
    return <ContextMenuContent className="action-menu tree-context-menu" onCloseAutoFocus={event=>closeInlineMenu(owner,event)}>
      {(!node||node.kind==="folder")?<><ContextMenuItem onSelect={()=>queueInline(owner,"question",node?.id??null)}><FileText/>新建任务</ContextMenuItem><ContextMenuItem onSelect={()=>queueInline(owner,"folder",node?.id??null)}><FolderPlus/>{node?"新建子文件夹":"新建科目文件夹"}</ContextMenuItem></>:<ContextMenuItem onSelect={()=>queueInline(owner,"question",node.parentId)}><FileText/>新建同级任务</ContextMenuItem>}
      {node&&<><ContextMenuSeparator/><ContextMenuItem onSelect={()=>queueInline(owner,node.kind,node.parentId,node)}><PenLine/>重命名<span className="menu-shortcut">F2</span></ContextMenuItem><ContextMenuItem onSelect={()=>openEdit(node,"move")}><Move/>移动到…</ContextMenuItem><ContextMenuSeparator/><ContextMenuItem variant="destructive" onSelect={()=>setConfirm({type:"delete",id:node.id})}><Trash2/>删除{node.kind==="folder"?"文件夹":"任务"}</ContextMenuItem></>}
    </ContextMenuContent>;
  }

  function attachmentKey(taskId:string,section:AttachmentSection){return JSON.stringify([taskId,section]);}
  function attachmentPatch(section:AttachmentSection,attachments:TaskAttachment[]):QuestionPatch{
    return section==="prompt"?{promptImages:undefined,promptAttachments:attachments}:{notesAttachments:attachments};
  }
  function cancelAttachmentUploads(ids?:Set<string>){
    let changed=false;
    for(const [key,job] of attachmentJobs.current){
      if(ids&&!ids.has(job.taskId))continue;
      job.controller.abort();attachmentJobs.current.delete(key);changed=true;
    }
    if(changed&&mounted.current)setUploadingKeys(new Set(attachmentJobs.current.keys()));
  }
  async function addTaskAttachments(taskId:string,section:AttachmentSection,files:File[]){
    if(!files.length)return;
    const key=attachmentKey(taskId,section);
    if(attachmentJobs.current.has(key)){toast.info("这个区域的附件还在添加中，请稍等。");return;}
    if(!loadedRef.current||importController.current){toast.info("请等待当前记录载入完成。");return;}
    const node=store.current.current.nodes.find(item=>item.id===taskId&&item.kind==="question");
    if(!node)return;
    const job={taskId,section,controller:new AbortController(),generation:store.getGeneration()},signal=job.controller.signal;
    const originalIds=new Set(getTaskAttachments(node,section).map(attachment=>attachment.id));
    attachmentJobs.current.set(key,job);setUploadingKeys(new Set(attachmentJobs.current.keys()));
    const currentTask=()=>{
      const latest=store.current.current.nodes.find(item=>item.id===taskId&&item.kind==="question");
      if(signal.aborted||!mounted.current||!loadedRef.current||job.generation!==store.getGeneration()||!latest)throw new DOMException("已取消附件处理。","AbortError");
      return latest;
    };
    try{
      if(files.length>MAX_ATTACHMENTS_PER_SECTION)throw new Error(`每个区域最多添加 ${MAX_ATTACHMENTS_PER_SECTION} 个附件，请分批整理。`);
      const prepared:Array<{attachment:TaskAttachment;blob:Blob}>=[];
      for(const file of files){
        const item=await prepareTaskAttachment(file,signal);currentTask();
        if(!originalIds.has(item.attachment.id)&&!prepared.some(value=>value.attachment.id===item.attachment.id))prepared.push(item);
      }
      if(!prepared.length){toast.info("这些附件已在当前区域中。");return;}
      const latestAttachments=getTaskAttachments(currentTask(),section);
      const added=prepared.filter(item=>!latestAttachments.some(attachment=>attachment.id===item.attachment.id));
      if(latestAttachments.length+added.length>MAX_ATTACHMENTS_PER_SECTION)throw new Error(`每个区域最多保留 ${MAX_ATTACHMENTS_PER_SECTION} 个附件，请先移除不需要的附件。`);
      if(!local){
        const candidate={...store.current.current,nodes:store.current.current.nodes.map(item=>item.id===taskId?{...item,...attachmentPatch(section,[...getTaskAttachments(item,section),...added.map(value=>value.attachment)])}:item)};
        if(new TextEncoder().encode(JSON.stringify(candidate)).length>1_490_000)throw new Error("当前记录已接近在线版容量，请先精简较长笔记后添加附件。");
      }
      for(const item of added){await saveTaskAttachment(item.attachment,item.blob,imageMode,signal);currentTask();}
      // Merge into the original task AND section after every file is saved.
      // Parallel uploads in the other section and current text edits survive.
      currentTask();
      let addedCount=0;
      mutate(old=>{
        const task=old.nodes.find(item=>item.id===taskId&&item.kind==="question");if(!task)return old;
        const currentAttachments=getTaskAttachments(task,section),nextAttachments=[...currentAttachments];
        for(const item of added)if(!nextAttachments.some(attachment=>attachment.id===item.attachment.id))nextAttachments.push(item.attachment);
        if(nextAttachments.length>MAX_ATTACHMENTS_PER_SECTION)throw new Error(`每个区域最多保留 ${MAX_ATTACHMENTS_PER_SECTION} 个附件。`);
        addedCount=nextAttachments.length-currentAttachments.length;
        if(!addedCount)return old;
        const next={...old,nodes:old.nodes.map(item=>item.id===taskId?{...item,...attachmentPatch(section,nextAttachments),updatedAt:new Date().toISOString()}:item)};
        if(!local&&new TextEncoder().encode(JSON.stringify(next)).length>1_490_000)throw new Error("当前记录已接近在线版容量，请先精简较长笔记后添加附件。");
        return next;
      });
      const saved=await flush();currentTask();
      if(addedCount)saved?toast.success(`已添加 ${addedCount} 个附件`):toast.warning("附件已添加，记录尚未保存，请查看页面提示。");
    }catch(error){
      if(!signal.aborted&&!(error instanceof DOMException&&error.name==="AbortError"))toast.error(error instanceof Error?error.message:"附件添加失败，请重试。");
    }finally{
      if(attachmentJobs.current.get(key)===job){attachmentJobs.current.delete(key);if(mounted.current)setUploadingKeys(new Set(attachmentJobs.current.keys()));}
    }
  }
  function removeTaskAttachment(taskId:string,section:AttachmentSection,attachmentId:string){
    const node=store.current.current.nodes.find(item=>item.id===taskId&&item.kind==="question");
    if(!node)return;
    const currentAttachments=getTaskAttachments(node,section),index=currentAttachments.findIndex(attachment=>attachment.id===attachmentId);
    if(index<0)return;
    const removed=currentAttachments[index],generation=store.getGeneration();
    updateQuestion(taskId,attachmentPatch(section,currentAttachments.filter(attachment=>attachment.id!==attachmentId)));void flush();
    toast.success("已移除附件",{duration:10000,action:{label:"撤销",onClick:()=>{
      if(!mounted.current||!loadedRef.current||generation!==store.getGeneration())return;
      const latest=store.current.current.nodes.find(item=>item.id===taskId&&item.kind==="question");
      if(!latest)return;
      const attachments=[...getTaskAttachments(latest,section)];
      if(attachments.some(attachment=>attachment.id===attachmentId))return;
      if(attachments.length>=MAX_ATTACHMENTS_PER_SECTION){toast.info("附件数量已达到上限，请先移除一个附件。");return;}
      attachments.splice(Math.min(index,attachments.length),0,removed);updateQuestion(taskId,attachmentPatch(section,attachments));void flush();
    }}});
  }
  async function exportBackup(){
    if(exporting||!finishInline())return;
    if(attachmentJobs.current.size){toast.info("附件还在添加中，请完成后再导出备份。");return;}
    setExporting(true);
    try{
      if(!await flush())throw new Error("请先处理当前目录的保存提示，再导出学习备份。");
      const backupNotebook=store.current.current,backupResidents=store.currentResidents.current,backupGeneration=store.getGeneration();
      const blob=await makeFullStudyBackup({notebook:backupNotebook,forestResidents:backupResidents,mode:imageMode,assertCurrent:()=>{if(store.current.current!==backupNotebook||store.currentResidents.current!==backupResidents||store.getGeneration()!==backupGeneration||store.isDirty())throw new Error("导出期间目录发生变化，请重新导出学习备份。");},onProgress:(message,done,total)=>toast.loading(`${message}（${done} / ${total}）`,{id:"full-backup"})});
      if(!mounted.current)return;
      const url=URL.createObjectURL(blob),anchor=document.createElement("a");
      anchor.href=url;anchor.download=`知度_学习森林_${new Date().toISOString().slice(0,10)}.zip`;
      document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
      toast.success("已导出任务、进度、笔记和附件",{id:"full-backup"});
    }catch(error){toast.error(error instanceof Error?error.message:"备份未完成，请重试。",{id:"full-backup"});}
    finally{if(mounted.current)setExporting(false);}
  }
  async function readImport(file:File|undefined){
    if(!file||importController.current)return;
    const request=++importReadRequest.current;
    try{
      toast.loading("正在核对备份文件和摘要…",{id:"read-backup"});
      const value=await parseFullStudyBackup(file);if(mounted.current&&request===importReadRequest.current&&!importController.current)setPendingImport({name:file.name,...value});
    }catch(error){if(request===importReadRequest.current)toast.error(error instanceof Error?error.message:"无法读取备份");}
    finally{toast.dismiss("read-backup");if(importInput.current&&request===importReadRequest.current)importInput.current.value="";}
  }
  async function applyImport(){
    if(!pendingImport||importing||!finishInline())return;
    feedback.clear();cancelResidentPresentation();residentProgressIntents.current.clear();importReadRequest.current++;invalidatePendingInline();cancelAttachmentUploads();setImporting(true);
    const controller=new AbortController(),generation=store.getGeneration();importController.current=controller;
    try{
      if(!local&&new TextEncoder().encode(JSON.stringify(pendingImport.notebook)).length>1_490_000)throw new Error("这份备份超过在线版容量，请先在本地版精简较长笔记。");
      if(imageMode!=="preview") {
        if(!await flush())throw new Error("请先处理当前目录的保存提示，再恢复学习备份。");
        if(generation!==store.getGeneration())throw new Error("当前学习空间已重新载入，请重新选择备份。");
        await restoreFullStudyBackup(pendingImport,{mode:imageMode,signal:controller.signal,onProgress:(message,done,total)=>setBackupProgress(`${message}（${done} / ${total}）`)});
        setPendingImport(null);window.location.reload();return;
      } else {
        for(const item of pendingImport.attachments)await saveTaskAttachment(item.attachment,item.blob,imageMode,controller.signal);
        if(controller.signal.aborted||!mounted.current)return;
        await store.replace(pendingImport.notebook,generation,pendingImport.forestResidents);
      }
      clearDeletionHistory();select(null);
      setExpanded(new Set(pendingImport.notebook.nodes.filter(n=>n.kind==="folder"&&n.parentId===null).map(n=>n.id)));
      setPendingImport(null);
      toast.success("备份已载入预览，请登录或使用离线版保存");
    }catch(error){toast.error(error instanceof Error?error.message:"导入失败");}
    finally{if(importController.current===controller)importController.current=null;if(mounted.current){setImporting(false);setBackupProgress("");}}
  }

  function select(id:string|null) {
    if(!finishInline())return;
    invalidatePendingInline();
    setSelected(id);if(!outlineExpandedRef.current)setOpenMobile(false);
    window.scrollTo(0,0);
    if(id)setExpanded(old=>new Set([...old,...ancestors(store.current.current.nodes,id).map(n=>n.id)]));
  }
  function openCreate(kind:"folder"|"question",parent:string|null=currentParent){
    if(!finishInline())return;
    invalidatePendingInline();
    setName("");setTargetFolder(parent??"root");setModalError("");setModal({mode:"create",kind,parent});
  }
  function openEdit(node:StudyNode,mode:"rename"|"move"){
    if(!finishInline())return;
    invalidatePendingInline();
    setName(node.title);setTargetFolder(node.parentId??"root");setModalError("");setModal({mode,kind:node.kind,id:node.id,parent:node.parentId});
  }
  function createNode(kind:"folder"|"question",title:string,parentId:string|null,quick=false,afterId?:string,id=newId()){
    const name=title.trim()||UNTITLED_NAME;
    if(name.length>120)throw new Error("名称最多为 120 个字。");
    const existing=store.current.current.nodes;
    if(existing.length>=2000)throw new Error("目录项目已达到上限，请先整理不需要的项目。");
    if(parentId&&!existing.some(n=>n.id===parentId&&n.kind==="folder"))throw new Error("请选择一个有效的上级文件夹。");
    const at=new Date().toISOString();
    const node:StudyNode={id,kind,title:name,parentId,createdAt:at,updatedAt:at,...(kind==="question"?{progress:0,prompt:"",notes:""}:parentId===null?{treeStyle:nextTreeStyle(existing)}:{})};
    mutate(old=>({...old,nodes:insertOutlineNode(old.nodes,node,afterId)}));
    if(parentId)setExpanded(old=>new Set([...old,...ancestors(existing,parentId).map(n=>n.id)]));
    if(quick){setSelected(node.id);}else select(node.id);void flush();return node;
  }
  function updateQuestion(id:string,patch:QuestionPatch,intent?:ProgressIntent){
    const before=store.current.current.nodes.find(node=>node.id===id&&node.kind==="question");
    store.mutate(old=>{
      const found=old.nodes.find(n=>n.id===id&&n.kind==="question");
      if(!found)return old;
      const next=applyQuestionPatch(found,patch);
      if(Object.entries(next).every(([key,value])=>found[key as keyof StudyNode]===value))return old;
      return {...old,nodes:old.nodes.map(n=>n.id===id?{...next,updatedAt:new Date().toISOString()}:n)};
    });
    const after=store.current.current.nodes.find(node=>node.id===id&&node.kind==="question");
    if(intent&&before&&after&&before.progress!==after.progress)residentProgressIntents.current.set(id,intent);
    if(intent&&before&&after&&before!==after)feedback.stage(before,after,intent);
  }
  function commitProgress(id:string,celebrate=true){
    const intent=residentProgressIntents.current.get(id);residentProgressIntents.current.delete(id);
    feedback.commit(id,celebrate);void settleAndSaveResidents(celebrate,intent==="target"?"structure":"progress");
  }
  function commitQuestionDraft(id:string){
    if(residentProgressIntents.current.get(id)==="target"){
      residentProgressIntents.current.delete(id);store.settleResidents("structure");
    }
    void flush();
  }
  function relocate(id:string,parentId:string|null){
    invalidatePendingInline();
    try {
      const existing=store.current.current.nodes.find(n=>n.id===id);
      if(existing?.parentId===parentId)return;
      mutate(old=>moveNode(old,id,parentId));
      if(parentId)setExpanded(old=>new Set([...old,...ancestors(store.current.current.nodes,parentId).map(n=>n.id)]));
      void flush();toast.success("已移动");
    }catch(error){toast.error(error instanceof Error?error.message:"移动失败");}
  }
  function submitModal(event:React.FormEvent){
    event.preventDefault();if(!modal)return;
    try {
      if(modal.mode==="create")createNode(modal.kind,name,targetFolder==="root"?null:targetFolder);
      else if(modal.mode==="rename"){
        renameNode(modal.id!,name);
      }else relocate(modal.id!,targetFolder==="root"?null:targetFolder);
      setModal(null);
    }catch(error){setModalError(error instanceof Error?error.message:"请检查输入内容。");}
  }
  function clearDeletionHistory(){deletionHistory.current=[];setCanUndoDeletion(false);}
  function undoOutlineDeletion(key?:string){
    const entry=key?deletionHistory.current.find(item=>item.key===key):deletionHistory.current.at(-1);
    if(!entry||!store.loaded||!finishInline())return;
    try{
      mutate(old=>restoreOutlineDeletion(old,entry.deletion));
      deletionHistory.current=deletionHistory.current.filter(item=>item!==entry);setCanUndoDeletion(deletionHistory.current.length>0);
      invalidatePendingInline();setSelected(entry.deletion.rootId);
      setExpanded(old=>new Set([...old,...ancestors(store.current.current.nodes,entry.deletion.rootId).map(node=>node.id)]));
      void flush();toast.dismiss(entry.key);toast.success("已恢复，进度和笔记一并保留");
      requestAnimationFrame(()=>document.getElementById(`study-node-${entry.deletion.rootId}`)?.focus());
    }catch(error){toast.error(error instanceof Error?error.message:"恢复失败，请重试。");}
  }
  function deleteFromOutline(id:string){
    if(!store.loaded||inlineRef.current||outlineDrag.current)return;
    const before=store.current.current.nodes,node=before.find(item=>item.id===id);if(!node)return;
    const siblings=before.filter(item=>item.parentId===node.parentId),index=siblings.findIndex(item=>item.id===id);
    const nextId=siblings[index+1]?.id??siblings[index-1]?.id??node.parentId;
    try{
      const result=deleteOutlineNode(store.current.current,id),entry={key:newId(),deletion:result.deletion};
      feedback.clear();cancelResidentPresentation();
      cancelAttachmentUploads(new Set(result.deletion.removed.map(item=>item.id)));
      invalidatePendingInline();mutate(()=>result.notebook);
      deletionHistory.current=[...deletionHistory.current.slice(-19),entry];setCanUndoDeletion(true);
      setSelected(nextId);void flush();
      toast.success(`已删除「${node.title}」`,{id:entry.key,duration:12000,description:node.kind==="folder"?`包含 ${result.deletion.removed.length-1} 个子项目，可撤销恢复。`:undefined,action:{label:"撤销",onClick:()=>undoOutlineDeletion(entry.key)}});
      requestAnimationFrame(()=>document.getElementById(nextId?`study-node-${nextId}`:"outline-add-task")?.focus());
    }catch(error){toast.error(error instanceof Error?error.message:"删除失败。");}
  }
  function outlineKeyDown(event:React.KeyboardEvent<HTMLElement>){
    const target=event.target as HTMLElement;
    if(!event.currentTarget.contains(target)||target.closest("input,textarea,[contenteditable='true']")||inlineRef.current||event.nativeEvent.isComposing||event.keyCode===229)return;
    if((event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==="z"){
      if(deletionHistory.current.length){event.preventDefault();if(!event.repeat)undoOutlineDeletion();}return;
    }
    const id=target.closest<HTMLElement>(".outline-row[data-node-id]")?.dataset.nodeId;
    if(id&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&(event.key==="Backspace"||event.key==="Delete")){
      event.preventDefault();if(!event.repeat)deleteFromOutline(id);
    }
  }
  function confirmAction(){
    if(!confirm)return;
    invalidatePendingInline();
    if(confirm.type==="delete"){
      if(!finishInline())return;
      deleteFromOutline(confirm.id);
    }else if(confirm.type==="clear"){
      feedback.clear();cancelResidentPresentation();residentProgressIntents.current.clear();cancelAttachmentUploads();clearDeletionHistory();store.mutate(()=>({example:false,nodes:[]}));store.settleResidents("clear");select(null);void flush();
    }else if(confirm.type==="reload"){
      feedback.clear();cancelResidentPresentation();cancelAttachmentUploads();void store.load();select(null);
    }else void store.retry(true);
    setConfirm(null);
  }
  function contextMenu(node:StudyNode,quick=false){
    const owner=`dropdown:${quick?"tree":"detail"}:${node.id}`;
    return <DropdownMenu onOpenChange={open=>{if(open)invalidatePendingInline();}}><DropdownMenuTrigger asChild><button className="icon-button context-trigger" aria-label={`${node.title}的更多操作`}><MoreHorizontal size={17}/></button></DropdownMenuTrigger><DropdownMenuContent align="end" className="action-menu" onCloseAutoFocus={event=>closeInlineMenu(owner,event)}>
      {node.kind==="folder"&&<><DropdownMenuItem onSelect={()=>quick?queueInline(owner,"question",node.id):openCreate("question",node.id)}><FileText/>新建任务</DropdownMenuItem><DropdownMenuItem onSelect={()=>quick?queueInline(owner,"folder",node.id):openCreate("folder",node.id)}><FolderPlus/>新建子文件夹</DropdownMenuItem><DropdownMenuSeparator/></>}
      <DropdownMenuItem onSelect={()=>quick?queueInline(owner,node.kind,node.parentId,node):openEdit(node,"rename")}><PenLine/>重命名</DropdownMenuItem><DropdownMenuItem onClick={()=>openEdit(node,"move")}><Move/>移动到…</DropdownMenuItem><DropdownMenuSeparator/><DropdownMenuItem variant="destructive" onClick={()=>setConfirm({type:"delete",id:node.id})}><Trash2/>删除{node.kind==="folder"?"文件夹":"任务"}</DropdownMenuItem>
    </DropdownMenuContent></DropdownMenu>;
  }

  function moveInOutline(id:string,targetId:string,position:OutlinePosition){
    if(!finishInline())return;
    invalidatePendingInline();
    try{
      mutate(old=>moveOutlineNode(old,id,targetId,position));
      const item=store.current.current.nodes.find(node=>node.id===id);
      if(item?.parentId)setExpanded(old=>new Set([...old,...ancestors(store.current.current.nodes,item.parentId).map(node=>node.id)]));
      void flush();
    }catch(error){toast.error(error instanceof Error?error.message:"移动失败。");}
  }
  function addSibling(node:StudyNode){beginInline(node.kind,node.parentId,undefined,node.id);}
  function moveFocusedItem(outdent:boolean){
    if(inlineRef.current){shiftInline(outdent);return;}
    const item=store.current.current.nodes.find(node=>node.id===selected);
    if(!item)return;
    const location=outlineIndentLocation(store.current.current.nodes,item,outdent);
    if(!location){toast.info(outdent?"已经在最外层了。":"前一个同级项目需要是文件夹，才能缩进到里面。");return;}
    moveInOutline(item.id,location.afterId??location.parentId!,location.afterId?"after":"inside");
  }
  function focusOutlineNeighbor(id:string,direction:number){
    const visible:StudyNode[]=[];
    const visit=(parent:string|null)=>{for(const item of nodes.filter(node=>node.parentId===parent)){visible.push(item);if(item.kind==="folder"&&expanded.has(item.id))visit(item.id);}};
    visit(null);
    const index=visible.findIndex(item=>item.id===id),next=visible[index+direction];
    if(next){setSelected(next.id);document.getElementById(`study-node-${next.id}`)?.focus();}
  }
  function toggleOutlineFolder(id:string,forceOpen?:boolean){
    const open=expanded.has(id),closing=forceOpen===false||forceOpen===undefined&&open;
    const edit=inlineRef.current;
    // An ancestor must not unmount a composing input before its final text arrives.
    if(closing&&edit&&ancestors(store.current.current.nodes,edit.parentId).some(node=>node.id===id)&&!finishInline())return;
    setExpanded(old=>{const next=new Set(old);if(closing)next.delete(id);else next.add(id);return next;});
  }
  function outlineDropAt(id:string,x:number,y:number):OutlineDrop|null{
    const element=document.elementFromPoint(x,y),row=element?.closest<HTMLElement>(".outline-row[data-node-id]");
    if(row){
      const targetId=row.dataset.nodeId!;
      if(!store.current.current.nodes.some(node=>node.id===targetId)||descendants(store.current.current.nodes,id).has(targetId))return null;
      const bounds=row.getBoundingClientRect(),ratio=(y-bounds.top)/bounds.height;
      return {id:targetId,position:row.dataset.kind==="folder"&&ratio>.25&&ratio<.75?"inside":ratio<.5?"before":"after"};
    }
    return element?.closest(".directory-outline")?{id:null,position:"inside"}:null;
  }
  function cancelOutlineDrag(event?:React.PointerEvent<HTMLElement>){if(event&&outlineDrag.current&&event.pointerId!==outlineDrag.current.pointerId)return;outlineDrag.current=null;setDraggingId(null);setDropTarget(null);}
  function dragOutlinePointer(event:React.PointerEvent<HTMLElement>){
    const drag=outlineDrag.current;if(!drag||event.pointerId!==drag.pointerId)return;
    if(!drag.active&&Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<5)return;
    if(!drag.active){drag.active=true;setDraggingId(drag.id);}
    const directory=event.currentTarget.closest(".directory-outline");
    if(directory){const box=directory.getBoundingClientRect();if(event.clientY<box.top+25)directory.scrollTop-=12;else if(event.clientY>box.bottom-25)directory.scrollTop+=12;}
    setDropTarget(outlineDropAt(drag.id,event.clientX,event.clientY));
  }
  function finishOutlineDrag(event:React.PointerEvent<HTMLElement>){
    const drag=outlineDrag.current;if(!drag||event.pointerId!==drag.pointerId)return;
    const target=drag.active?outlineDropAt(drag.id,event.clientX,event.clientY):null;
    cancelOutlineDrag();
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
    if(target){
      if(target.id===null){try{mutate(old=>moveOutlineToRoot(old,drag.id));void flush();}catch(error){toast.error(error instanceof Error?error.message:"移动失败。");}}
      else moveInOutline(drag.id,target.id,target.position);
    }
  }
  function renderTree(parentId:string|null,depth=0):React.ReactNode {
    const children=nodes.filter(n=>n.parentId===parentId);
    return <ul className={depth?"tree-children":"tree-root"}>{children.map(node=>{
      const isFolder=node.kind==="folder",open=expanded.has(node.id),renaming=inlineEdit?.id===node.id;
      const summary=isFolder?summarize(questionsIn(nodes,node.id)):null;
      const target=dropTarget?.id===node.id?dropTarget.position:null;
      const hasChildren=isFolder&&nodes.some(item=>item.parentId===node.id);
      return <li key={node.id}><ContextMenu onOpenChange={open=>{if(open)invalidatePendingInline();}}><ContextMenuTrigger asChild onPointerDown={event=>{if(event.pointerType!=="mouse")event.stopPropagation();}}><div className={`tree-row outline-row ${selected===node.id?"selected":""} ${target?`drop-${target}`:""} ${renaming?"inline-editing":""} ${draggingId===node.id?"is-dragging":""} ${node.progress===100?"is-complete":""} ${node.title===UNTITLED_NAME?"is-untitled":""}`} data-node-id={node.id} data-kind={node.kind} style={{"--depth":Math.min(depth,8)} as CSSProperties}>
        <span className="outline-drag-handle" aria-hidden="true" title="拖动排序；拖到文件夹中间可移入" onPointerDown={event=>{if(event.button!==0||outlineDrag.current||!finishInline())return;event.preventDefault();invalidatePendingInline();outlineDrag.current={id:node.id,pointerId:event.pointerId,x:event.clientX,y:event.clientY,active:false};event.currentTarget.setPointerCapture(event.pointerId);}} onPointerMove={dragOutlinePointer} onPointerUp={finishOutlineDrag} onPointerCancel={cancelOutlineDrag} onLostPointerCapture={cancelOutlineDrag}><GripVertical size={13}/></span>
        {isFolder?<button className={`tree-disclosure ${!hasChildren?"empty-folder":""}`} aria-label={`${open?"折叠":"展开"}${node.title}`} aria-expanded={open} onClick={()=>toggleOutlineFolder(node.id)}>{open?<ChevronDown size={13}/>:<ChevronRight size={13}/>}</button>:<span className="tree-spacer"/>}
        {isFolder?<button className="outline-folder-mark" aria-label={`查看文件夹${node.title}`} title="查看文件夹概览" onClick={()=>select(node.id)}><Folder size={18}/></button>:<button className={`outline-check ${node.progress===100?"checked":""}`} role="checkbox" aria-checked={node.progress===100} aria-label={`${node.title}：${node.progress===100?"已完成，点击取消完成":"一键完成，设为100%"}`} title={node.progress===100?"已完成 100% · 点击取消完成，恢复为 0%":"一键完成 · 将进度设为 100%"} onClick={()=>{updateQuestion(node.id,{progress:node.progress===100?0:100},"progress");commitProgress(node.id);}}><span className="outline-check-box"><Check size={14} strokeWidth={2.6}/></span></button>}
        {renaming?inlineField():<button id={`study-node-${node.id}`} className="tree-label" onClick={()=>beginInline(node.kind,node.parentId,node)} onKeyDown={event=>{
          if(event.nativeEvent.isComposing||event.keyCode===229)return;
          if(event.key==="F2"){event.preventDefault();beginInline(node.kind,node.parentId,node);}
          else if(event.key==="Enter"){event.preventDefault();if(!event.repeat)addSibling(node);}
          else if(event.key==="ArrowUp"||event.key==="ArrowDown"){event.preventDefault();focusOutlineNeighbor(node.id,event.key==="ArrowUp"?-1:1);}
          else if(event.key==="ArrowRight"&&isFolder){event.preventDefault();toggleOutlineFolder(node.id,true);}
          else if(event.key==="ArrowLeft"&&isFolder){event.preventDefault();toggleOutlineFolder(node.id,false);}
        }} title="点击名称直接编辑 · 回车新建同级" aria-label={node.title} aria-current={selected===node.id?"page":undefined}><span>{node.title}</span></button>}
        {!renaming&&<><span className="outline-row-meta" title={isFolder?`${summary!.count} 项任务 · 平均进度 ${formatMean(summary!.mean)}`:`完成进度 ${node.progress??0}%`}>{isFolder?<><ListTree size={13}/><small>{summary!.count||""}</small></>:node.progress!==0&&<small>{node.progress}%</small>}</span><div className="outline-row-actions"><button className="icon-button" aria-label={isFolder?`在${node.title}中新建任务`:`在${node.title}后新建同级任务`} title={isFolder?"新建子任务":"新建同级任务"} onClick={()=>isFolder?beginInline("question",node.id):beginInline("question",node.parentId,undefined,node.id)}><Plus size={15}/></button>{contextMenu(node,true)}</div></>}
        {renaming&&<span className="outline-enter-hint" title="回车保存并继续">↵</span>}
      </div></ContextMenuTrigger>{rightClickMenu(node)}</ContextMenu>{isFolder&&open&&renderTree(node.id,depth+1)}</li>;
    })}</ul>;
  }

  function changeOutlineExpanded(open:boolean){
    if(open===outlineExpandedRef.current||!open&&(!!modal||!!confirm||showDirectoryHelp))return;
    // Do not unmount a composing or invalid name field when changing its surface.
    if(!finishInline())return;
    invalidatePendingInline();cancelOutlineDrag();
    const surface=outlineExpandedRef.current?"expanded":"sidebar";
    if(outlineViewport.current)outlineScroll.current[surface]=outlineViewport.current.scrollTop;
    if(open)outlineScroll.current.expanded=outlineScroll.current.sidebar;
    // A resize can replace the desktop sidebar with a closed mobile Sheet while the outline is open.
    if(!open&&isMobile)setOpenMobile(true);
    outlineExpandedRef.current=open;setOutlineExpanded(open);void flush();
  }
  function focusExpandedOutline(){
    if(!mounted.current||!outlineExpandedRef.current)return;
    const target=inlineRef.current?inlineInput.current:document.getElementById(selected?`study-node-${selected}`:"outline-add-task")??document.getElementById("outline-add-task")??outlineCloseButton.current;
    target?.focus({preventScroll:true});
  }
  function restoreOutlineDialogFocus(event:Event){
    if(!outlineExpandedRef.current)return;
    event.preventDefault();requestAnimationFrame(focusExpandedOutline);
  }
  function openOutlineHelp(){
    if(!finishInline())return;
    invalidatePendingInline();setShowDirectoryHelp(true);
  }
  function renderOutlineHeaderActions(){
    return <>{canUndoDeletion&&<button type="button" className="icon-button" aria-label="撤销删除" title="撤销删除 · Ctrl / ⌘ + Z" onClick={()=>undoOutlineDeletion()}><Undo2 size={16}/></button>}<button type="button" className="icon-button" aria-label="清单操作快捷键" title="清单操作快捷键" onClick={openOutlineHelp}><Keyboard size={16}/></button></>;
  }
  // A render helper preserves the row component identities on ordinary state updates.
  // Only one surface mounts this editor, so its input ref, IDs, menus and drag handles stay unique.
  function renderOutlineEditor(){
    return <div className="outline-editor paper-theme">
        <div className="outline-toolbar"><button id="outline-add-task" disabled={!store.loaded} onClick={()=>beginInline("question",currentParent)} title="在当前文件夹中新建任务"><Plus size={15}/>任务</button><button disabled={!store.loaded} onClick={()=>beginInline("folder",currentParent)} title="在当前文件夹中新建文件夹"><FolderPlus size={15}/>文件夹</button><span/><button className="outline-indent-button" aria-label="提升一级" title="提升一级 · Shift + Tab" disabled={!selected&&!inlineEdit} onPointerDown={event=>event.preventDefault()} onClick={()=>moveFocusedItem(true)}><IndentDecrease size={16}/></button><button className="outline-indent-button" aria-label="缩进一级" title="移入前一个同级文件夹 · Tab" disabled={!selected&&!inlineEdit} onPointerDown={event=>event.preventDefault()} onClick={()=>moveFocusedItem(false)}><IndentIncrease size={16}/></button></div>
        <ContextMenu onOpenChange={open=>{if(open)invalidatePendingInline();}}><ContextMenuTrigger asChild><nav ref={outlineViewport} aria-label="学习目录" className={`directory directory-outline ${draggingId?"outline-dragging":""} ${dropTarget?.id===null?"drop-root":""}`}>
          {store.loaded?(nodes.length||inlineEdit)?renderTree(null):<div className="tree-empty"><ListTree size={27}/><p>写下第一项学习内容</p><button onClick={()=>beginInline("folder",null)}>新建科目文件夹</button></div>:<div className="tree-loading">{[1,2,3,4].map(i=><Skeleton key={i} className="h-7 mb-3 w-full"/>)}</div>}
          {store.loaded&&<button className="outline-add-root" onClick={()=>beginInline("folder",null)}><Plus size={15}/><span>添加科目文件夹</span></button>}
        </nav></ContextMenuTrigger>{rightClickMenu(null)}</ContextMenu><div className="directory-tip"><span>{inlineEdit?inlineEdit.title===""?<>再按 <kbd>Delete / Backspace</kbd> 删除此项</>:<>点击别处保存 · <kbd>Esc</kbd> 结束编辑</>:<><kbd>Enter</kbd> 新建同级 · <kbd>Delete</kbd> 删除</>}</span><button onClick={openOutlineHelp} aria-label="查看清单操作说明"><CircleHelp size={14}/></button></div>
    </div>;
  }

  const actionRef=useRef({read:()=>({}),create:async(_input:unknown):Promise<unknown>=>({}),update:async(_input:unknown):Promise<unknown>=>({})});
  actionRef.current={
    read:()=>({mode:local?"local_notebook":signedIn?"saved_notebook":"temporary_demo",items:store.current.current.nodes.map(({id,parentId,kind,title,progress,progressMode,targetCount,completedCount,planDate})=>({id,parentId,kind,title,progress,progressMode:kind==="question"?progressMode??"manual":undefined,targetCount,completedCount,planDate})),summary:summarize(questionsIn(store.current.current.nodes,null))}),
    create:async(input:unknown)=>{
      const v=input as {kind?:unknown;title?:unknown;parentId?:unknown};
      if(!v||(v.kind!=="folder"&&v.kind!=="question")||typeof v.title!=="string"||!(v.parentId==null||typeof v.parentId==="string"))throw new Error("项目类型、名称或上级文件夹无效。");
      if(!store.loaded)throw new Error("学习记录尚未载入。");
      const node=createNode(v.kind,v.title,v.parentId as string|null??null);
      const saved=await flush();if(!saved)throw new Error("已在页面创建，但尚未保存，请处理保存提示。");
      return {id:node.id,title:node.title,saved:local||signedIn};
    },
    update:async(input:unknown)=>{
      const v=input as {updates?:unknown};
      if(!v||!Array.isArray(v.updates)||!v.updates.length||v.updates.length>2000)throw new Error("请提供任务进度列表。");
      if(!store.loaded)throw new Error("学习记录尚未载入。");
      const updates=new Map<string,number>();
      for(const item of v.updates){
        if(!item||typeof item.id!=="string"||!Number.isInteger(item.progress)||item.progress<0||item.progress>100||!store.current.current.nodes.some(n=>n.id===item.id&&n.kind==="question"))throw new Error("只有实际任务可以设置 0–100 的整数进度。");
        updates.set(item.id,item.progress);
      }
      const before=new Map(store.current.current.nodes.filter(node=>updates.has(node.id)).map(node=>[node.id,node]));
      store.mutate(old=>({...old,nodes:old.nodes.map(n=>updates.has(n.id)?{...applyQuestionPatch(n,{progress:updates.get(n.id)}),updatedAt:new Date().toISOString()}:n)}));
      for(const after of store.current.current.nodes){const previous=before.get(after.id);if(previous){feedback.stage(previous,after,"progress");feedback.commit(after.id);}}
      const saved=await settleAndSaveResidents();if(!saved)throw new Error("页面进度已更新，但尚未保存，请处理保存提示。");
      return {updated:updates.size,items:store.current.current.nodes.filter(n=>updates.has(n.id)).map(({id,progress,targetCount,completedCount})=>({id,progress,targetCount,completedCount})),saved:local||signedIn,summary:summarize(questionsIn(store.current.current.nodes,null))};
    },
  };
  useEffect(()=>{
    type ModelContext={registerTool:(tool:Record<string,unknown>,options:{signal:AbortSignal})=>unknown};
    const context=(document as Document&{modelContext?:ModelContext}).modelContext;
    if(!context?.registerTool)return;
    const lifecycle=new AbortController();
    const tools=[
      {name:"read_learning_progress",title:"读取学习目录与进度",description:"读取当前学习目录、每个任务的完成进度和整体汇总。不会修改记录。",inputSchema:{type:"object",properties:{},additionalProperties:false},annotations:{readOnlyHint:true,untrustedContentHint:true},execute:()=>actionRef.current.read()},
      {name:"create_study_item",title:"创建任务或文件夹",description:"在学习目录中创建一个任务或文件夹并保存；新任务进度为0。parentId为空表示根目录。",inputSchema:{type:"object",properties:{kind:{type:"string",enum:["folder","question"]},title:{type:"string",minLength:1,maxLength:120},parentId:{type:["string","null"]}},required:["kind","title"],additionalProperties:false},annotations:{readOnlyHint:false,untrustedContentHint:true},execute:(input:unknown)=>actionRef.current.create(input)},
      {name:"set_question_progress",title:"更新任务完成进度",description:"批量设置任务进度并保存。已设计划总数的任务会同步换算为最接近的整数完成数量，实际百分比可能就近调整。章节与总览自动汇总，不能直接设置章节进度。",inputSchema:{type:"object",properties:{updates:{type:"array",minItems:1,items:{type:"object",properties:{id:{type:"string"},progress:{type:"integer",minimum:0,maximum:100}},required:["id","progress"],additionalProperties:false}}},required:["updates"],additionalProperties:false},annotations:{readOnlyHint:false,untrustedContentHint:false},execute:(input:unknown)=>actionRef.current.update(input)},
    ];
    for(const tool of tools){try{void Promise.resolve(context.registerTool(tool,{signal:lifecycle.signal})).catch(()=>{});}catch{/* Unsupported browsers keep the regular interface. */}}
    return()=>lifecycle.abort();
  },[]);

  function closeFocus() {
    focusIdentity.current=null;
    feedback.setFocusScope(null);
    setFocusedId(null);
    void flush();
    requestAnimationFrame(()=>{if(focusTrigger.current?.isConnected)focusTrigger.current.focus({preventScroll:true});});
  }
  function openFocus(id:string) {
    if(!store.loaded||!nodes.some(n=>n.id===id&&n.kind==="question")||!finishInline())return;
    invalidatePendingInline();
    focusTrigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
    const session=++focusSessionRef.current;setFocusSession(session);
    focusIdentity.current={taskId:id,session};
    feedback.setFocusScope({taskId:id,generation:store.getGeneration(),session});
    setFocusedId(id);
    void flush();
  }
  useEffect(()=>{if(focusedId&&(!store.loaded||!focusedTask))closeFocus();},[focusedId,store.loaded,focusedTask]);
  function navigateFocus(id:string,fromId:string,fromSession:number) {
    if(focusIdentity.current?.taskId!==fromId||focusIdentity.current.session!==fromSession)return;
    const currentNodes=store.current.current.nodes,currentTask=currentNodes.find(node=>node.id===focusedId&&node.kind==="question");
    const next=currentNodes.find(node=>node.id===id&&node.kind==="question"&&node.parentId===currentTask?.parentId);
    if(!currentTask||!next||!store.loaded)return;
    void flush();
    const session=++focusSessionRef.current;setFocusSession(session);
    focusIdentity.current={taskId:id,session};
    feedback.setFocusScope({taskId:id,generation:store.getGeneration(),session});setFocusedId(id);
  }
  function stepFocus(direction:1|-1) {
    const task=store.current.current.nodes.find(node=>node.id===focusedId&&node.kind==="question");if(!task)return;
    const patch=stepTaskProgress(task,direction);if(!patch)return;
    feedback.arm();updateQuestion(task.id,patch,"progress");commitProgress(task.id);
  }

  const disabledFolderIds=modal?.mode==="move"&&modal.id?descendants(nodes,modal.id):new Set<string>();
  const deleteNode=confirm?.type==="delete"?nodes.find(n=>n.id===confirm.id):null;
  const deleteCount=deleteNode?questionsIn(nodes,deleteNode.id).length:0;
  const saveText=({loading:"正在载入",saved:local?"已保存到本机":"已自动保存",dirty:"待保存",saving:"正在保存",error:"保存未完成",conflict:"有更新冲突",preview:"示例预览"})[store.status];

  function renderTaskNotes(node:StudyNode) {return <TaskNotes key={`${node.id}:${store.getGeneration()}`} node={node} imageMode={imageMode} uploading={{prompt:uploadingKeys.has(attachmentKey(node.id,"prompt")),notes:uploadingKeys.has(attachmentKey(node.id,"notes"))}} saveLabel={saveText} saveError={store.error} onChange={(patch,intent)=>updateQuestion(node.id,patch,intent)} onCommit={()=>commitQuestionDraft(node.id)} onProgressCommit={()=>commitProgress(node.id)} onAddAttachments={(section,files)=>addTaskAttachments(node.id,section,files)} onRemoveAttachment={(section,id)=>removeTaskAttachment(node.id,section,id)}/>;}

  return <>
    <Sidebar className="study-sidebar rain-study-sidebar">
      <SidebarHeader className="brand-header rain-sidebar-brand"><div className="brand-mark"><svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="9" fill="none" stroke="currentColor" strokeOpacity=".3" strokeWidth="3"/><path d="M16 7a9 9 0 1 1-9 9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/><circle cx="7" cy="16" r="2" fill="currentColor"/></svg></div><div><strong>知度<span>STUDY</span></strong><p>记录进度 · 看见成长</p></div></SidebarHeader>
      <ResizablePanelGroup key={layoutReady?"restored-layout":"initial-layout"} orientation="vertical" className="sidebar-split" defaultLayout={{directory:layout.directoryPercent,tools:100-layout.directoryPercent}} onLayoutChanged={(sizes,meta)=>{if(layoutReady&&meta.isUserInteraction&&typeof sizes.directory==="number")updateLayout({directoryPercent:sizes.directory});}}><ResizablePanel id="directory" defaultSize="68%" minSize="160px">
      <SidebarContent className="sidebar-scroll" onKeyDown={outlineKeyDown}>
        <button className={`overview-nav forest-nav ${!selected?"active":""}`} onClick={()=>select(null)}><Trees size={18}/><span>我的学习森林</span><span className="nav-count">{allStats.count}</span></button>
        <div className="directory-heading"><span>学习清单</span><div>{renderOutlineHeaderActions()}<button ref={outlineExpandButton} type="button" className="icon-button outline-expand-button" aria-label="放大学习清单" title="放大学习清单" aria-haspopup="dialog" aria-expanded={outlineExpanded} onPointerDown={event=>event.preventDefault()} onClick={()=>changeOutlineExpanded(true)}><Maximize2 size={16}/></button></div></div>
        {!outlineExpanded&&renderOutlineEditor()}

      </SidebarContent></ResizablePanel><ResizableHandle withHandle className="directory-resize-handle" aria-label="调整文件管理区高度" title="上下拖动，调整文件管理区高度"/><ResizablePanel id="tools" defaultSize="32%" minSize="140px">
      <SidebarFooter className="sidebar-bottom"><div className="sidebar-rule"><span className="tiny-ring"/><p>任务独立记录<br/><strong>章节自动汇总</strong></p></div><button className="guide-link" onClick={()=>setShowGuide(true)}><CircleHelp size={16}/>进度怎么记录？</button><div className="backup-actions"><button onClick={()=>void exportBackup()} disabled={!store.loaded||exporting||uploadingKeys.size>0}><Download size={15}/>{exporting?"正在导出…":"导出备份"}</button><button onClick={()=>importInput.current?.click()} disabled={!local&&!store.loaded}><Upload size={15}/>导入备份</button></div>{!local&&<a className="offline-download" href={`/zhidu-offline.html?v=${release.version}`} download="知度_学习森林_离线版.html"><HardDrive size={15}/>下载免登录 HTML 版<Download size={14}/></a>}<div className="profile-line"><div className="avatar">{local?<HardDrive size={16}/>:"我"}</div><div><strong>{local?"本机学习空间":signedIn?"当前账号的学习空间":"网页示例"}</strong><small>{local?"无需账号 · 当前浏览器保存":"每个账号独立保存学习记录"}</small><span className="app-version" aria-label={`功能版本 ${release.version}`}>功能版本 {release.version}</span></div>{signedIn&&!local&&<a className="icon-button" href="/signout-with-chatgpt?return_to=%2F" target="_top" title="退出并切换账号" aria-label="退出并切换账号"><LogOut size={15}/></a>}</div></SidebarFooter></ResizablePanel></ResizablePanelGroup>
    </Sidebar>
    <SidebarWidthHandle width={layout.sidebarWidth} onChange={(sidebarWidth,persist)=>updateLayout({sidebarWidth},persist)}/>
    <SidebarInset className="workspace rain-study-workspace">
      <header className="topbar"><div className="workspace-navigation"><SidebarTrigger aria-label="展开或收起目录"/><nav className="folder-path" aria-label="学习位置"><button onClick={()=>select(null)}>{current?"全部":"我的学习"}</button>{current?path.slice(0,-1).map(n=><span key={n.id}><ChevronRight size={12}/><button onClick={()=>select(n.id)}>{n.title}</button></span>):<span><ChevronRight size={12}/>学习总览</span>}</nav></div><div className="topbar-actions"><ProgressFeedbackSettings feedback={feedback} background={backgroundAudio}/><span className={`save-status status-${store.status}`} aria-live="polite">{store.status==="saving"||store.status==="loading"?<LoaderCircle size={15} className="spin"/>:store.status==="error"||store.status==="conflict"?<CloudOff size={15}/>:<CloudCheck size={15}/>}<span>{saveText}</span></span>{(signedIn||local)&&<button className="icon-button" aria-label="重新载入最新记录" title="重新载入" disabled={store.status==="saving"||store.status==="loading"} onClick={()=>{if(!finishInline())return;invalidatePendingInline();if(store.isDirty())setConfirm({type:"reload"});else void store.load();}}><RotateCcw size={15}/></button>}</div></header>
      <div className={`main-content ${!question&&view==="forest"?"forest-focused":""}`}>
        {local&&<div className="local-notice"><HardDrive size={16}/><span><strong>免登录版</strong> · 进度保存在当前浏览器。换设备或清理数据前，请先导出备份。</span><button onClick={()=>void exportBackup()} disabled={!store.loaded||exporting||uploadingKeys.size>0}>{exporting?"正在导出…":"导出备份"}</button></div>}
        {!signedIn&&!local&&<div className="preview-notice">网页示例 · 改动不会保存。可登录任意 ChatGPT 账号，或下载免登录 HTML 版。<a href="/signin-with-chatgpt?return_to=%2F" target="_top">登录并保存</a></div>}
        {store.error&&<div className="error-notice" role="alert"><CloudOff size={19}/><p>{store.error} {store.status==="conflict"&&"本页修改仍保留，请选择要使用的版本。"}</p>{store.status==="conflict"?<><Button variant="outline" size="sm" onClick={()=>setConfirm({type:"reload"})}>载入最新</Button><Button size="sm" onClick={()=>setConfirm({type:"overwrite"})}>保留本页修改</Button></>:<Button variant="outline" size="sm" onClick={()=>store.loaded?void store.retry():void store.load()}>重试</Button>}</div>}
        {!store.loaded?<div className="loading-workspace"><h1>学习总览</h1><p>正在读取你的目录和进度…</p><div className="summary-grid">{[1,2,3].map(i=><Skeleton key={i} className="h-48 rounded-2xl"/>)}</div></div>:<>
          <section className="page-heading"><div><div className="title-line"><h1>{current?.title??"学习总览"}</h1>{current&&contextMenu(current)}{notebook.example&&!question&&<span className="sample-inline">示例<button onClick={()=>setConfirm({type:"clear"})}>从空白开始</button></span>}</div>{question&&<p>拖动圆盘，或填写完成数量，进度会同步更新。</p>}</div><div className="heading-buttons">{question&&<Button id="focus-task-button" variant="outline" onClick={()=>openFocus(question.id)}><Focus size={17}/>专注任务</Button>}{!question&&<Button variant="outline" onClick={()=>openCreate("folder")}><FolderPlus size={16}/>新建文件夹</Button>}<Button onClick={()=>openCreate("question")}><Plus size={17}/>新建任务</Button></div></section>
          {question?<>
            {!focusedId&&<div className="question-workspace"><section className="understanding-panel"><div className="panel-eyebrow"><span className="label-icon"><Sprout size={21}/></span>完成进度</div><TaskProgressControls key={question.id} node={question} treeStyle={subjectStyles(nodes).get(ancestors(nodes,question.parentId)[0]?.id)?.id??"broadleaf"} onChange={(patch,intent="progress")=>updateQuestion(question.id,patch,intent)} onCommit={celebrate=>commitProgress(question.id,celebrate)}/></section>
              {renderTaskNotes(question)}</div>}
            {question.parentId&&<button className="back-to-folder" onClick={()=>select(question.parentId)}><FolderOpen size={16}/>查看所在章节的整体进度</button>}
          </>:<>
            <div className="subject-filter" aria-label="按科目查看"><span>查看范围</span><button className={!folder?"active":""} aria-pressed={!folder} onClick={()=>select(null)}>全部科目<span>{allStats.count}</span></button>{subjects.map(subject=><button key={subject.id} className={path[0]?.id===subject.id?"active":""} aria-pressed={path[0]?.id===subject.id} onClick={()=>select(subject.id)}><TreeArt species={styles.get(subject.id)!.id}/>{subject.title}<span>{questionsIn(nodes,subject.id).length}</span></button>)}{folder&&folder.parentId&&<span className="subfolder-scope"><ChevronRight size={13}/>{folder.title}</span>}{rootSubject&&<label className="subject-style-picker"><span>科目树种</span><Select value={styles.get(rootSubject.id)?.id??"broadleaf"} onValueChange={value=>chooseTreeStyle(rootSubject.id,value as TreeStyleId)}><SelectTrigger aria-label="选择科目树种"><SelectValue/></SelectTrigger><SelectContent>{TREE_STYLES.map(style=><SelectItem key={style.id} value={style.id}><span className="tree-style-option"><TreeArt species={style.id}/>{style.name}</span></SelectItem>)}</SelectContent></Select></label>}</div>
            <Tabs value={view} onValueChange={setView} className="workspace-tabs"><div className="section-toolbar"><TabsList variant="line"><TabsTrigger value="forest"><Trees size={16}/>学习森林</TabsTrigger><TabsTrigger value="questions"><FileText size={16}/>{folder?"章节任务":"全部任务"}<span>{stats.count}</span></TabsTrigger><TabsTrigger value="folders"><FolderOpen size={16}/>{folder?"子文件夹":"学科概览"}<span>{childFolders.length}</span></TabsTrigger></TabsList><span className="inline-help">{view==="forest"?"点击树木查看任务":"拖动圆点调整进度"}</span></div>
              <TabsContent value="forest"><LearningForest key={folder?.id??"all"} questions={scopedQuestions} nodes={nodes} title={folder?.title??"全部科目"} onUpdate={(id,patch,intent="progress")=>updateQuestion(id,patch,intent)} onCommit={commitProgress} onOpen={select} onFocus={openFocus} onCreate={()=>openCreate("question")} detailsVisible={layout.forestDetails} onDetailsVisibleChange={forestDetails=>updateLayout({forestDetails})} residents={store.residents} residentEvent={residentEvent} residentMotion={feedback.preferences.residentMotion&&!focusedTask&&view==="forest"}/></TabsContent>
              <TabsContent value="questions"><div className="question-grid">{scopedQuestions.map(node=><article className="question-card" key={node.id} style={{"--item-color":progressColor(node.progress||0)} as CSSProperties}><div className="question-card-top"><span className="question-path" title={ancestors(nodes,node.parentId).map(n=>n.title).join(" / ")}><Folder size={12}/>{ancestors(nodes,node.parentId).slice(-1).map(n=>n.title).join(" / ")||"未归入章节"}</span>{contextMenu(node)}</div><div className="question-card-main"><div><button className="question-name" onClick={()=>select(node.id)}>{node.title}</button><span className="question-state">{node.progressMode==="count"?`${node.completedCount??0} / ${node.targetCount??0} 项 · 自动换算`:progressLabel(node.progress||0)}</span></div><ProgressRing value={node.progress||0} label={`${node.title}完成进度`} onChange={progress=>updateQuestion(node.id,{progress},"progress")} onCommit={celebrate=>commitProgress(node.id,celebrate)}/></div><button className="open-note" onClick={()=>select(node.id)}><PenLine size={13}/>{node.notes?"查看笔记":"添加推进记录"}<CornerDownRight size={13}/></button></article>)}</div>{!scopedQuestions.length&&<Empty className="content-empty"><EmptyHeader><EmptyMedia variant="icon"><FileText/></EmptyMedia><EmptyTitle>这里还没有任务</EmptyTitle><EmptyDescription>创建一个任务，就能拖动圆环记录完成进度。<br/>文件夹只负责整理，进度会自动汇总。</EmptyDescription></EmptyHeader><Button onClick={()=>openCreate("question")}><Plus size={16}/>新建第一个任务</Button></Empty>}</TabsContent>
              <TabsContent value="folders"><div className="folder-grid">{childFolders.map(node=>{const summary=summarize(questionsIn(nodes,node.id));return <article className="folder-card" key={node.id}><div className="folder-card-header"><div className="folder-card-icon"><FolderOpen size={22}/></div>{contextMenu(node)}</div><button className="folder-card-name" onClick={()=>select(node.id)}>{node.title}</button><div className="folder-progress-label"><span>{summary.count} 项任务 · {summary.done} 项已完成</span><strong>{formatMean(summary.mean)}</strong></div><Progress value={summary.mean??0} aria-label={`${node.title}平均进度 ${formatMean(summary.mean)}`}/><button className="folder-open" onClick={()=>select(node.id)}>查看章节<ChevronRight size={14}/></button></article>;})}</div>{!childFolders.length&&<Empty className="content-empty"><EmptyHeader><EmptyMedia variant="icon"><FolderPlus/></EmptyMedia><EmptyTitle>还没有{folder?"子文件夹":"学科文件夹"}</EmptyTitle><EmptyDescription>用文件夹整理学科、章和节，支持继续嵌套。</EmptyDescription></EmptyHeader><Button variant="outline" onClick={()=>openCreate("folder")}><FolderPlus size={16}/>新建文件夹</Button></Empty>}</TabsContent>
            </Tabs>
            <div className="summary-strip"><section><span>平均完成度</span><strong>{formatMean(stats.mean)}</strong><Progress value={stats.mean??0} aria-label={`平均完成度 ${formatMean(stats.mean)}`}/></section><section><span>已完成</span><strong>{stats.done}<small> / {stats.count} 项</small></strong><p>100% · 达成目标</p></section><section><span>进行中</span><strong>{stats.learning}<small> 项</small></strong><p>完成进度 1–99%</p></section><section><span>未开始</span><strong>{stats.untouched}<small> 项</small></strong><p>还未开始的任务</p></section></div>
            <footer className="workspace-footer"><span>按全部下级任务计算平均进度，空文件夹不参与。</span><button onClick={()=>setShowGuide(true)}>查看进度刻度<CircleHelp size={13}/></button></footer>
          </>}
        </>}
      </div>
    </SidebarInset>

    {focusedTask&&<FocusTask key={store.getGeneration()} node={focusedTask} nodes={nodes} audio={backgroundAudio} countdown={focusCountdown} saveLabel={saveText} saveError={store.error} motion={true} notes={renderTaskNotes(focusedTask)} onChange={(patch,intent="progress")=>updateQuestion(focusedTask.id,patch,intent)} onCommit={celebrate=>commitProgress(focusedTask.id,celebrate)} onClose={closeFocus} onNavigate={navigateFocus} onStep={stepFocus} session={focusSession} generation={store.getGeneration()} petEvent={feedback.petEvent} petCancelRevision={feedback.petCancelRevision}/>}
    <ProgressFeedbackLayer reward={feedback.reward}/>
    <Dialog open={outlineExpanded} onOpenChange={changeOutlineExpanded}><DialogContent className="outline-expanded-dialog paper-theme" showCloseButton={false}
      onOpenAutoFocus={event=>{
        event.preventDefault();requestAnimationFrame(()=>{focusExpandedOutline();if(outlineExpandedRef.current&&outlineViewport.current)outlineViewport.current.scrollTop=outlineScroll.current.expanded;});
      }}
      onCloseAutoFocus={event=>{
        event.preventDefault();requestAnimationFrame(()=>{if(mounted.current&&!outlineExpandedRef.current)outlineExpandButton.current?.focus({preventScroll:true});});
      }}
      onEscapeKeyDown={event=>{
        if(event.repeat){event.preventDefault();return;}
        if(event.isComposing||event.keyCode===229||inlineComposition.current?.active||modal||confirm||showDirectoryHelp){event.preventDefault();return;}
        const edit=inlineRef.current;
        if(edit){event.preventDefault();invalidatePendingInline();finishInline(true,edit.key,true);}
        else if(outlineDrag.current){event.preventDefault();cancelOutlineDrag();}
      }}
      onPointerDownOutside={event=>{if(inlineComposition.current?.active||outlineDrag.current)event.preventDefault();}}
      onKeyDown={outlineKeyDown}>
      <header className="outline-expanded-heading"><div><DialogTitle className="outline-expanded-title">学习清单</DialogTitle><span className={`outline-expanded-save status-${store.status}`} role="status">{saveText}</span></div><div className="outline-expanded-actions">{renderOutlineHeaderActions()}<button ref={outlineCloseButton} type="button" className="icon-button" aria-label="收起学习清单" title="收起学习清单" onPointerDown={event=>event.preventDefault()} onClick={()=>changeOutlineExpanded(false)}><X size={20}/></button></div></header>
      <DialogDescription className="sr-only">直接编辑、排序和整理学习内容，关闭后返回侧栏。</DialogDescription>
      {/* Remove the editor immediately on close, even while the dialog shell animates out. */}
      {outlineExpanded&&renderOutlineEditor()}
    </DialogContent></Dialog>
    <input ref={importInput} type="file" accept=".zip,.json,application/zip,application/json" hidden aria-label="选择知度备份文件" onChange={event=>void readImport(event.target.files?.[0])}/>
    <AlertDialog open={!!pendingImport} onOpenChange={open=>{if(!open&&!importing)setPendingImport(null);}}><AlertDialogContent className="paper-theme"><AlertDialogHeader><AlertDialogTitle>导入并替换当前记录？</AlertDialogTitle><AlertDialogDescription>备份「{pendingImport?.name}」包含 {pendingImport?.notebook.nodes.filter(n=>n.kind==="question").length??0} 项任务{pendingImport?.attachments.length?`、${pendingImport.attachments.length} 个附件`:""}。导入会替换{local?"当前浏览器":signedIn?"当前账号":"当前预览"}中的任务目录、进度、笔记和附件。只恢复此版本支持的内容，建议先导出当前备份，并保留原始文件。</AlertDialogDescription></AlertDialogHeader>{backupProgress&&<p role="status">{backupProgress}</p>}<AlertDialogFooter><Button variant="outline" onClick={()=>void exportBackup()} disabled={!store.loaded||importing||exporting||uploadingKeys.size>0}>{exporting?"正在导出…":"先导出当前备份"}</Button>{importing?<Button variant="outline" onClick={()=>importController.current?.abort()}>取消恢复</Button>:<AlertDialogCancel>取消</AlertDialogCancel>}<Button onClick={()=>void applyImport()} disabled={importing}>{importing?"正在导入…":"导入并替换"}</Button></AlertDialogFooter></AlertDialogContent></AlertDialog>
    <Dialog open={!!modal} onOpenChange={open=>{if(!open)setModal(null);}}><DialogContent className="edit-dialog paper-theme" onCloseAutoFocus={restoreOutlineDialogFocus}><form onSubmit={submitModal}><DialogHeader><DialogTitle>{modal?.mode==="create"?`新建${modal.kind==="folder"?"文件夹":"任务"}`:modal?.mode==="rename"?"重命名":"移动到文件夹"}</DialogTitle><DialogDescription>{modal?.mode==="move"?"选择新的位置，任务进度和笔记会一起保留。":modal?.kind==="folder"?"用文件夹整理学科、章、节，进度由下面的任务汇总。":"可以记录一道题或一份计划，新任务从 0% 开始。"}</DialogDescription></DialogHeader><div className="dialog-fields">{modal?.mode!=="move"&&<label>名称<Input autoFocus maxLength={120} placeholder={modal?.mode==="create"?"可留空，默认为无标题":modal?.kind==="folder"?"例如：第 4 节 · 线性方程组":"例如：题 T10 · 方程组的通解"} value={name} onChange={e=>setName(e.target.value)} required={modal?.mode==="rename"}/></label>}{modal?.mode!=="rename"&&<label>所在文件夹<Select value={targetFolder} onValueChange={setTargetFolder}><SelectTrigger className="folder-select" aria-label="所在文件夹"><SelectValue/></SelectTrigger><SelectContent position="popper"><SelectItem value="root">根目录</SelectItem>{nodes.filter(n=>n.kind==="folder"&&!disabledFolderIds.has(n.id)).map(n=><SelectItem key={n.id} value={n.id}>{ancestors(nodes,n.id).map(n=>n.title).join(" / ")}</SelectItem>)}</SelectContent></Select></label>}{modalError&&<p className="form-error" role="alert">{modalError}</p>}</div><DialogFooter><Button type="button" variant="outline" onClick={()=>setModal(null)}>取消</Button><Button type="submit">{modal?.mode==="create"?"创建":modal?.mode==="move"?"移动":"保存名称"}</Button></DialogFooter></form></DialogContent></Dialog>
    <AlertDialog open={!!confirm} onOpenChange={open=>{if(!open)setConfirm(null);}}><AlertDialogContent className="paper-theme" onCloseAutoFocus={restoreOutlineDialogFocus}><AlertDialogHeader><AlertDialogTitle>{confirm?.type==="delete"?`删除「${deleteNode?.title}」？`:confirm?.type==="clear"?"清空当前内容，从空白开始？":confirm?.type==="reload"?"放弃本页未保存的修改？":"使用本页修改覆盖另一页的更新？"}</AlertDialogTitle><AlertDialogDescription>{confirm?.type==="delete"?(deleteNode?.kind==="folder"?`这个文件夹及全部子文件夹、${deleteCount} 项任务和对应笔记会一起移出目录。可在本页撤销恢复。`:"这个任务将移出目录，进度与笔记可在本页撤销时一并恢复。"):confirm?.type==="clear"?`当前全部 ${nodes.length} 个项目（包含 ${allStats.count} 项任务）及笔记会被清空，包括你对示例做过的修改。此操作无法撤销。`:confirm?.type==="reload"?"重新载入会使用已保存的最新记录，本页尚未保存的内容将丢失。":"另一个页面已保存的版本会被本页完整内容替换。请确认本页是你要保留的版本。"}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction onClick={confirmAction} variant={confirm?.type==="delete"||confirm?.type==="clear"?"destructive":"default"}>{confirm?.type==="delete"?"确认删除":confirm?.type==="clear"?"清空并开始":confirm?.type==="reload"?"载入最新":"确认使用本页内容"}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    <Dialog open={showDirectoryHelp} onOpenChange={setShowDirectoryHelp}><DialogContent className="outline-help-dialog paper-theme" onCloseAutoFocus={restoreOutlineDialogFocus}><DialogHeader><DialogTitle>像写清单一样整理学习内容</DialogTitle><DialogDescription>文件夹用来分层整理，任务记录进度与笔记；未命名的新项目会保留为“无标题”。</DialogDescription></DialogHeader><div className="outline-shortcuts"><p><kbd>点击名称</kbd><span>直接修改文件夹或任务名称，点击别处保存。</span></p><p><kbd>Enter</kbd><span>保存名称，在下一行新建同类型、同级项目；空行回车保留“无标题”并结束编辑。</span></p><p><kbd>Ctrl / ⌘ + Enter</kbd><span>只保存名称，结束编辑。</span></p><p><kbd>Tab</kbd><span>移入前一个同级文件夹，继续编辑。</span></p><p><kbd>Shift + Tab</kbd><span>提升一级，排在原父文件夹后面。</span></p><p><kbd>Delete / Backspace</kbd><span>编辑时先删除文字；名称已经为空时，再按一次删除此项。结束编辑后也可直接删除；文件夹会连同子项目一起删除。</span></p><p><kbd>Ctrl / ⌘ + Z</kbd><span>在清单中撤销删除；也可点击提示中的“撤销”或清单标题旁的撤销按钮。当前页面保留最近 20 次删除，刷新或导入后重置。</span></p><p><kbd>Esc</kbd><span>取消本次名称编辑；刚创建的项目仍保留为“无标题”。</span></p></div><p className="outline-help-note">拖动行左侧的六点手柄可以排序；拖到文件夹中间可移入。勾选任务方框可设为完成，文件夹进度仍由下级任务自动汇总。</p><Button onClick={()=>setShowDirectoryHelp(false)}>开始整理</Button></DialogContent></Dialog>
    <Dialog open={showGuide} onOpenChange={setShowGuide}><DialogContent className="guide-dialog paper-theme"><DialogHeader><DialogTitle>完成进度怎么记录</DialogTitle><DialogDescription>每个任务是一棵树，可以是一道题，也可以是一份计划。直接拖动圆点，也可以填写计划总数与已完成数量；设定总数后，两者会同步。0% 表示未开始，100% 表示已完成。</DialogDescription></DialogHeader><div className="guide-levels">{levels.map((level,i)=><div key={level.value}><span style={{color:progressColor(level.value)}}>{["○","◔","◑","◕","●"][i]}</span><strong>{level.value}%</strong><div><b>{level.label}</b><p>{["还没有开始推进。","已经完成大约四分之一。","已经完成大约一半。","已经完成大约四分之三。","当前目标已全部完成。"][i]}</p></div></div>)}</div><div className="guide-formula"><b>按数量计算</b><p>已完成数量 ÷ 计划总数 × 100%，显示近似整数。有进展但未完成时显示 1–99%，达到计划总数才显示 100%。计划总数留空时，可自由拖动百分比；首次填写总数时，会按当前进度估算完成数量，之后可直接修改。</p><b>章节与总览怎么算？</b><p>平均完成进度 = 所有实际任务的进度之和 ÷ 任务数量。</p><p>例如：三个任务分别是 0%、50%、100%，整体就是 50%；其中已完成的是 1 项。</p></div><p className="keyboard-help">最上层文件夹作为科目；子文件夹用来整理章和节。森林可按科目或章节查看。导入和导出备份可在 HTML 版、网页版以及不同账号之间迁移记录。</p><p className="keyboard-help">圆环支持鼠标和触屏。选中圆环后，方向键调整 1%，Shift + 方向键调整 10%，Home / End 设为 0% / 100%。</p><Button onClick={()=>setShowGuide(false)}>知道了</Button></DialogContent></Dialog>
  </>;
}
