import type { PromptImage } from "./task-images";
import type { TaskAttachment } from "./task-attachments";

export const TREE_STYLE_IDS = ["broadleaf", "pine", "cherry", "ginkgo", "maple", "willow", "plum", "citrus"] as const;
export type TreeStyleId = typeof TREE_STYLE_IDS[number];
export type PromptLine = { id: string; text: string; checked?: boolean; quantity?: number; completedQuantity?: number };
export type StudyNode = {
  id: string;
  parentId: string | null;
  kind: "folder" | "question";
  title: string;
  progress?: number;
  progressMode?: "manual" | "count";
  targetCount?: number;
  completedCount?: number;
  prompt?: string;
  promptLines?: PromptLine[];
  promptImages?: PromptImage[];
  promptAttachments?: TaskAttachment[];
  notesAttachments?: TaskAttachment[];
  notes?: string;
  treeStyle?: TreeStyleId;
  /** Legacy metadata retained for existing notebooks and backups. */
  planDate?: string;
  createdAt: string;
  updatedAt: string;
};
export type Notebook = { nodes: StudyNode[]; example: boolean };
export type QuestionPatch = Partial<Pick<StudyNode,"progress"|"progressMode"|"targetCount"|"completedCount"|"prompt"|"promptLines"|"promptImages"|"promptAttachments"|"notesAttachments"|"notes">>;
export const MAX_TASK_COUNT = 1_000_000;
export const MAX_PROMPT_LENGTH = 30_000;

/** Empty task rows keep their checkbox but do not contribute to progress. */
export function hasPromptChecklist(node:Pick<StudyNode,"promptLines">):boolean {
  return node.promptLines?.some(line=>typeof line.checked==="boolean")??false;
}

/** Read old one-item rows without upgrading or inventing their plan. */
export function promptLineCounts(line:PromptLine):{quantity:number;completedQuantity:number} {
  if(typeof line.checked!=="boolean")return {quantity:0,completedQuantity:0};
  const quantity=Number.isInteger(line.quantity)&&line.quantity!>0&&line.quantity!<=MAX_TASK_COUNT?line.quantity!:1;
  const stored=Number.isInteger(line.completedQuantity)?line.completedQuantity!:(line.checked?1:0);
  return {quantity,completedQuantity:line.text.trim()?Math.max(0,Math.min(quantity,stored)):0};
}

/** Plain text never retains hidden counts; checked is always the full state. */
export function normalizePromptLine(line:PromptLine):PromptLine {
  if(typeof line.checked!=="boolean"){
    const {checked:_checked,quantity:_quantity,completedQuantity:_completed,...ordinary}=line;
    return ordinary;
  }
  const counts=promptLineCounts(line);
  const checked=!!line.text.trim()&&counts.completedQuantity===counts.quantity;
  return line.quantity!==undefined||line.completedQuantity!==undefined
    ?{...line,...counts,checked}:{...line,checked};
}

export function withPromptLineCompleted(line:PromptLine,completedQuantity:number):PromptLine {
  if(typeof line.checked!=="boolean")return normalizePromptLine(line);
  const {quantity}=promptLineCounts(line);
  const completed=line.text.trim()?Math.max(0,Math.min(quantity,Math.round(completedQuantity))):0;
  // Keep legacy one-item rows compatible until branches are explicitly set.
  return line.quantity!==undefined||line.completedQuantity!==undefined||quantity!==1
    ?{...line,quantity,completedQuantity:completed,checked:completed===quantity&&!!line.text.trim()}
    :{...line,checked:completed===1};
}

/** Plan edits retain actual work, including 1/5 for an old checked row. */
export function setPromptLineQuantity(line:PromptLine,quantity:number):PromptLine {
  if(!Number.isInteger(quantity)||quantity<1||quantity>MAX_TASK_COUNT)throw new Error("分支总数须为 1 至 1,000,000 的整数。");
  if(typeof line.checked!=="boolean")return normalizePromptLine(line);
  const completedQuantity=Math.min(quantity,promptLineCounts(line).completedQuantity);
  return {...line,quantity,completedQuantity,checked:completedQuantity===quantity&&!!line.text.trim()};
}

export function hasPromptBranchCounts(node:Pick<StudyNode,"promptLines">):boolean {
  return node.promptLines?.some(line=>typeof line.checked==="boolean"&&(line.quantity!==undefined||line.completedQuantity!==undefined))??false;
}

export function promptChecklistStats(lines:readonly PromptLine[]):{targetCount:number;completedCount:number} {
  let targetCount=0,completedCount=0;
  for(const line of lines){
    if(typeof line.checked!=="boolean"||!line.text.trim())continue;
    const counts=promptLineCounts(line);
    targetCount+=counts.quantity;
    completedCount+=counts.completedQuantity;
  }
  return {targetCount,completedCount};
}

function normalizePromptLines(lines:PromptLine[]):PromptLine[] {
  return lines.map(normalizePromptLine);
}

export function distributeChecklist(lines:PromptLine[],completedCount:number):PromptLine[] {
  const stats=promptChecklistStats(lines);
  const desired=Math.max(0,Math.min(stats.targetCount,Math.round(completedCount)));
  let difference=desired-stats.completedCount;
  if(!difference)return lines;
  const next=lines.slice();
  // Add from the first unfinished row; undo from the last row with actual work.
  for(let cursor=0;cursor<next.length&&difference;cursor++){
    const index=difference>0?cursor:next.length-1-cursor;
    const line=next[index];
    if(typeof line.checked!=="boolean"||!line.text.trim())continue;
    const counts=promptLineCounts(line);
    if(difference>0){const gain=Math.min(difference,counts.quantity-counts.completedQuantity);if(gain){next[index]=withPromptLineCompleted(line,counts.completedQuantity+gain);difference-=gain;}}
    else{const loss=Math.min(-difference,counts.completedQuantity);if(loss){next[index]=withPromptLineCompleted(line,counts.completedQuantity-loss);difference+=loss;}}
  }
  return next;
}

export function countProgress(targetCount:number, completedCount:number):number {
  if(targetCount<=0||completedCount<=0)return 0;
  if(completedCount>=targetCount)return 100;
  // Reserve the endpoints for not started and actually complete.
  return Math.max(1,Math.min(99,Math.round(completedCount/targetCount*100)));
}

export function applyQuestionPatch(node:StudyNode,patch:QuestionPatch):StudyNode {
  const next={...node,...patch};
  const changesLines=Object.prototype.hasOwnProperty.call(patch,"promptLines");
  if(next.promptLines!==undefined){
    let lines=normalizePromptLines(next.promptLines);
    next.prompt=lines.map(line=>line.text).join("\n");
    if(hasPromptChecklist({promptLines:lines})){
      // An explicit row edit is authoritative, even if the caller also sends
      // stale scalar values. Other edits route through the same row model.
      if(!changesLines){
        const {targetCount}=promptChecklistStats(lines);
        if(patch.completedCount!==undefined&&Number.isFinite(patch.completedCount)){
          lines=distributeChecklist(lines,patch.completedCount);
        }else if(patch.progress!==undefined&&patch.progress!==node.progress&&Number.isFinite(patch.progress)){
          lines=distributeChecklist(lines,Math.round(targetCount*Math.max(0,Math.min(100,patch.progress))/100));
        }
      }
      next.promptLines=lines;
      const stats=promptChecklistStats(lines);
      next.targetCount=stats.targetCount;
      next.completedCount=stats.completedCount;
      next.progressMode="count";
      next.progress=countProgress(stats.targetCount,stats.completedCount);
      return next;
    }
    // Ordinary rows collapse back to the existing plain-text representation.
    delete next.promptLines;
  }
  if(changesLines&&hasPromptChecklist(node)){
    delete next.promptLines;
    delete next.targetCount;
    delete next.completedCount;
    next.progressMode="manual";
    next.progress=node.progress;
    return next;
  }
  const changesCount=patch.targetCount!==undefined||patch.completedCount!==undefined;
  if(changesCount){
    next.targetCount??=0;next.completedCount??=0;
    if(patch.targetCount===0&&patch.completedCount===undefined){
      // Removing a plan restores free percentage editing without erasing progress.
      next.progressMode="manual";
      return next;
    }
    next.progressMode="count";
    next.progress=countProgress(next.targetCount,next.completedCount);
  }else if(patch.progress!==undefined&&patch.progress!==node.progress){
    if(node.progressMode==="count"&&(node.targetCount??0)>0){
      next.completedCount=Math.round(node.targetCount!*patch.progress/100);
      next.progress=countProgress(node.targetCount!,next.completedCount);
    }else next.progressMode="manual";
  }else if(patch.progressMode==="count"){
    next.targetCount??=0;next.completedCount??=0;
    next.progress=countProgress(next.targetCount,next.completedCount);
  }
  // Text edits and unchanged percentages preserve exact counts and legacy manual data.
  return next;
}

export function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

export function makeExample(): Notebook {
  const at = "2026-10-04T00:00:00.000Z";
  const folder = (id: string, parentId: string | null, title: string): StudyNode => ({id, parentId, title, kind:"folder", createdAt:at, updatedAt:at});
  const question = (id: string, parentId: string, title: string, progress: number, prompt = "", notes = ""): StudyNode => ({id, parentId, title, kind:"question", progress, prompt, notes, createdAt:at, updatedAt:at});
  return {example:true, nodes:[
    folder("math", null, "数学"),
    folder("linear", "math", "线性代数"),
    folder("chapter2", "linear", "第二章 · 初等变换"),
    folder("section4", "chapter2", "第 4 节 · 线性方程组"),
    question("t10", "section4", "题 T10 · 方程组的通解", 50, "在这里记录题目，或写下教材页码与题号。\n\n示例：讨论含参数线性方程组的解，并写出通解。", "已经理解：先用初等行变换，把条件集中到最后一行。\n\n还卡在：如何从消元后的方程，完整写出含自由变量的通解。\n\n接下来：不看答案，把分类讨论的主线讲一遍。"),
    question("t11", "section4", "题 T11 · 齐次方程组", 100, "示例：求齐次线性方程组的基础解系。", "能独立完成消元、找自由变量，并解释基础解系为什么能表示所有解。"),
    question("t12", "section4", "题 T12 · 参数分类讨论", 25),
    folder("chapter3", "linear", "第三章 · 向量组"),
    question("t13", "chapter3", "题 T13 · 线性相关性", 75),
    folder("control", null, "自动控制原理"),
    folder("stability", "control", "第四章 · 系统稳定性"),
    question("c01", "stability", "题 01 · 劳斯判据", 50),
    question("c02", "stability", "题 02 · 临界增益", 0),
  ]};
}

export function descendants(nodes: StudyNode[], id: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const node of nodes) if (node.parentId) children.set(node.parentId, [...(children.get(node.parentId) || []), node.id]);
  const ids = new Set<string>();
  const queue = [id];
  while (queue.length) {
    const current = queue.pop()!;
    if (ids.has(current)) continue;
    ids.add(current);
    queue.push(...(children.get(current) || []));
  }
  return ids;
}

export function questionsIn(nodes: StudyNode[], parent: string | null) {
  const scope = parent ? descendants(nodes, parent) : null;
  return nodes.filter(n => n.kind === "question" && (!scope || scope.has(n.id)));
}

export function summarize(questions: StudyNode[]) {
  const count = questions.length;
  const total = questions.reduce((sum, n) => sum + (n.progress || 0), 0);
  const done = questions.filter(n => n.progress === 100).length;
  const untouched = questions.filter(n => !n.progress).length;
  return {count, mean: count ? total / count : null, done, untouched, learning:count-done-untouched};
}

export function ancestors(nodes: StudyNode[], id: string | null): StudyNode[] {
  const map = new Map(nodes.map(n=>[n.id,n]));
  const path: StudyNode[] = [];
  const visited = new Set<string>();
  let current = id ? map.get(id) : undefined;
  while(current && !visited.has(current.id)) {
    visited.add(current.id);
    path.unshift(current);
    current = current.parentId ? map.get(current.parentId) : undefined;
  }
  return path;
}

export function progressColor(value: number) {
  return value === 100 ? "#268477" : value === 0 ? "#8791a5" : value < 50 ? "#ba833d" : "#7860cf";
}
export function progressLabel(value: number) {
  return value === 100 ? "已完成" : value === 0 ? "未开始" : value < 25 ? "已起步" : value < 50 ? "推进中" : value < 75 ? "已过半" : "接近完成";
}
export function formatMean(value: number | null) {
  if(value===null)return "—";
  return `${value>0&&value<100?Math.max(1,Math.min(99,Math.round(value))):Math.round(value)}%`;
}

export function moveNode(notebook: Notebook, id: string, parentId: string | null): Notebook {
  const node = notebook.nodes.find(n=>n.id===id);
  if (!node) throw new Error("没有找到该项目");
  if (parentId && !notebook.nodes.some(n=>n.id===parentId && n.kind==="folder")) throw new Error("只能移入文件夹");
  if (parentId && descendants(notebook.nodes,id).has(parentId)) throw new Error("不能移入自身或自己的子文件夹");
  return {...notebook,nodes:notebook.nodes.map(n=>n.id===id?{...n,parentId,updatedAt:new Date().toISOString()}:n)};
}

export const clamp = (n:number, lo=0, hi=100) => Math.min(hi,Math.max(lo,n));
export const relativeAngle = (deg:number) => ((deg-135)%360+360)%360;
export const angleDelta = (from:number,to:number) => ((to-from+540)%360)-180;
