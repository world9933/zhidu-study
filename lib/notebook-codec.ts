import { z } from "zod";
import type { Notebook } from "./notebook";
import { countProgress, hasPromptChecklist, hasPromptBranchCounts, normalizePromptLine, promptChecklistStats, MAX_PROMPT_LENGTH, MAX_TASK_COUNT, TREE_STYLE_IDS } from "./notebook";
import { isPlanDate } from "./plan-dates";
import { MAX_IMAGE_BYTES, MAX_IMAGES_PER_TASK, isPromptImageId } from "./task-images";
import { MAX_ATTACHMENTS_PER_SECTION, MAX_PDF_BYTES, MAX_HTML_BYTES } from "./task-attachments";
import { validateForestResidents, type ForestResidentsState } from "./forest-residents";

export const promptImageSchema=z.object({
  id:z.string().refine(isPromptImageId,"图片编号无效。"),name:z.string().min(1).max(180),
  mime:z.enum(["image/png","image/jpeg","image/webp"]),
  width:z.number().int().min(1).max(20000),height:z.number().int().min(1).max(20000),
  bytes:z.number().int().min(1).max(MAX_IMAGE_BYTES),
}).strict();

export const taskAttachmentSchema=z.union([promptImageSchema,z.object({
  id:z.string().refine(isPromptImageId,"附件编号无效。"),name:z.string().min(1).max(180),
  mime:z.literal("application/pdf"),bytes:z.number().int().min(1).max(MAX_PDF_BYTES),
}).strict(),z.object({
  id:z.string().refine(isPromptImageId,"附件编号无效。"),name:z.string().min(1).max(180),
  mime:z.literal("text/html"),bytes:z.number().int().min(1).max(MAX_HTML_BYTES),
}).strict()]);

export const promptLineSchema=z.object({
  id:z.string().min(1).max(100).refine(id=>!!id.trim(),"正文行编号无效。"),
  text:z.string().max(MAX_PROMPT_LENGTH).refine(text=>!/[\r\n]/.test(text),"正文行不能包含换行。"),
  checked:z.boolean().optional(),
  quantity:z.number().int().min(1).max(MAX_TASK_COUNT).optional(),
  completedQuantity:z.number().int().min(0).max(MAX_TASK_COUNT).optional(),
}).strict().superRefine((line,context)=>{
  if(line.checked===undefined){
    if(line.quantity!==undefined||line.completedQuantity!==undefined)context.addIssue({code:z.ZodIssueCode.custom,message:"普通文字行不能包含分支数量。"});
    return;
  }
  const quantity=line.quantity??1,completed=line.completedQuantity??(line.checked?1:0);
  if(completed>quantity)context.addIssue({code:z.ZodIssueCode.custom,message:"分支已完成数量不能超过总数。"});
  if(line.text.trim()&&(line.quantity!==undefined||line.completedQuantity!==undefined)&&line.checked!==(completed===quantity))context.addIssue({code:z.ZodIssueCode.custom,message:"任务勾选状态与分支完成数量不一致。"});
}).transform(normalizePromptLine);

const nodeSchema=z.object({
  id:z.string().min(1).max(100),parentId:z.string().min(1).max(100).nullable(),
  title:z.string().trim().min(1).max(120),kind:z.enum(["folder","question"]),
  progress:z.number().int().min(0).max(100).optional(),prompt:z.string().max(MAX_PROMPT_LENGTH).optional(),notes:z.string().max(30000).optional(),
  promptLines:z.array(promptLineSchema).max(MAX_PROMPT_LENGTH+1).optional(),
  promptImages:z.array(promptImageSchema).max(MAX_IMAGES_PER_TASK).optional(),
  promptAttachments:z.array(taskAttachmentSchema).max(MAX_ATTACHMENTS_PER_SECTION).optional(),
  notesAttachments:z.array(taskAttachmentSchema).max(MAX_ATTACHMENTS_PER_SECTION).optional(),
  progressMode:z.enum(["manual","count"]).optional(),
  targetCount:z.number().int().min(0).max(MAX_TASK_COUNT).optional(),
  completedCount:z.number().int().min(0).max(MAX_TASK_COUNT).optional(),
  treeStyle:z.enum(TREE_STYLE_IDS).optional(),
  planDate:z.string().refine(isPlanDate,"计划日期无效。").optional(),
  createdAt:z.string().datetime(),updatedAt:z.string().datetime(),
}).strict();
export const notebookSchema=z.object({example:z.boolean(),nodes:z.array(nodeSchema).max(2000)}).strict();
export function validateNotebook(value:unknown):Notebook {
  const notebook=notebookSchema.parse(value);
  const map=new Map(notebook.nodes.map(n=>[n.id,n]));
  if(map.size!==notebook.nodes.length)throw new Error("备份中的项目编号重复。");
  for(const node of notebook.nodes){
    if(node.kind==="question"&&typeof node.progress!=="number")throw new Error("任务缺少完成进度。");
    if(node.promptLines!==undefined){
      if(node.kind!=="question")throw new Error("正文清单应放在具体任务中。");
      if(new Set(node.promptLines.map(line=>line.id)).size!==node.promptLines.length)throw new Error("正文中的行编号重复。");
      const prompt=node.promptLines.map(line=>line.text).join("\n");
      if(prompt.length>MAX_PROMPT_LENGTH)throw new Error("题目正文最多保留 30000 个字。");
      if(node.prompt!==prompt)throw new Error("正文清单与题目文字不一致。");
      if(hasPromptChecklist(node)){
        const stats=promptChecklistStats(node.promptLines);
        if(node.progressMode!=="count"||node.targetCount!==stats.targetCount||node.completedCount!==stats.completedCount)throw new Error("正文清单与计划数量、已完成数量不一致。");
      }
    }
    if(node.progressMode==="count"){
      if(node.targetCount===undefined||node.completedCount===undefined)throw new Error("数量模式缺少计划数量或已完成数量。");
      if(node.progress!==countProgress(node.targetCount,node.completedCount))throw new Error("完成进度与计划数量、已完成数量不一致。");
    }
    if(node.kind==="question"&&node.treeStyle!==undefined)throw new Error("树种应设置在科目文件夹上。");
    if(node.kind==="folder"&&node.planDate!==undefined)throw new Error("文件夹不能包含任务日期。");
    if(node.kind==="folder"&&(node.promptImages!==undefined||node.promptAttachments!==undefined||node.notesAttachments!==undefined))throw new Error("附件应放在具体任务中。");
    for(const attachments of [[...(node.promptImages??[]),...(node.promptAttachments??[])],node.notesAttachments??[]]){
      if(attachments.length>MAX_ATTACHMENTS_PER_SECTION)throw new Error(`每个笔记区域最多保留 ${MAX_ATTACHMENTS_PER_SECTION} 个附件。`);
      if(new Set(attachments.map(item=>item.id)).size!==attachments.length)throw new Error("同一区域中不能重复添加同一个附件。");
    }
    if(node.kind==="folder"&&(node.progress!==undefined||node.progressMode!==undefined||node.targetCount!==undefined||node.completedCount!==undefined||node.prompt!==undefined||node.notes!==undefined))throw new Error("文件夹不能直接设置任务进度、数量或笔记。");
    const seen=new Set([node.id]);
    let id=node.parentId;
    while(id){
      if(seen.has(id))throw new Error("文件夹不能包含自身或形成循环。");
      seen.add(id);
      const parent=map.get(id);
      if(!parent||parent.kind!=="folder")throw new Error("找不到有效的上级文件夹。");
      id=parent.parentId;
    }
  }
  return {...notebook,nodes:notebook.nodes.map(node=>{
    const {promptImages,...rest}=node;
    // Plain rows need no V2-only field; preserve their exact text projection.
    if(rest.promptLines!==undefined&&!hasPromptChecklist(rest))delete rest.promptLines;
    return promptImages===undefined?rest:{...rest,promptAttachments:[...promptImages,...(node.promptAttachments??[])]};
  })};
}
export function encodeBackup(notebook:Notebook,forestResidents?:ForestResidentsState){
  const checklist=notebook.nodes.some(hasPromptChecklist);
  const branches=notebook.nodes.some(hasPromptBranchCounts);
  return JSON.stringify({app:"zhidu-study",schemaVersion:branches?5:checklist?4:1,exportedAt:new Date().toISOString(),notebook,...(checklist?{attachments:[]}:{}),...(forestResidents?{extensions:{forestResidents:validateForestResidents(forestResidents)}}:{})},null,2);
}
/** Envelope extensions stay outside the strict, backwards compatible Notebook. */
export function readBackupForestResidents(raw:unknown):ForestResidentsState|undefined {
  if(!raw||typeof raw!=="object"||!("extensions" in raw))return undefined;
  const extensions=raw.extensions;
  if(!extensions||typeof extensions!=="object"||Array.isArray(extensions))throw new Error("备份扩展信息格式不正确。");
  if(!("forestResidents" in extensions))return undefined;
  return validateForestResidents(extensions.forestResidents);
}
export function decodeBackupWithResidents(text:string):{notebook:Notebook;forestResidents?:ForestResidentsState} {
  const notebook=decodeBackup(text);
  const forestResidents=readBackupForestResidents(JSON.parse(text));
  return {notebook,...(forestResidents?{forestResidents}:{})};
}
export function decodeBackup(text:string):Notebook {
  let raw:unknown;
  try{raw=JSON.parse(text);}catch{throw new Error("这不是有效的 JSON 备份文件。");}
  if(!raw||typeof raw!=="object"||!("schemaVersion" in raw)||![1,2,3,4,5,6].includes(raw.schemaVersion as number)||!("notebook" in raw))throw new Error("请选择由知度导出的备份文件。");
  if(raw.schemaVersion!==1&&(!("app" in raw)||raw.app!=="zhidu-study"))throw new Error("请选择由知度导出的备份文件。");
  try{return validateNotebook(raw.notebook);}catch(e){if(e instanceof z.ZodError)throw new Error("备份中的名称、进度、数量或笔记格式不正确。");throw e;}
}
