import { build } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import release from "../lib/app-release.json" with { type: "json" };

const projectRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const result=await build({
  configFile:false,root:projectRoot,publicDir:false,
  plugins:[react()],resolve:{alias:{"@":projectRoot}},
  define:{"process.env.NODE_ENV":JSON.stringify("production")},
  build:{write:false,cssCodeSplit:false,minify:true,
    lib:{entry:path.join(projectRoot,"offline/main.tsx"),name:"ZhiduOffline",formats:["iife"]},
    rolldownOptions:{output:{codeSplitting:false}},
  },
});
const outputs=(Array.isArray(result)?result:[result]).flatMap(item=>item.output);
let javascript=outputs.filter(item=>item.type==="chunk").map(item=>item.code).join("\n");
let css=outputs.filter(item=>item.type==="asset"&&item.fileName.endsWith(".css")).map(item=>String(item.source)).join("\n");
const embeddedAssets=[];
async function embedAsset(asset,mime){
  const inScript=javascript.includes(asset),inStyle=css.includes(asset);
  if(!inScript&&!inStyle)return;
  const bytes=await fs.readFile(path.join(projectRoot,"public",asset));
  const encoded=bytes.toString("base64");
  if(inScript){
    const index=embeddedAssets.push([mime,encoded])-1;
    for(const quote of ['"', "'", "`"]){
      javascript=javascript.replaceAll(quote+asset+quote,`__zhiduEmbeddedAssets[${index}]`);
    }
  }
  if(inStyle)css=css.replaceAll(asset,`data:${mime};base64,${encoded}`);
}
await embedAsset("/forest/rain-window/room-desk.webp", "image/webp");
await embedAsset("/forest/rain-window/workspace-v32.webp", "image/webp");
for (const species of ["broadleaf", "pine", "cherry", "ginkgo", "maple", "willow", "plum", "citrus"]) {
  await embedAsset(`/forest/rain-window/${species}.webp`, "image/webp");
}
for (const asset of ["garden-rain-thunder", "light-rain", "indoor-rain", "roof-gutter-rain"]) {
  await embedAsset(`/audio/${asset}.mp3`, "audio/mpeg");
}
for (const name of ["ground-0", "ground-1", "ground-2", "edge-left", "edge-right", "root-bed", "background"]) {
  const asset = `/forest/woodland/${name}.webp`;
  await embedAsset(asset,"image/webp");
}
for (const name of ["cat-rest", "books", "room-repair", "cat-idle", "cat-env", "cat-progress", "cat-celebrate"]) {
  await embedAsset(`/forest/pet/${name}.webp`, "image/webp");
}
for (const resident of ["butterfly", "bird", "rabbit", "squirrel", "fox"]) {
  await embedAsset(`/forest/residents/${resident}.webp`, "image/webp");
}
const missingAssets=[...new Set((javascript+css).match(/\/(?:forest|audio)\/[^\s"'`)]+\.(?:png|webp|mp3)/g)??[])];
if(!javascript||!css||missingAssets.length)throw new Error(`Standalone bundle incomplete: ${missingAssets.join(", ")}`);
// Decode each embedded file once. Short object URLs let an 8×8 forest reuse
// its image data without copying megabyte-long atlas URLs into every SVG tile.
javascript=`const __zhiduEmbeddedAssets=${JSON.stringify(embeddedAssets)}.map(([mime,encoded])=>{const binary=atob(encoded),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return URL.createObjectURL(new Blob([bytes],{type:mime}));});\n${javascript}`;
const html=`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="知度学习森林：多级任务目录、可拖动或按数量计算的完成进度、按科目查看的森林。免登录，本机保存。"><meta name="color-scheme" content="light"><meta name="zhidu-version" content="${release.version}"><title>知度 · 学习森林 · 免登录 HTML 版</title><style>${css.replaceAll("</style","<\\/style")}</style></head><body class="antialiased"><div id="root"></div><noscript>请在浏览器中启用 JavaScript 后打开此文件。此版本无需联网或登录。</noscript><script>${javascript.replaceAll("</script","<\\/script")}</script></body></html>`;
const publicPath=path.join(projectRoot,"dist/zhidu-offline.html");
if(Buffer.byteLength(html)>25*1024*1024)throw new Error("Standalone HTML exceeds the 25 MiB static asset limit.");
await fs.mkdir(path.dirname(publicPath),{recursive:true});
await fs.writeFile(publicPath,html);
if(process.argv[2]){
  const destination=path.resolve(process.argv[2]);
  await fs.mkdir(path.dirname(destination),{recursive:true});
  await fs.writeFile(destination,html);
  console.log(`Standalone HTML: ${destination} (${Buffer.byteLength(html)} bytes)`);
}else console.log(`Standalone HTML: ${publicPath} (${Buffer.byteLength(html)} bytes)`);
