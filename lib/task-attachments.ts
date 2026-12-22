import type { StudyNode } from "./notebook";
import type { PromptImage } from "./task-images";

export type PdfAttachment={id:string;name:string;mime:"application/pdf";bytes:number};
export type HtmlAttachment={id:string;name:string;mime:"text/html";bytes:number};
export type TaskAttachment=PromptImage|PdfAttachment|HtmlAttachment;
export type AttachmentSection="prompt"|"notes";
export const MAX_ATTACHMENTS_PER_SECTION=10;
export const MAX_PDF_BYTES=20*1024*1024;
export const MAX_HTML_BYTES=20*1024*1024;

export function isImageAttachment(attachment:TaskAttachment):attachment is PromptImage{
  return attachment.mime==="image/png"||attachment.mime==="image/jpeg"||attachment.mime==="image/webp";
}

export function getTaskAttachments(node:StudyNode,section:AttachmentSection):TaskAttachment[]{
  return section==="prompt"?(node.promptAttachments??node.promptImages??[]):(node.notesAttachments??[]);
}

export function isPdfBytes(bytes:Uint8Array):boolean{
  if(bytes.length<14)return false;
  const header=String.fromCharCode(...bytes.subarray(0,9));
  if(!/^%PDF-[12]\.\d[\r\n\s]/.test(header))return false;
  // Require a complete final PDF marker, without treating a filename as proof
  // of file type. Only the bounded tail is decoded.
  const tail=String.fromCharCode(...bytes.subarray(Math.max(0,bytes.length-1024)));
  return /%%EOF[\x00\t\n\f\r ]*$/.test(tail);
}

/** Validate text without executing it. HTML previews must still be sandboxed. */
export function isHtmlBytes(bytes:Uint8Array):boolean{
  if(!bytes.byteLength)return false;
  let html:string;
  try{html=new TextDecoder("utf-8",{fatal:true}).decode(bytes);}catch{return false;}
  if(!html.trim()||/[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f]/.test(html))return false;
  // Documents and ordinary fragments are both useful attachments. A filename or
  // MIME declaration alone must not turn plain text or binary data into HTML.
  return /<!doctype\s+html(?:\s|>)|<\/?(?:html|head|body|title|base|meta|link|style|script|noscript|template|slot|div|span|p|section|main|article|aside|nav|header|footer|h[1-6]|button|input|textarea|select|option|optgroup|label|form|fieldset|legend|datalist|output|meter|progress|table|thead|tbody|tfoot|tr|th|td|caption|col|colgroup|ul|ol|li|dl|dt|dd|a|img|picture|source|figure|figcaption|video|audio|track|iframe|object|embed|canvas|svg|math|pre|code|blockquote|q|cite|details|summary|dialog|br|hr|b|strong|i|em|u|s|small|mark|sub|sup|abbr|time|wbr|ruby|rt|rp|address|area|map|param|data|samp|kbd|var|ins|del|center|font)(?=[\s/>])[^<>]*>/i.test(html);
}
