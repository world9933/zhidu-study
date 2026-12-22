import type { TreeStyleId } from "@/lib/notebook";
import { windowTreeFrame } from "@/lib/rain-window-art";
import type { CSSProperties } from "react";

function cropStyle(frame: ReturnType<typeof windowTreeFrame>): CSSProperties {
  const [x, y, width, height] = frame.sprite.crop;
  return {
    width: "100%", height: "100%", display: "block", backgroundRepeat: "no-repeat",
    backgroundImage: `url(${frame.asset})`,
    backgroundSize: `${frame.atlasWidth / width * 100}% ${frame.atlasHeight / height * 100}%`,
    backgroundPosition: `${x / (frame.atlasWidth - width) * 100}% ${y / (frame.atlasHeight - height) * 100}%`,
  };
}

/** Use the same rooted growth artwork in the forest, picker and focus scene. */
export function TreeArt({ species, progress = 100, className = "tree-thumbnail", label = "", fit = "scene" }: { species: TreeStyleId; progress?: number; className?: string; label?: string; fit?: "scene" | "content" }) {
  const frame = windowTreeFrame(species, progress);
  const [, , width, height] = frame.sprite.crop;
  const content: CSSProperties = { left:"50%", top:undefined, bottom:0, transform:"translateX(-50%)", width:`${Math.min(1,width/height)*100}%`, height:`${Math.min(1,height/width)*100}%` };
  return <span className={className} aria-label={label || undefined} aria-hidden={!label} role={label ? "img" : undefined} style={{position:"relative"}}>
    <span style={{...cropStyle(frame), position:"absolute", left:`${frame.left * 100}%`, top:`${frame.top * 100}%`, width:`${frame.width * 100}%`, height:`${frame.height * 100}%`, ...(fit === "content" ? content : {})}}/>
  </span>;
}

export function ForestTreeArt({species, progress, x, y}: {species:TreeStyleId;progress:number;x:number;y:number}) {
  const frame = windowTreeFrame(species, progress), size = progress === 0 ? 180 : 108;
  return <foreignObject className="growing-tree" x={x - size / 2 + frame.left * size} y={y - size * .94 + 4 + frame.top * size} width={frame.width * size} height={frame.height * size}>
    <span style={cropStyle(frame)}/>
  </foreignObject>;
}
