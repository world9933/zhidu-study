import { MAX_IMAGE_BYTES, imageDigest, sniffImageMime, type PromptImage } from "./task-images";
import { MAX_PDF_BYTES, MAX_HTML_BYTES, isPdfBytes, isHtmlBytes, isImageAttachment, type TaskAttachment } from "./task-attachments";

export type ImageStorageMode="cloud"|"local"|"preview";
const previewImages=new Map<string,Blob>();
let imageDatabase:Promise<IDBDatabase>|null=null;

function checkAbort(signal?:AbortSignal){if(signal?.aborted)throw new DOMException("已取消附件处理。","AbortError");}

function openImageDatabase():Promise<IDBDatabase>{
  if(imageDatabase)return imageDatabase;
  imageDatabase=new Promise((resolve,reject)=>{
    if(typeof indexedDB==="undefined"){reject(new Error("当前浏览器无法保存附件，请换用支持本机保存的浏览器。"));return;}
    const request=indexedDB.open("zhidu-task-images-v1",1);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains("images"))request.result.createObjectStore("images");};
    request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();imageDatabase=null;};resolve(db);};
    request.onerror=()=>reject(new Error("无法打开本机附件存储。请检查浏览器存储权限后重试。"));
    request.onblocked=()=>reject(new Error("附件存储正在被另一窗口使用，请关闭旧窗口后重试。"));
  });
  imageDatabase.catch(()=>{imageDatabase=null;});
  return imageDatabase;
}

async function readLocalImage(id:string):Promise<Blob>{
  const db=await openImageDatabase();
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction("images","readonly");
    const request=transaction.objectStore("images").get(id);
    request.onsuccess=()=>request.result instanceof Blob?resolve(request.result):reject(new Error("未找到这份附件，请导入完整备份恢复。"));
    request.onerror=()=>reject(new Error("暂时无法读取这份附件，请重试。"));
    transaction.onabort=()=>reject(new Error("附件读取中断，请重试。"));
  });
}

async function writeLocalImage(id:string,blob:Blob,signal?:AbortSignal):Promise<void>{
  const db=await openImageDatabase();checkAbort(signal);
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction("images","readwrite");
    const abort=()=>{try{transaction.abort();}catch{/* A completed write may safely remain for later undo. */}};
    const cleanup=()=>signal?.removeEventListener("abort",abort);
    signal?.addEventListener("abort",abort,{once:true});
    transaction.objectStore("images").put(blob,id);
    transaction.oncomplete=()=>{cleanup();resolve();};
    transaction.onabort=()=>{cleanup();reject(signal?.aborted?new DOMException("已取消附件处理。","AbortError"):new Error("本机附件未保存。请检查可用空间或浏览器存储权限后重试。"));};
    transaction.onerror=()=>{cleanup();reject(new Error("本机附件未保存。请检查可用空间或浏览器存储权限后重试。"));};
  });
}

function imageRequest(signal?:AbortSignal){
  const controller=new AbortController(),abort=()=>controller.abort();
  const timeout=setTimeout(abort,60000);
  if(signal?.aborted)abort();else signal?.addEventListener("abort",abort,{once:true});
  return {signal:controller.signal,cleanup:()=>{clearTimeout(timeout);signal?.removeEventListener("abort",abort);}};
}
async function responseError(response:Response,fallback:string){try{const result=await response.json() as {error?:string};return result.error||fallback;}catch{return fallback;}}

export async function loadTaskImage(image:PromptImage,mode:ImageStorageMode,signal?:AbortSignal):Promise<Blob>{
  checkAbort(signal);
  let blob:Blob;
  if(mode==="preview"){
    const value=previewImages.get(image.id);if(!value)throw new Error("示例图片已失效，请重新添加。");blob=value;
  }else if(mode==="local")blob=await readLocalImage(image.id);
  else{
    const request=imageRequest(signal);
    try{
      const response=await fetch(`/api/notebook-images/${image.id}`,{credentials:"same-origin",cache:"no-store",signal:request.signal});
      if(!response.ok)throw new Error(await responseError(response,"图片暂时无法读取，请重试。"));
      blob=await response.blob();
    }finally{request.cleanup();}
  }
  checkAbort(signal);
  if(blob.size!==image.bytes||blob.type!==image.mime)throw new Error("图片内容与记录不一致，请从完整备份恢复这张图片。");
  return blob;
}

export async function saveTaskImage(image:PromptImage,blob:Blob,mode:ImageStorageMode,signal?:AbortSignal):Promise<void>{
  checkAbort(signal);
  const bytes=new Uint8Array(await blob.arrayBuffer());
  if(blob.size>MAX_IMAGE_BYTES||blob.size!==image.bytes||sniffImageMime(bytes)!==image.mime||await imageDigest(bytes)!==image.id)throw new Error("图片内容无效，请重新选择图片。");
  // Imports also need to contain a decodable image, with truthful dimensions.
  let bitmap:ImageBitmap;
  try{bitmap=await createImageBitmap(blob);}catch{throw new Error(`图片「${image.name}」无法读取，请重新添加或重新导出备份。`);}
  try{if(bitmap.width!==image.width||bitmap.height!==image.height||bitmap.width*bitmap.height>40_000_000)throw new Error(`图片「${image.name}」的尺寸与记录不一致或过大。`);}finally{bitmap.close();}
  blob=new Blob([blob],{type:image.mime});
  checkAbort(signal);
  if(mode==="preview")previewImages.set(image.id,blob);
  else if(mode==="local")await writeLocalImage(image.id,blob,signal);
  else{
    const request=imageRequest(signal);
    try{
      const response=await fetch(`/api/notebook-images/${image.id}`,{method:"PUT",headers:{"Content-Type":image.mime},body:blob,credentials:"same-origin",signal:request.signal});
      if(!response.ok)throw new Error(await responseError(response,"图片未保存，请重试。"));
    }finally{request.cleanup();}
  }
  checkAbort(signal);
}

export async function prepareTaskImage(file:File,signal?:AbortSignal):Promise<{image:PromptImage;blob:Blob}>{
  checkAbort(signal);
  if(!file.size||file.size>20*1024*1024)throw new Error("请选择 20 MB 以内的图片。");
  const sourceMime=sniffImageMime(new Uint8Array(await file.slice(0,12).arrayBuffer()));
  if(!sourceMime)throw new Error("目前支持 PNG、JPG 和 WebP 图片。");
  let bitmap:ImageBitmap;
  try{bitmap=await createImageBitmap(file);}catch{throw new Error("无法读取这张图片，请重新保存为 PNG 或 JPG 后再添加。");}
  try{
    checkAbort(signal);
    if(!bitmap.width||!bitmap.height||bitmap.width>20000||bitmap.height>20000||bitmap.width*bitmap.height>40_000_000)throw new Error("这张图片尺寸过大，请先裁剪为题目区域。");
    let width=bitmap.width,height=bitmap.height,blob:Blob|undefined;
    if(file.size<=MAX_IMAGE_BYTES)blob=new Blob([file],{type:sourceMime});
    else{
      const canvas=document.createElement("canvas"),context=canvas.getContext("2d");
      if(!context)throw new Error("当前浏览器无法处理大图片，请先压缩图片后重试。");
      let scale=Math.min(1,4096/Math.max(width,height));
      for(let attempt=0;attempt<5;attempt++){
        checkAbort(signal);
        canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
        context.drawImage(bitmap,0,0,canvas.width,canvas.height);
        const compressed=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/webp",.9-attempt*.04));
        if(compressed&&compressed.size<=MAX_IMAGE_BYTES){blob=compressed;width=canvas.width;height=canvas.height;break;}
        scale*=.8;
      }
      canvas.width=1;canvas.height=1;
    }
    if(!blob)throw new Error("图片压缩后仍过大，请裁剪题目区域后重试。");
    const bytes=new Uint8Array(await blob.arrayBuffer()),mime=sniffImageMime(bytes);
    if(!mime)throw new Error("图片处理失败，请换一张图片重试。");
    const id=await imageDigest(bytes);checkAbort(signal);
    return {image:{id,name:(file.name?.trim()||"粘贴的图片").slice(0,180),mime,width,height,bytes:blob.size},blob:new Blob([blob],{type:mime})};
  }finally{bitmap.close();}
}

const PDF_MIME="application/pdf";
const HTML_MIME="text/html";
type FileAttachment=Exclude<TaskAttachment,PromptImage>;

function validFileSize(size:number,mime:FileAttachment["mime"]):boolean{
  return Number.isSafeInteger(size)&&size>0&&size<=(mime===PDF_MIME?MAX_PDF_BYTES:MAX_HTML_BYTES);
}

function validFileBytes(bytes:Uint8Array,mime:FileAttachment["mime"]):boolean{
  return mime===PDF_MIME?isPdfBytes(bytes):mime===HTML_MIME&&isHtmlBytes(bytes);
}

// Allocate only the size already validated in the attachment metadata. Never trust
// Content-Length to bound a response, and never retain a growing array of chunks.
async function readFileResponse(response:Response,attachment:FileAttachment,signal?:AbortSignal):Promise<Uint8Array<ArrayBuffer>>{
  const label=attachment.mime===PDF_MIME?"PDF":"HTML";
  const mime=response.headers.get("Content-Type")?.split(";",1)[0].trim().toLowerCase();
  if(mime!==attachment.mime)throw new Error(`${label} 内容与记录不一致，请从完整备份恢复。`);
  if(!response.body)throw new Error(`${label} 内容为空，请重新添加。`);
  const reader=response.body.getReader(),bytes=new Uint8Array(attachment.bytes);
  let offset=0;
  try{
    while(true){
      checkAbort(signal);
      const {done,value}=await reader.read();
      if(done)break;
      if(!(value instanceof Uint8Array)||offset+value.byteLength>bytes.byteLength)throw new Error(`${label} 大小与记录不一致，请从完整备份恢复。`);
      bytes.set(value,offset);offset+=value.byteLength;
    }
    if(offset!==bytes.byteLength)throw new Error(`${label} 内容不完整，请重新添加或从备份恢复。`);
    return bytes;
  }catch(error){
    void reader.cancel().catch(()=>undefined);
    throw error;
  }finally{reader.releaseLock();}
}

export async function prepareTaskAttachment(file:File,signal?:AbortSignal):Promise<{attachment:TaskAttachment;blob:Blob}>{
  checkAbort(signal);
  const header=new Uint8Array(await file.slice(0,12).arrayBuffer());
  checkAbort(signal);
  if(sniffImageMime(header)){
    const prepared=await prepareTaskImage(file,signal);
    return {attachment:prepared.image,blob:prepared.blob};
  }
  if(!Number.isSafeInteger(file.size)||file.size<1||file.size>Math.max(MAX_PDF_BYTES,MAX_HTML_BYTES))throw new Error("请选择 20 MB 以内的图片、PDF 或 HTML 文件。");
  const bytes=new Uint8Array(await file.arrayBuffer());
  checkAbort(signal);
  const pdf=String.fromCharCode(...header.slice(0,5))==="%PDF-";
  if(pdf&&!isPdfBytes(bytes))throw new Error("PDF 内容不完整或格式不正确，请重新导出后添加。");
  const mime=pdf?PDF_MIME:isHtmlBytes(bytes)?HTML_MIME:null;
  if(!mime)throw new Error("目前支持 PNG、JPG、WebP 图片、完整 PDF 和 UTF-8 编码的 HTML 文件。");
  if(!validFileSize(file.size,mime))throw new Error("请选择 20 MB 以内的 PDF 或 HTML 文件。");
  const id=await imageDigest(bytes);checkAbort(signal);
  return {
    attachment:{id,name:(file.name?.trim()||(mime===PDF_MIME?"未命名.pdf":"未命名.html")).slice(0,180),mime,bytes:file.size},
    blob:new Blob([file],{type:mime}),
  };
}

export async function loadTaskAttachment(attachment:TaskAttachment,mode:ImageStorageMode,signal?:AbortSignal):Promise<Blob>{
  if(isImageAttachment(attachment))return loadTaskImage(attachment,mode,signal);
  checkAbort(signal);
  const label=attachment.mime===PDF_MIME?"PDF":"HTML";
  if(!validFileSize(attachment.bytes,attachment.mime))throw new Error(`${label} 大小记录无效，请从完整备份恢复。`);
  let blob:Blob,bytes:Uint8Array<ArrayBuffer>;
  if(mode==="cloud"){
    const request=imageRequest(signal);
    try{
      const response=await fetch(`/api/notebook-files/${attachment.id}`,{credentials:"same-origin",cache:"no-store",signal:request.signal});
      if(!response.ok)throw new Error(await responseError(response,`${label} 暂时无法读取，请重试。`));
      bytes=await readFileResponse(response,attachment,signal);
      blob=new Blob([bytes],{type:attachment.mime});
    }finally{request.cleanup();}
  }else{
    if(mode==="preview"){
      const value=previewImages.get(attachment.id);if(!value)throw new Error(`示例 ${label} 已失效，请重新添加。`);blob=value;
    }else blob=await readLocalImage(attachment.id);
    checkAbort(signal);
    if(blob.size!==attachment.bytes||blob.type!==attachment.mime)throw new Error(`${label} 内容与记录不一致，请从完整备份恢复。`);
    bytes=new Uint8Array(await blob.arrayBuffer());
  }
  checkAbort(signal);
  if(!validFileBytes(bytes,attachment.mime)||await imageDigest(bytes)!==attachment.id)throw new Error(`${label} 内容校验失败，请从完整备份恢复或重新添加。`);
  checkAbort(signal);
  return blob;
}

export async function saveTaskAttachment(attachment:TaskAttachment,blob:Blob,mode:ImageStorageMode,signal?:AbortSignal):Promise<void>{
  if(isImageAttachment(attachment))return saveTaskImage(attachment,blob,mode,signal);
  checkAbort(signal);
  const label=attachment.mime===PDF_MIME?"PDF":"HTML";
  // Check before arrayBuffer() so oversized imports cannot allocate unbounded memory.
  if(!validFileSize(blob.size,attachment.mime)||blob.size!==attachment.bytes)throw new Error(`${label} 大小无效，请选择 20 MB 以内的完整文件。`);
  if(blob.type&&blob.type.split(";",1)[0].trim().toLowerCase()!==attachment.mime)throw new Error(`${label} 文件格式与记录不一致，请重新选择文件。`);
  const bytes=new Uint8Array(await blob.arrayBuffer());checkAbort(signal);
  if(!validFileBytes(bytes,attachment.mime)||await imageDigest(bytes)!==attachment.id)throw new Error(`${label} 内容无效，请重新选择文件。`);
  blob=new Blob([blob],{type:attachment.mime});checkAbort(signal);
  if(mode==="preview")previewImages.set(attachment.id,blob);
  else if(mode==="local")await writeLocalImage(attachment.id,blob,signal);
  else{
    const request=imageRequest(signal);
    try{
      const response=await fetch(`/api/notebook-files/${attachment.id}`,{method:"PUT",headers:{"Content-Type":attachment.mime},body:blob,credentials:"same-origin",signal:request.signal});
      if(!response.ok)throw new Error(await responseError(response,`${label} 未保存，请重试。`));
    }finally{request.cleanup();}
  }
  checkAbort(signal);
}
