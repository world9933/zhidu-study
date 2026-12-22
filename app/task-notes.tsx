"use client";

import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from "react";
import { Download, ExternalLink, FileCode2, FileText, ImageOff, LoaderCircle, Maximize2, Minimize2, NotebookPen, Paperclip, PenLine, RotateCw, X } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { QuestionPatch, StudyNode } from "@/lib/notebook";
import type { ProgressIntent } from "@/lib/progress-feedback";
import { TaskPromptEditor } from "./task-prompt-editor";
import { type TaskAttachment, type AttachmentSection, getTaskAttachments, MAX_ATTACHMENTS_PER_SECTION } from "@/lib/task-attachments";
import type { PromptImage } from "@/lib/task-images";
import { loadTaskAttachment, type ImageStorageMode } from "@/lib/task-image-storage";
import "./task-notes.css";

type TaskNotesProps = {
  node: StudyNode;
  imageMode: "cloud" | "local" | "preview";
  uploading: Partial<Record<AttachmentSection, boolean>>;
  saveLabel: string;
  saveError?: string;
  onChange: (patch: QuestionPatch, intent?: ProgressIntent) => void;
  onCommit: () => void;
  onProgressCommit: () => void;
  onAddAttachments: (section: AttachmentSection, files: File[]) => Promise<void>;
  onRemoveAttachment: (section: AttachmentSection, id: string) => void;
};

const notesPlaceholder = "目标是什么？\n\n已经完成了哪些部分？\n遇到了什么问题？\n下一步准备做什么？";
const sectionNames: Record<AttachmentSection, string> = { prompt: "题目 / 计划 / 来源", notes: "推进记录" };

function attachmentSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Private files are loaded on demand and every temporary URL has a matching cleanup. */
function useAttachmentSource(attachment: TaskAttachment, mode: ImageStorageMode) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; url?: string; html?: string; error?: string }>({ key: "" });
  const key = `${mode}:${attachment.id}:${attachment.mime}:${attachment.bytes}`;
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let objectUrl: string | undefined;
    setState({ key });
    void loadTaskAttachment(attachment, mode, controller.signal).then(async blob => {
      if (!active || controller.signal.aborted) return;
      const html = attachment.mime === "text/html" ? await blob.text() : undefined;
      if (!active || controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setState({ key, url: objectUrl, html });
    }).catch(error => {
      if (!active || controller.signal.aborted) return;
      setState({ key, error: error instanceof Error ? error.message : "附件加载失败" });
    });
    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [key, attempt]);
  return {
    url: state.key === key ? state.url : undefined,
    html: state.key === key ? state.html : undefined,
    error: state.key === key ? state.error : undefined,
    retry: () => setAttempt(value => value + 1),
  };
}

function AttachmentLoadingState({ error, retry, kind = "image" }: { error?: string; retry: () => void; kind?: "image" | "pdf" | "html" }) {
  const label = kind === "pdf" ? "PDF" : kind === "html" ? "HTML" : "图片";
  return error ? <div className="task-image-state task-image-error">
    {kind === "html" ? <FileCode2 size={21} aria-hidden="true" /> : kind === "pdf" ? <FileText size={21} aria-hidden="true" /> : <ImageOff size={21} aria-hidden="true" />}
    <span>{label}暂时无法加载</span>
    <button type="button" onClick={retry} title={error}><RotateCw size={12} aria-hidden="true" />重试</button>
  </div> : <div className="task-image-state" role="status"><LoaderCircle className="task-image-spinner" size={22} aria-hidden="true" /><span>正在加载{label}…</span></div>;
}

function AttachmentImage({ image, mode, onOpen }: { image: PromptImage; mode: ImageStorageMode; onOpen: () => void }) {
  const source = useAttachmentSource(image, mode);
  return source.url ? <button type="button" className="task-image-open" aria-label={`查看图片：${image.name}`} title="点击查看大图" onClick={onOpen}>
    <img src={source.url} alt={image.name} width={image.width} height={image.height} loading="lazy" />
    <span className="task-image-zoom"><Maximize2 size={14} aria-hidden="true" /></span>
  </button> : <AttachmentLoadingState error={source.error} retry={source.retry} />;
}

function AttachmentCard({ attachment, mode, onOpen, onRemove }: { attachment: TaskAttachment; mode: ImageStorageMode; onOpen: () => void; onRemove: () => void }) {
  const pdf = attachment.mime === "application/pdf";
  const html = attachment.mime === "text/html";
  return <figure className={`task-image-card${pdf ? " task-pdf-card" : html ? " task-html-card" : ""}`}>
    <div className="task-image-visual">
      {attachment.mime === "application/pdf" ? <button type="button" className="task-pdf-open" aria-label={`预览 PDF：${attachment.name}`} onClick={onOpen}>
        <span className="task-pdf-icon"><FileText size={31} strokeWidth={1.4} aria-hidden="true" /><b>PDF</b></span>
        <span>点击预览</span>
      </button> : attachment.mime === "text/html" ? <button type="button" className="task-pdf-open task-html-open" aria-label={`交互预览 HTML：${attachment.name}`} onClick={onOpen}>
        <span className="task-pdf-icon task-html-icon"><FileCode2 size={31} strokeWidth={1.4} aria-hidden="true" /><b>HTML</b></span>
        <span>点击交互预览</span>
      </button> : <AttachmentImage image={attachment} mode={mode} onOpen={onOpen} />}
      <button type="button" className="task-image-remove" aria-label={`移除附件：${attachment.name}`} title="移除附件" onClick={onRemove}><X size={14} aria-hidden="true" /></button>
    </div>
    <figcaption><span title={attachment.name}>{attachment.name}</span><small>{attachmentSize(attachment.bytes)}</small></figcaption>
  </figure>;
}

type AttachmentAreaProps = {
  nodeId: string;
  section: AttachmentSection;
  inputId: string;
  attachments: readonly TaskAttachment[];
  mode: ImageStorageMode;
  uploading?: boolean;
  expanded?: boolean;
  extraAction?: ReactNode;
  children: ReactNode;
  onAdd: (section: AttachmentSection, files: File[]) => Promise<void>;
  onRemove: (section: AttachmentSection, id: string) => void;
  onPreview: (section: AttachmentSection, id: string) => void;
};

function AttachmentArea({ nodeId, section, inputId, attachments, mode, uploading, expanded = false, extraAction, children, onAdd, onRemove, onPreview }: AttachmentAreaProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  useEffect(() => { setDragging(false); dragDepth.current = 0; }, [nodeId]);
  function addFiles(files: File[]) { if (files.length) void onAdd(section, files); }
  function pasteImages(event: ClipboardEvent<HTMLDivElement>) {
    const files = Array.from(event.clipboardData.items).filter(item => item.kind === "file" && item.type.startsWith("image/"))
      .map(item => item.getAsFile()).filter((file): file is File => file !== null);
    if (!files.length) return;
    event.preventDefault(); event.stopPropagation(); addFiles(files);
  }
  function dragEnter(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault(); event.stopPropagation(); dragDepth.current += 1; setDragging(true);
  }
  function dragOver(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = "copy";
  }
  function dragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.stopPropagation(); dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (!dragDepth.current) setDragging(false);
  }
  function dropFiles(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault(); event.stopPropagation(); dragDepth.current = 0; setDragging(false);
    addFiles(Array.from(event.dataTransfer.files));
  }
  return <div className={`prompt-media-area task-attachment-area${expanded ? " task-attachment-area-expanded" : ""}${dragging ? " is-dragging" : ""}`} onPaste={pasteImages} onDragEnter={dragEnter} onDragOver={dragOver} onDragLeave={dragLeave} onDrop={dropFiles}>
    <div className="note-field-heading">
      <label htmlFor={inputId} className={expanded ? "sr-only" : undefined}>{sectionNames[section]}</label>
      {expanded && <span className="task-attachment-count">正文与附件 · {attachments.length} / {MAX_ATTACHMENTS_PER_SECTION}</span>}
      <div className="note-field-actions"><button type="button" className="note-text-action" disabled={uploading || attachments.length >= MAX_ATTACHMENTS_PER_SECTION} onClick={() => fileInput.current?.click()} aria-label={`为${sectionNames[section]}添加图片、PDF 或 HTML`} title={attachments.length >= MAX_ATTACHMENTS_PER_SECTION ? "每个区域最多 10 个附件" : "选择图片、PDF 或 HTML，支持多选；单个 PDF / HTML ≤ 20 MB"}>
        {uploading ? <LoaderCircle className="task-image-spinner" size={15} aria-hidden="true" /> : <Paperclip size={15} aria-hidden="true" />}
        {uploading ? "添加中…" : "添加附件"}
      </button>{extraAction}</div>
    </div>
    <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,application/pdf,.pdf,text/html,.html,.htm" multiple hidden aria-label={`选择${sectionNames[section]}图片、PDF 或 HTML 附件`} onChange={event => { const files = Array.from(event.currentTarget.files || []); event.currentTarget.value = ""; addFiles(files); }} />
    {children}
    <p className="task-image-hint">支持图片 / PDF / HTML，可粘贴图片或拖入文件 · 每处最多 10 个附件 · 单个 PDF / HTML ≤ 20 MB<span className="task-html-hint">HTML 支持 .html / .htm 单文件；引用本机其他文件的资源需内嵌。</span></p>
    {attachments.length > 0 && <div className="task-image-grid task-attachment-grid" aria-label={`${sectionNames[section]}附件`}>
      {attachments.map(attachment => <AttachmentCard key={`${nodeId}:${section}:${attachment.id}`} attachment={attachment} mode={mode} onOpen={() => onPreview(section, attachment.id)} onRemove={() => onRemove(section, attachment.id)} />)}
    </div>}
    {dragging && <div className="task-image-drop-hint"><Paperclip size={22} aria-hidden="true" /><span>松开鼠标，添加到{sectionNames[section]}</span></div>}
  </div>;
}

function AttachmentPreviewBody({ attachment, mode }: { attachment: TaskAttachment; mode: ImageStorageMode }) {
  const source = useAttachmentSource(attachment, mode);
  if (attachment.mime === "application/pdf") return <div className="task-pdf-viewer">
    {source.url ? <><div className="task-pdf-toolbar"><span>预览未显示时，可打开或下载查看。</span><div><a className="note-text-action" href={source.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} aria-hidden="true" />新窗口打开</a><a className="note-text-action" href={source.url} download={attachment.name}><Download size={14} aria-hidden="true" />下载</a></div></div><iframe src={`${source.url}#view=FitH`} title={`PDF 预览：${attachment.name}`} className="task-pdf-frame" /></> : <AttachmentLoadingState kind="pdf" error={source.error} retry={source.retry} />}
  </div>;
  if (attachment.mime === "text/html") return <div className="task-pdf-viewer task-html-viewer">
    {source.url && source.html !== undefined ? <><div className="task-pdf-toolbar task-html-toolbar"><span>可直接操作页面。引用本机其他文件的资源需内嵌。</span><div><a className="note-text-action" href={source.url} download={attachment.name}><Download size={14} aria-hidden="true" />下载原文件</a></div></div><iframe srcDoc={source.html} title={`HTML 交互预览：${attachment.name}`} className="task-pdf-frame task-html-frame" sandbox="allow-scripts allow-downloads" referrerPolicy="no-referrer" /></> : <AttachmentLoadingState kind="html" error={source.error} retry={source.retry} />}
  </div>;
  return <div className="task-image-large">{source.url ? <img src={source.url} alt={attachment.name} width={attachment.width} height={attachment.height} /> : <AttachmentLoadingState error={source.error} retry={source.retry} />}</div>;
}

export function TaskNotes({ node, imageMode, uploading, saveLabel, saveError, onChange, onCommit, onProgressCommit, onAddAttachments, onRemoveAttachment }: TaskNotesProps) {
  const expandedInput = useRef<HTMLTextAreaElement>(null);
  const previewTrigger = useRef<HTMLElement | null>(null);
  const currentNodeId = useRef(node.id); currentNodeId.current = node.id;
  const composing = useRef(false), compositionEnded = useRef(0);
  const [expandedNodeId, setExpandedNodeId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ nodeId: string; section: AttachmentSection; id: string } | null>(null);
  const expanded = expandedNodeId === node.id;
  const previewAttachment = preview?.nodeId === node.id ? getTaskAttachments(node, preview.section).find(attachment => attachment.id === preview.id) : undefined;
  const promptAttachments = getTaskAttachments(node, "prompt"), notesAttachments = getTaskAttachments(node, "notes");

  useEffect(() => {
    setExpandedNodeId(null); setPreview(null); previewTrigger.current = null;
    composing.current = false; compositionEnded.current = 0;
  }, [node.id]);

  function changeExpanded(open: boolean) { setExpandedNodeId(open ? node.id : null); if (!open) onCommit(); }
  function openPreview(section: AttachmentSection, id: string) {
    previewTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPreview({ nodeId: node.id, section, id });
  }
  const attachmentProps = { nodeId: node.id, mode: imageMode, onAdd: onAddAttachments, onRemove: onRemoveAttachment, onPreview: openPreview };

  return <section className="note-panel task-notes-panel">
    <div className="note-heading"><NotebookPen size={19} aria-hidden="true" /><h2>任务与笔记</h2><span>{saveLabel || "自动保存"}</span></div>
    <AttachmentArea {...attachmentProps} section="prompt" inputId="question-prompt" attachments={promptAttachments} uploading={uploading.prompt}>
      <TaskPromptEditor node={node} onChange={onChange} onCommit={onCommit} onProgressCommit={onProgressCommit}/>
    </AttachmentArea>

    <div className="note-divider" />
    <Dialog open={expanded} onOpenChange={changeExpanded}>
      <AttachmentArea {...attachmentProps} section="notes" inputId="question-notes" attachments={notesAttachments} uploading={uploading.notes} extraAction={<DialogTrigger asChild><button type="button" className="note-text-action" aria-label="展开推进记录"><Maximize2 size={14} aria-hidden="true" />展开</button></DialogTrigger>}>
        <p className="note-hint">记录已经完成什么、遇到的问题，以及下一步要做什么。</p>
        <Textarea id="question-notes" className="notes-editor" value={node.notes || ""} maxLength={30000} placeholder={notesPlaceholder} onChange={event => onChange({ notes: event.target.value })} onBlur={onCommit} />
      </AttachmentArea>
      <DialogContent className="expanded-notes-dialog paper-theme" showCloseButton={false} onOpenAutoFocus={event => {
        event.preventDefault(); const openingId = node.id;
        requestAnimationFrame(() => {
          if (currentNodeId.current !== openingId) return;
          const input = expandedInput.current; input?.focus({ preventScroll: true }); input?.setSelectionRange(input.value.length, input.value.length);
        });
      }} onEscapeKeyDown={event => {
        if (composing.current || event.isComposing || event.keyCode === 229 || performance.now() - compositionEnded.current < 120) event.preventDefault();
      }} onPointerDownOutside={event => { if (composing.current) event.preventDefault(); }}>
        <DialogHeader className="expanded-notes-heading">
          <div><span className="expanded-notes-kicker"><NotebookPen size={15} aria-hidden="true" />任务与笔记</span><DialogTitle>推进记录</DialogTitle></div>
          <button type="button" className="note-text-action expanded-notes-collapse" onClick={() => changeExpanded(false)}><Minimize2 size={15} aria-hidden="true" />收起</button>
          <DialogDescription>{node.title || "无标题"} · 记录已经完成什么、遇到的问题，以及下一步要做什么。</DialogDescription>
        </DialogHeader>
        <AttachmentArea {...attachmentProps} section="notes" inputId="question-notes-expanded" attachments={notesAttachments} uploading={uploading.notes} expanded>
          <Textarea ref={expandedInput} id="question-notes-expanded" className="expanded-notes-editor" value={node.notes || ""} maxLength={30000} placeholder={notesPlaceholder} onChange={event => onChange({ notes: event.target.value })} onBlur={onCommit} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; compositionEnded.current = performance.now(); }} />
        </AttachmentArea>
        <div className="expanded-notes-footer"><div><p className="task-save-state" role="status"><PenLine size={14} aria-hidden="true" />{saveLabel || "自动保存"}</p>{saveError && <p className="task-notes-save-error" role="alert">{saveError}</p>}</div><span>{(node.notes || "").length.toLocaleString()} / 30,000</span></div>
      </DialogContent>
    </Dialog>
    <div className="note-footer"><PenLine size={13} aria-hidden="true" /><span>{imageMode === "preview" ? "当前为示例预览；请登录或使用离线 HTML 保存。" : imageMode === "local" ? "进度、笔记和附件会自动保存到当前浏览器。" : "进度、笔记和附件会自动保存到当前账号。"}</span></div>
    {saveError && <p className="task-notes-save-error" role="alert">{saveError}</p>}

    <Dialog open={Boolean(previewAttachment)} onOpenChange={open => { if (!open) setPreview(null); }}>
      <DialogContent className={`task-image-dialog paper-theme${previewAttachment?.mime === "application/pdf" ? " task-pdf-dialog" : previewAttachment?.mime === "text/html" ? " task-html-dialog" : ""}`} showCloseButton={false} onCloseAutoFocus={event => {
        event.preventDefault();
        if (previewTrigger.current?.isConnected) previewTrigger.current.focus({ preventScroll: true });
        else if (expanded) expandedInput.current?.focus({ preventScroll: true });
      }}>
        <DialogHeader className="task-image-dialog-heading"><DialogTitle>{previewAttachment?.mime === "application/pdf" ? "PDF 预览" : previewAttachment?.mime === "text/html" ? "HTML 交互预览" : "图片预览"}</DialogTitle><DialogDescription>{previewAttachment?.name}{previewAttachment ? ` · ${attachmentSize(previewAttachment.bytes)}` : ""}</DialogDescription></DialogHeader>
        <button type="button" className="task-image-dialog-close" aria-label="关闭附件预览" onClick={() => setPreview(null)}><X size={19} aria-hidden="true" /></button>
        {previewAttachment && <AttachmentPreviewBody key={`${node.id}:${preview?.section}:${previewAttachment.id}`} attachment={previewAttachment} mode={imageMode} />}
      </DialogContent>
    </Dialog>
  </section>;
}
