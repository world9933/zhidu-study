import { descendants, moveNode, type Notebook, type StudyNode } from "./notebook";
import { validateNotebook } from "./notebook-codec";

export type OutlinePosition = "before" | "after" | "inside";
export type OutlineLocation = {parentId:string|null;afterId?:string};
export type OutlineDeletion = {rootId:string;removed:StudyNode[];order:string[]};

export function deleteOutlineNode(notebook:Notebook,id:string):{notebook:Notebook;deletion:OutlineDeletion} {
  if(!notebook.nodes.some(node=>node.id===id))throw new Error("这个项目已不存在。");
  const ids=descendants(notebook.nodes,id);
  return {notebook:{...notebook,nodes:notebook.nodes.filter(node=>!ids.has(node.id))},deletion:{rootId:id,removed:notebook.nodes.filter(node=>ids.has(node.id)),order:notebook.nodes.map(node=>node.id)}};
}

export function restoreOutlineDeletion(notebook:Notebook,deletion:OutlineDeletion):Notebook {
  const existing=new Set(notebook.nodes.map(node=>node.id));
  if(deletion.removed.some(node=>existing.has(node.id)))throw new Error("这些项目已经存在，未覆盖当前内容。");
  if(notebook.nodes.length+deletion.removed.length>2000)throw new Error("恢复后将超过 2000 个项目。请先整理目录，再点击撤销删除。");
  const folders=new Set(notebook.nodes.filter(node=>node.kind==="folder").map(node=>node.id));
  const nodes=[...notebook.nodes];
  for(const saved of deletion.removed){
    const node=saved.id===deletion.rootId&&saved.parentId&&!folders.has(saved.parentId)?{...saved,parentId:null}:saved;
    const after=deletion.order.slice(deletion.order.indexOf(node.id)+1).find(id=>existing.has(id));
    const index=after?nodes.findIndex(item=>item.id===after):nodes.length;
    nodes.splice(index,0,node);existing.add(node.id);
  }
  // Restore only the removed records; keep all edits made since the deletion.
  return validateNotebook({...notebook,nodes});
}

// Sibling order is the order in the existing nodes array; backups need no new field.
export function insertOutlineNode(nodes:StudyNode[],node:StudyNode,afterId?:string):StudyNode[] {
  const anchor=afterId?nodes.findIndex(item=>item.id===afterId&&item.parentId===node.parentId):-1;
  if(anchor<0)return [...nodes,node];
  return [...nodes.slice(0,anchor+1),node,...nodes.slice(anchor+1)];
}

export function moveOutlineNode(notebook:Notebook,id:string,targetId:string,position:OutlinePosition):Notebook {
  const target=notebook.nodes.find(node=>node.id===targetId);
  if(!target)throw new Error("目标项目已不存在。");
  if(descendants(notebook.nodes,id).has(targetId))throw new Error("不能移到自身或自己的子项目中。");
  const parentId=position==="inside"?target.id:target.parentId;
  const moved=moveNode(notebook,id,parentId);
  const node=moved.nodes.find(item=>item.id===id)!;
  const rest=moved.nodes.filter(item=>item.id!==id);
  if(position==="inside")return {...moved,nodes:[...rest,node]};
  const index=rest.findIndex(item=>item.id===targetId)+(position==="after"?1:0);
  return {...moved,nodes:[...rest.slice(0,index),node,...rest.slice(index)]};
}

export function moveOutlineToRoot(notebook:Notebook,id:string):Notebook {
  const moved=moveNode(notebook,id,null);
  const node=moved.nodes.find(item=>item.id===id)!;
  return {...moved,nodes:[...moved.nodes.filter(item=>item.id!==id),node]};
}

export function outlineIndentLocation(nodes:StudyNode[],item:{id:string;parentId:string|null;created?:boolean;afterId?:string},outdent:boolean):OutlineLocation|null {
  if(outdent){
    const parent=nodes.find(node=>node.id===item.parentId&&node.kind==="folder");
    return parent?{parentId:parent.parentId,afterId:parent.id}:null;
  }
  const siblings=nodes.filter(node=>node.parentId===item.parentId);
  const index=item.created?(item.afterId?siblings.findIndex(node=>node.id===item.afterId)+1:siblings.length):siblings.findIndex(node=>node.id===item.id);
  const previous=siblings[index-1];
  return previous?.kind==="folder"?{parentId:previous.id}:null;
}
