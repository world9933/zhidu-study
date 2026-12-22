import { ancestors, type StudyNode, type TreeStyleId } from "./notebook";

export const TREE_STYLES=[
  {id:"broadleaf",name:"阔叶树",color:"#91b964",ground:"#a6c27b"},
  {id:"pine",name:"针叶松",color:"#78bfba",ground:"#89b5a0"},
  {id:"cherry",name:"樱花树",color:"#e7a1bc",ground:"#c6b096"},
  {id:"ginkgo",name:"银杏",color:"#e5c567",ground:"#c4bd77"},
  {id:"maple",name:"枫树",color:"#d78b60",ground:"#c4a17a"},
  {id:"willow",name:"柳树",color:"#9ab875",ground:"#9eb894"},
  {id:"plum",name:"梅树",color:"#c684a2",ground:"#bfa699"},
  {id:"citrus",name:"柑橘树",color:"#d4ac54",ground:"#b7b978"},
] as const;
export type TreeStyle=typeof TREE_STYLES[number];
export function styleById(id:TreeStyleId){return TREE_STYLES.find(style=>style.id===id)??TREE_STYLES[0];}
export function subjectStyles(nodes:StudyNode[]){
  const roots=nodes.filter(n=>n.kind==="folder"&&n.parentId===null);
  const used=new Set(roots.flatMap(n=>n.treeStyle?[n.treeStyle]:[]));
  const result=new Map<string,TreeStyle>();
  roots.forEach((root,index)=>{
    const style=root.treeStyle?styleById(root.treeStyle):TREE_STYLES.find(style=>!used.has(style.id))??TREE_STYLES[index%TREE_STYLES.length];
    result.set(root.id,style);used.add(style.id);
  });
  return result;
}
export function questionSubject(nodes:StudyNode[],question:StudyNode){
  return ancestors(nodes,question.parentId)[0]??null;
}
export function nextTreeStyle(nodes:StudyNode[]):TreeStyleId{
  const assigned=subjectStyles(nodes),used=new Set([...assigned.values()].map(style=>style.id));
  return (TREE_STYLES.find(style=>!used.has(style.id))??TREE_STYLES[assigned.size%TREE_STYLES.length]).id;
}
