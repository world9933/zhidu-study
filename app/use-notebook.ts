"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { makeExample, newId, type Notebook } from "@/lib/notebook";
import { decodeBackupWithResidents, encodeBackup, validateNotebook } from "@/lib/notebook-codec";
import { emptyForestResidents, initializeForestResidents, mergeForestResidents, sameForestResidents, settleForestResidents, validateForestResidents, type ForestResidentsState, type ForestResidentsWriteMode, type ResidentsSettlementReason } from "@/lib/forest-residents";
import { LOCAL_NOTEBOOK_KEY, LOCAL_WORKSPACE_KEY, readLocalNotebook, writeLocalNotebook, localWorkspaceIdentity, withLocalWorkspaceWrite } from "@/lib/local-workspace";

export type StorageMode="cloud"|"local";
type SaveStatus="loading"|"saved"|"dirty"|"saving"|"error"|"conflict"|"preview";
type Job={notebook:Notebook;forestResidents:ForestResidentsState;forestResidentsMode:ForestResidentsWriteMode;revision:number;mutationId:string;change:number};
type ServerResult={notebook:Notebook;forestResidents?:ForestResidentsState|null;revision:number;error?:string;conflict?:boolean};
const LOCAL_KEY=LOCAL_NOTEBOOK_KEY;

export function useNotebook(signedIn:boolean,mode:StorageMode="cloud"){
  const local=mode==="local",persistent=local||signedIn;
  const [notebook,setNotebook]=useState<Notebook>(()=>persistent?{nodes:[],example:false}:makeExample());
  const current=useRef(notebook);
  const [residents,setResidents]=useState<ForestResidentsState>(()=>persistent?emptyForestResidents():initializeForestResidents(notebook));
  const currentResidents=useRef(residents);
  const [status,setStatus]=useState<SaveStatus>(persistent?"loading":"preview");
  const [error,setError]=useState("");
  const [loaded,setLoaded]=useState(!persistent);
  const ready=useRef(!persistent);
  const revision=useRef(0),change=useRef(0),savedChange=useRef(0);
  const retryJob=useRef<Job|null>(null),flight=useRef<Promise<boolean>|null>(null);
  const timer=useRef<ReturnType<typeof setTimeout>|null>(null),blocked=useRef(false);
  const loadGeneration=useRef(0);
  const lastStoredRaw=useRef<string|null>(null);
  const workspaceIdentity=useRef("legacy");
  // A replacement survives failures and conflict resolution; ordinary saves merge.
  const residentReplacement=useRef<number|null>(null);
  const flushRef=useRef<()=>Promise<boolean>>(async()=>false);
  const invalidateLoad=useCallback(()=>{loadGeneration.current++;},[]);

  const markDirty=useCallback(()=>{
    change.current++;
    if(persistent&&!blocked.current){setStatus("dirty");if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(()=>void flushRef.current(),450);}
  },[persistent]);

  const load=useCallback(async()=>{
    if(!persistent)return;
    const generation=++loadGeneration.current;
    if(timer.current)clearTimeout(timer.current);
    blocked.current=true;ready.current=false;setLoaded(false);setStatus("loading");setError("");
    if(flight.current)await flight.current;
    try{
      let next:Notebook,nextRevision=0,incoming:ForestResidentsState|null|undefined;
      if(local){
        const text=readLocalNotebook(),result=text?decodeBackupWithResidents(text):null;
        workspaceIdentity.current=localWorkspaceIdentity();
        next=result?.notebook??makeExample();incoming=result?.forestResidents;lastStoredRaw.current=text;
      }else{
        const response=await fetch("/api/notebook",{cache:"no-store",signal:AbortSignal.timeout(20000)});
        const result=await response.json() as ServerResult;
        if(!response.ok)throw new Error(result.error||"读取失败，请重试。");
        next=validateNotebook(result.notebook);nextRevision=result.revision;incoming=result.forestResidents;
      }
      if(generation!==loadGeneration.current)return;
      // Existing ledgers are not reconciled on load: an autosaved drag is not a
      // final progress commit. Only legacy records without a ledger are seeded.
      const missing=incoming===undefined||incoming===null;
      const nextResidents=missing?initializeForestResidents(next):validateForestResidents(incoming);
      current.current=next;setNotebook(next);currentResidents.current=nextResidents;setResidents(nextResidents);
      revision.current=nextRevision;change.current=0;savedChange.current=0;residentReplacement.current=null;
      retryJob.current=null;blocked.current=false;ready.current=true;setLoaded(true);setStatus("saved");
      // Persist even an empty initial ledger so a later refresh cannot seed an
      // unfinished interaction. This uses the same revision and atomic save.
      if(missing)markDirty();
    }catch(e){
      if(generation!==loadGeneration.current)return;
      setError(local?"暂时无法读取本机记录。原有数据未被覆盖，你可以重试，或导入自己的备份。":e instanceof Error?e.message:"读取失败，请重试。");setStatus("error");
    }
  },[persistent,local,markDirty]);
  useEffect(()=>{
    let active=true;
    // Hydrate from external storage after the render has committed.
    queueMicrotask(()=>{if(active)void load();});
    return()=>{active=false;invalidateLoad();};
  },[load,invalidateLoad]);

  const saveLocal=useCallback(()=>withLocalWorkspaceWrite(()=>{
    if(!ready.current)return false;
    try{
      if(localWorkspaceIdentity()!==workspaceIdentity.current||readLocalNotebook()!==lastStoredRaw.current){blocked.current=true;setStatus("conflict");setError("另一窗口更新了本机记录或恢复了学习空间。本页修改仍在，请重新载入后继续。");return false;}
      const raw=encodeBackup(current.current,currentResidents.current);writeLocalNotebook(raw,workspaceIdentity.current);lastStoredRaw.current=raw;
      savedChange.current=change.current;residentReplacement.current=null;blocked.current=false;setError("");setStatus("saved");return true;
    }catch{
      blocked.current=true;setStatus("error");setError("当前浏览器无法保存本机记录。本页修改仍在，请导出备份；关闭页面前不要忽略这条提示。");return false;
    }
  }),[]);

  const flush=useCallback(async():Promise<boolean>=>{
    if(!persistent)return true;
    if(timer.current)clearTimeout(timer.current);
    if(blocked.current)return false;
    if(savedChange.current>=change.current)return true;
    if(local)return saveLocal();
    if(flight.current)return flight.current;
    const work=async()=>{
      while(savedChange.current<change.current){
        const job=retryJob.current||{notebook:current.current,forestResidents:currentResidents.current,forestResidentsMode:residentReplacement.current===null?"merge" as const:"replace" as const,revision:revision.current,mutationId:newId(),change:change.current};
        retryJob.current=job;setStatus("saving");
        try{
          const response=await fetch("/api/notebook",{method:"PUT",headers:{"Content-Type":"application/json"},signal:AbortSignal.timeout(20000),body:JSON.stringify({notebook:job.notebook,forestResidents:job.forestResidents,forestResidentsMode:job.forestResidentsMode,revision:job.revision,mutationId:job.mutationId})});
          const result=await response.json() as ServerResult;
          if(!response.ok){
            if(response.status>=400&&response.status<500&&response.status!==409&&response.status!==429)retryJob.current=null;
            blocked.current=true;setStatus(result.conflict?"conflict":"error");setError(result.error||"保存失败，本页修改仍然保留。");return false;
          }
          revision.current=result.revision;savedChange.current=job.change;retryJob.current=null;
          if(job.forestResidentsMode==="replace"&&residentReplacement.current!==null&&residentReplacement.current<=job.change)residentReplacement.current=null;
          if(result.forestResidents&&residentReplacement.current===null){
            const merged=mergeForestResidents(currentResidents.current,validateForestResidents(result.forestResidents));
            if(!sameForestResidents(currentResidents.current,merged)){currentResidents.current=merged;setResidents(merged);}
          }
        }catch{blocked.current=true;setStatus("error");setError("连接暂时中断，本页修改仍然保留。请恢复网络后重试。");return false;}
      }
      setError("");setStatus("saved");return true;
    };
    flight.current=work();const result=await flight.current;flight.current=null;return result;
  },[persistent,local,saveLocal]);
  useEffect(()=>{flushRef.current=flush;},[flush]);

  const mutate=useCallback((updater:(old:Notebook)=>Notebook)=>{
    if(!ready.current)throw new Error("请等待记录载入后再修改。");
    const next=updater(current.current);if(next===current.current)return;
    current.current=next;setNotebook(next);markDirty();
  },[markDirty]);

  const settleResidents=useCallback((reason:ResidentsSettlementReason="progress")=>{
    if(!ready.current)throw new Error("请等待记录载入后再修改。");
    const result=settleForestResidents(currentResidents.current,current.current,reason);
    if(!sameForestResidents(currentResidents.current,result.state)||reason==="clear"){
      currentResidents.current=result.state;setResidents(result.state);markDirty();
      if(reason==="clear")residentReplacement.current=change.current;
    }
    return result.delta;
  },[markDirty]);

  const retry=useCallback(async(keepLocal=false)=>{
    if(keepLocal){
      try{
        let incoming:ForestResidentsState|null|undefined;
        if(local){if(localWorkspaceIdentity()!==workspaceIdentity.current)throw new Error("学习空间已经切换，请重新载入。");const raw=readLocalNotebook();lastStoredRaw.current=raw;incoming=raw?decodeBackupWithResidents(raw).forestResidents:undefined;}
        else{
          const response=await fetch("/api/notebook",{cache:"no-store",signal:AbortSignal.timeout(20000)});
          const result=await response.json() as ServerResult;if(!response.ok)throw new Error(result.error);
          revision.current=result.revision;incoming=result.forestResidents;
        }
        if(incoming&&residentReplacement.current===null){
          const merged=mergeForestResidents(currentResidents.current,validateForestResidents(incoming));
          if(!sameForestResidents(currentResidents.current,merged)){currentResidents.current=merged;setResidents(merged);markDirty();}
        }
        // Keep the current combined draft; replace intent must not become merge.
        retryJob.current=null;
      }catch{setError(local?"当前浏览器仍无法保存，请先导出备份。":"无法读取最新记录，请稍后重试。");return false;}
    }
    blocked.current=false;return flush();
  },[flush,local,markDirty]);

  const replace=useCallback(async(value:Notebook,expectedGeneration?:number,forestResidents?:ForestResidentsState)=>{
    const next=validateNotebook(value),nextResidents=forestResidents===undefined?initializeForestResidents(next):validateForestResidents(forestResidents);
    if(!local&&new TextEncoder().encode(JSON.stringify(next)).length>1_490_000)throw new Error("这份备份超过在线版容量，请先在本地版精简较长笔记。");
    if(flight.current)await flight.current;
    if(expectedGeneration!==undefined&&expectedGeneration!==loadGeneration.current)throw new Error("当前记录已经重新载入，请重新选择备份后导入。");
    if(!ready.current&&!local)throw new Error("请先成功载入当前账号的记录。");
    loadGeneration.current++;
    if(local){try{if(localWorkspaceIdentity()!==workspaceIdentity.current)throw new Error("学习空间已经切换，请重新载入后导入。");lastStoredRaw.current=readLocalNotebook();}catch{/* Keep an imported draft exportable even when storage is unavailable. */}}
    ready.current=true;setLoaded(true);blocked.current=false;retryJob.current=null;
    current.current=next;setNotebook(next);currentResidents.current=nextResidents;setResidents(nextResidents);
    markDirty();residentReplacement.current=change.current;return flush();
  },[local,flush,markDirty]);

  useEffect(()=>{
    const beforeUnload=(event:BeforeUnloadEvent)=>{
      if(persistent&&savedChange.current<change.current){void flush();if(savedChange.current<change.current){event.preventDefault();event.returnValue="";}}
    };
    const visibility=()=>{if(document.visibilityState==="hidden")void flush();};
    const changed=(event:StorageEvent)=>{
      if(!local||(event.key!==LOCAL_KEY&&event.key!==LOCAL_WORKSPACE_KEY))return;
      if(savedChange.current<change.current){blocked.current=true;setStatus("conflict");setError("另一窗口更新了本机记录。请先选择要保留的内容。");}
      else void load();
    };
    window.addEventListener("beforeunload",beforeUnload);window.addEventListener("storage",changed);document.addEventListener("visibilitychange",visibility);
    return()=>{window.removeEventListener("beforeunload",beforeUnload);window.removeEventListener("storage",changed);document.removeEventListener("visibilitychange",visibility);if(timer.current)clearTimeout(timer.current);};
  },[persistent,local,flush,load]);
  return {notebook,current,residents,currentResidents,status,error,loaded,mutate,settleResidents,flush,retry,load,replace,getGeneration:()=>loadGeneration.current,getRevision:()=>revision.current,isDirty:()=>savedChange.current<change.current};
}
