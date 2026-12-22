import type { Notebook } from "./notebook";
import { hasPromptChecklist, hasPromptBranchCounts } from "./notebook";
import { decodeBackup, encodeBackup, readBackupForestResidents, validateNotebook } from "./notebook-codec";
import { validateForestResidents, type ForestResidentsState } from "./forest-residents";
import { imageDigest, MAX_BACKUP_BYTES, MAX_IMAGE_BYTES, sniffImageMime } from "./task-images";
import { getTaskAttachments, isHtmlBytes, isImageAttachment, isPdfBytes, MAX_HTML_BYTES, MAX_PDF_BYTES, type TaskAttachment } from "./task-attachments";
import { loadTaskAttachment, type ImageStorageMode } from "@/lib/task-image-storage";

export type PortableImport = {
  notebook: Notebook;
  attachments: Array<{ attachment: TaskAttachment; blob: Blob }>;
  forestResidents?: ForestResidentsState;
};

type PortableAttachment = { id: string; dataUrl: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkBackupSize(text: string): void {
  // Every UTF-16 code unit needs at least one UTF-8 byte; reject huge input early.
  if (text.length > MAX_BACKUP_BYTES || new Blob([text]).size > MAX_BACKUP_BYTES) {
    throw new Error("备份超过 64 MB，无法导出或导入。请先减少任务中的附件数量或大小。");
  }
}

function checkedNotebook(value: unknown): Notebook {
  try {
    // Validation migrates legacy promptImages and clones arrays and metadata,
    // keeping a fixed snapshot throughout an asynchronous export.
    return validateNotebook(value);
  } catch (error) {
    if (error instanceof Error && error.name !== "ZodError") throw error;
    throw new Error("备份中的项目、进度、笔记或附件信息格式不正确。");
  }
}

function attachmentReferences(notebook: Notebook): Map<string, TaskAttachment> {
  const references = new Map<string, TaskAttachment>();
  for (const node of notebook.nodes) {
    for (const section of ["prompt", "notes"] as const) {
      for (const attachment of getTaskAttachments(node, section)) {
        const previous = references.get(attachment.id);
        if (previous && (previous.mime !== attachment.mime || previous.bytes !== attachment.bytes ||
          (isImageAttachment(previous) && isImageAttachment(attachment) &&
            (previous.width !== attachment.width || previous.height !== attachment.height)))) {
          throw new Error("同一附件的格式、大小或尺寸信息不一致，请检查备份或重新添加该附件。");
        }
        // Each task and section keeps its name; identical bytes are backed up once.
        if (!previous) references.set(attachment.id, attachment);
      }
    }
  }
  return references;
}

function attachmentByteLimit(attachment: TaskAttachment): number {
  return attachment.mime === "application/pdf" ? MAX_PDF_BYTES : attachment.mime === "text/html" ? MAX_HTML_BYTES : MAX_IMAGE_BYTES;
}

async function checkedAttachmentBytes(attachment: TaskAttachment, blob: Blob): Promise<Uint8Array> {
  if (blob.size !== attachment.bytes || blob.size < 1 || blob.size > attachmentByteLimit(attachment)) {
    throw new Error(`附件「${attachment.name}」的实际大小与记录不符，备份处理已停止。`);
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const validFormat = attachment.mime === "application/pdf" ? isPdfBytes(bytes) : attachment.mime === "text/html" ? isHtmlBytes(bytes) : sniffImageMime(bytes) === attachment.mime;
  if (bytes.length !== attachment.bytes || !validFormat) {
    throw new Error(`附件「${attachment.name}」的内容或格式不正确，备份处理已停止。`);
  }
  if (await imageDigest(bytes) !== attachment.id) {
    throw new Error(`附件「${attachment.name}」的内容校验未通过，备份处理已停止。`);
  }
  return bytes;
}

function attachmentDataUrl(attachment: TaskAttachment, bytes: Uint8Array): string {
  const chunks: string[] = [];
  // Avoid spreading a whole attachment into a call, exceeding argument limits.
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)));
  }
  return `data:${attachment.mime};base64,${btoa(chunks.join(""))}`;
}

function blobFromDataUrl(attachment: TaskAttachment, dataUrl: string): Blob {
  const prefix = `data:${attachment.mime};base64,`;
  // Only exact, validated MIME types are accepted; this never fetches URLs.
  if (!dataUrl.startsWith(prefix)) {
    throw new Error(`附件「${attachment.name}」不是有效的 PNG、JPEG、WebP、PDF 或 HTML 备份。`);
  }
  const encoded = dataUrl.slice(prefix.length);
  const limit = attachmentByteLimit(attachment);
  if (encoded.length === 0 || encoded.length > 4 * Math.ceil(limit / 3) || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error(`附件「${attachment.name}」的 base64 内容不完整或格式不正确。`);
  }
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  const decodedSize = encoded.length / 4 * 3 - padding;
  if (decodedSize !== attachment.bytes || decodedSize > limit) {
    throw new Error(`附件「${attachment.name}」的实际大小与记录不符，备份处理已停止。`);
  }
  let binary: string;
  try {
    binary = atob(encoded);
    if (btoa(binary) !== encoded) throw new Error("non-canonical base64");
  } catch {
    throw new Error(`附件「${attachment.name}」的 base64 内容不完整或格式不正确。`);
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: attachment.mime });
}

async function makePortableBackupBase(notebook: Notebook, mode: ImageStorageMode, forestResidents?: ForestResidentsState): Promise<string> {
  // Nothing after this point reads the mutable notebook supplied by the caller.
  const snapshot = checkedNotebook(notebook);
  const residents = forestResidents === undefined ? undefined : validateForestResidents(forestResidents);
  const references = Array.from(attachmentReferences(snapshot).values());
  if (!references.length) {
    // Schema 1 predates attachment fields. After the last file is removed,
    // empty arrays must not make an otherwise compatible backup fail in an
    // older offline version whose notebook schema rejects unknown fields.
    const legacyNotebook: Notebook = {
      ...snapshot,
      nodes: snapshot.nodes.map(node => {
        const compatible = { ...node };
        delete compatible.promptImages;
        delete compatible.promptAttachments;
        delete compatible.notesAttachments;
        return compatible;
      }),
    };
    const text = encodeBackup(legacyNotebook, residents);
    checkBackupSize(text);
    return text;
  }

  const backup = {
    app: "zhidu-study",
    schemaVersion: snapshot.nodes.some(hasPromptBranchCounts) ? 5 : snapshot.nodes.some(hasPromptChecklist) ? 4 : 3,
    exportedAt: new Date().toISOString(),
    notebook: snapshot,
    attachments: references.map(attachment => ({ id: attachment.id, dataUrl: "" })),
    ...(residents ? { extensions: { forestResidents: residents } } : {}),
  };
  // Base64 needs no JSON escaping, so this predicts the exact final byte size
  // before any file is fetched (including the larger PDF allowance).
  const metadataBytes = new Blob([JSON.stringify(backup, null, 2)]).size;
  const attachmentBytes = references.reduce((total, attachment) => total + `data:${attachment.mime};base64,`.length + 4 * Math.ceil(attachment.bytes / 3), 0);
  if (metadataBytes + attachmentBytes > MAX_BACKUP_BYTES) {
    throw new Error("备份超过 64 MB，无法导出。请先减少任务中的附件数量或大小。");
  }

  const controller = new AbortController();
  let nextIndex = 0;
  try {
    await Promise.all(Array.from({ length: Math.min(3, references.length) }, async () => {
      while (nextIndex < references.length && !controller.signal.aborted) {
        const index = nextIndex++;
        const attachment = references[index];
        let blob: Blob;
        try {
          blob = await loadTaskAttachment(attachment, mode, controller.signal);
        } catch {
          throw new Error(`无法读取附件「${attachment.name}」，备份未完成。请确认附件可以打开后重试。`);
        }
        const bytes = await checkedAttachmentBytes(attachment, blob);
        backup.attachments[index] = { id: attachment.id, dataUrl: attachmentDataUrl(attachment, bytes) };
      }
    }));
  } catch (error) {
    controller.abort();
    throw error;
  }

  const text = JSON.stringify(backup, null, 2);
  checkBackupSize(text);
  return text;
}

export async function parsePortableBackup(text: string): Promise<PortableImport> {
  checkBackupSize(text);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("这不是有效的 JSON 备份文件。");
  }
  if (!isRecord(raw)) throw new Error("请选择由知度导出的备份文件。");
  const forestResidents = readBackupForestResidents(raw);

  if (raw.schemaVersion === 1) {
    const notebook = decodeBackup(text);
    if (attachmentReferences(notebook).size || (Array.isArray(raw.attachments) && raw.attachments.length)) {
      throw new Error("这份旧版备份包含附件引用，但缺少完整的附件内容。请从原设备重新导出包含附件的新备份。");
    }
    return { notebook, attachments: [], ...(forestResidents ? { forestResidents } : {}) };
  }

  if (raw.app !== "zhidu-study" || (raw.schemaVersion !== 2 && raw.schemaVersion !== 3 && raw.schemaVersion !== 4 && raw.schemaVersion !== 5 && raw.schemaVersion !== 6) || typeof raw.exportedAt !== "string" || !Number.isFinite(Date.parse(raw.exportedAt)) || !Array.isArray(raw.attachments)) {
    throw new Error("请选择由知度导出的完整备份文件。");
  }
  const notebook = checkedNotebook(raw.notebook);
  const references = attachmentReferences(notebook);
  if (raw.schemaVersion === 2 && Array.from(references.values()).some(attachment => !isImageAttachment(attachment))) {
    throw new Error("这份旧版图片备份包含文件附件，请从原设备重新导出新版完整备份。");
  }
  const attachments = new Map<string, PortableAttachment>();
  for (const value of raw.attachments) {
    if (!isRecord(value) || Object.keys(value).length !== 2 || typeof value.id !== "string" || typeof value.dataUrl !== "string") {
      throw new Error("备份中的附件信息格式不正确。");
    }
    if (!references.has(value.id)) throw new Error("备份包含没有被任何任务引用的附件，请从原设备重新导出。");
    if (attachments.has(value.id)) throw new Error("备份中存在重复的附件。");
    attachments.set(value.id, { id: value.id, dataUrl: value.dataUrl });
  }
  if (attachments.size !== references.size) {
    throw new Error("备份缺少部分附件内容，无法完整恢复。请从原设备重新导出。");
  }

  const restored: PortableImport["attachments"] = [];
  for (const attachment of references.values()) {
    const blob = blobFromDataUrl(attachment, attachments.get(attachment.id)!.dataUrl);
    await checkedAttachmentBytes(attachment, blob);
    restored.push({ attachment, blob });
  }
  // Return only after every attachment in both sections has passed validation.
  return { notebook, attachments: restored, ...(forestResidents ? { forestResidents } : {}) };
}
