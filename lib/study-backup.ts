import { Zip, ZipPassThrough, Unzip, UnzipInflate } from "fflate";
import { validateNotebook, encodeBackup } from "./notebook-codec";
import type { Notebook } from "./notebook";
import { validateForestResidents, type ForestResidentsState } from "./forest-residents";
import { parsePortableBackup, type PortableImport } from "./task-image-backup";
import { getTaskAttachments, isHtmlBytes, isPdfBytes, type TaskAttachment } from "./task-attachments";
import { imageDigest, sniffImageMime } from "./task-images";
import { loadTaskAttachment, saveTaskAttachment, type ImageStorageMode } from "./task-image-storage";
import { commitLocalWorkspace, LOCAL_WORKSPACE_KEY, readLocalNotebook, withLocalWorkspaceWrite } from "./local-workspace";

export type BackupProgress = (message: string, completed: number, total: number) => void;
export type FullStudyImport = PortableImport;
type ArchiveEntry = { path: string; hash: string; bytes: number; mime: string };
type ArchiveManifest = { app: "zhidu-forest" | "zhidu-study"; schemaVersion: 1 | 7; archiveId: string; exportedAt: string; entries: ArchiveEntry[] };
const abort = (signal?: AbortSignal) => { if (signal?.aborted) throw new DOMException("已暂停备份处理，当前空间保持不变。", "AbortError"); };
const jsonBlob = (value: unknown) => new Blob([JSON.stringify(value)], { type: "application/json" });
const hashPattern = /^[a-f0-9]{64}$/;
const safePath = (name: string) => ["manifest.json", "data/notebook.json", "data/residents.json", "data/lessons.json", "data/study.json"].includes(name) || /^blobs\/[a-f0-9]{64}$/.test(name);
const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_METADATA_BYTES = 256 * 1024 * 1024;

function references(notebook: Notebook): TaskAttachment[] {
  const map = new Map<string, TaskAttachment>();
  for (const node of notebook.nodes) for (const section of ["prompt", "notes"] as const) for (const item of getTaskAttachments(node, section)) {
    const previous = map.get(item.id);
    if (previous && (previous.bytes !== item.bytes || previous.mime !== item.mime)) throw new Error("任务附件引用的格式或大小不一致。");
    map.set(item.id, item);
  }
  return [...map.values()];
}
async function checkedAttachment(attachment: TaskAttachment, blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (blob.size !== attachment.bytes || await imageDigest(bytes) !== attachment.id || (attachment.mime === "application/pdf" ? !isPdfBytes(bytes) : attachment.mime === "text/html" ? !isHtmlBytes(bytes) : sniffImageMime(bytes) !== attachment.mime)) throw new Error(`任务附件「${attachment.name}」缺失或摘要不符。`);
}

async function digest(blob: Blob) {
  return imageDigest(new Uint8Array(await blob.arrayBuffer()));
}

export async function makeFullStudyBackup(options: { notebook: Notebook; forestResidents?: ForestResidentsState; mode: ImageStorageMode; onProgress?: BackupProgress; signal?: AbortSignal; assertCurrent?: () => void }): Promise<Blob> {
  const notebook = validateNotebook(options.notebook), residents = options.forestResidents && validateForestResidents(options.forestResidents);

  const initial = readLocalNotebook();
  const files = new Map<string, Blob>();
  const attachments = references(notebook);
  for (const [i, attachment] of attachments.entries()) {
    abort(options.signal);
    options.onProgress?.("读取任务附件", i, attachments.length);
    const blob = await loadTaskAttachment(attachment, options.mode, options.signal);
    await checkedAttachment(attachment, blob);
    files.set("blobs/" + attachment.id, blob);
  }
  files.set("data/notebook.json", jsonBlob(notebook));
  if (residents) files.set("data/residents.json", jsonBlob(residents));
  const entries: ArchiveEntry[] = [];
  for (const [path, blob] of files) entries.push({ path, hash: await digest(blob), bytes: blob.size, mime: blob.type || "application/octet-stream" });
  const manifest: ArchiveManifest = { app: "zhidu-forest", schemaVersion: 1, archiveId: crypto.randomUUID(), exportedAt: new Date().toISOString(), entries };
  files.set("manifest.json", jsonBlob(manifest));
  if ([...files.values()].reduce((total, blob) => total + blob.size, 0) > MAX_ARCHIVE_BYTES) throw new Error("当前完整备份超过浏览器一次处理的 2 GiB 容量，请分设备整理后重试。");
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let rejectZip: (reason: unknown) => void = () => undefined;
  const done = new Promise<Blob>((resolve, reject) => { rejectZip = reject; const zip = new Zip((error, bytes, final) => { if (error) { reject(error); return; } chunks.push(new Uint8Array(bytes)); if (final) resolve(new Blob(chunks, { type: "application/zip" })); });
    void (async () => { try { let index = 0; for (const [name, blob] of files) { abort(options.signal); options.onProgress?.("写入学习备份", index++, files.size); const entry = new ZipPassThrough(name); zip.add(entry); const reader = blob.stream().getReader(); try { while (true) { abort(options.signal); const part = await reader.read(); if (part.done) break; entry.push(part.value, false); } } finally { reader.releaseLock(); } entry.push(new Uint8Array(), true); } zip.end(); } catch (error) { zip.terminate(); reject(error); } })();
  });
  options.signal?.addEventListener("abort", () => rejectZip(new DOMException("已取消导出。", "AbortError")), { once: true });
  const zip = await done;

  if (initial !== readLocalNotebook()) throw new Error("导出期间记录发生了变化，请重新导出。");
  options.assertCurrent?.();
  return zip;
}

async function readZip(blob: Blob, signal?: AbortSignal): Promise<Map<string, Blob>> {
  if (blob.size > MAX_ARCHIVE_BYTES) throw new Error("备份超过浏览器一次处理的 2 GiB 容量。");
  const files = new Map<string, Blob>(), names = new Set<string>(); let total = 0, failure: Error | undefined, pending = 0;
  const unzip = new Unzip(file => {
    if (!safePath(file.name) || names.has(file.name) || names.size >= 30000) { failure = new Error("ZIP 文件路径、重复项或数量无效。"); file.terminate(); return; }
    names.add(file.name); pending++; const parts: Uint8Array<ArrayBuffer>[] = []; let length = 0;
    file.ondata = (error, data, final) => {
      if (error) { failure = error; return; }
      length += data.length; total += data.length;
      if (length > (file.name.startsWith("blobs/") ? 100 * 1024 * 1024 : MAX_METADATA_BYTES) || total > MAX_ARCHIVE_BYTES) { failure = new Error("备份解压内容超过安全容量。"); file.terminate(); return; }
      parts.push(new Uint8Array(data));
      if (final) { files.set(file.name, new Blob(parts)); pending--; }
    };
    file.start();
  }); unzip.register(UnzipInflate);
  for (let offset = 0; offset < blob.size; offset += 1024 * 1024) { abort(signal); unzip.push(new Uint8Array(await blob.slice(offset, offset + 1024 * 1024).arrayBuffer()), offset + 1024 * 1024 >= blob.size); if (failure) throw failure; }
  if (pending || failure) throw failure || new Error("ZIP 文件没有完整结束。");
  return files;
}

export async function parseFullStudyBackup(file: Blob, signal?: AbortSignal): Promise<FullStudyImport> {
  abort(signal);
  const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (signature[0] !== 0x50 || signature[1] !== 0x4b) {
    const legacy = await parsePortableBackup(await file.text());
    return legacy;
  }
  const files = await readZip(file, signal);
  const read = async (path: string) => { const blob = files.get(path); if (!blob) throw new Error(`备份缺少 ${path}。`); try { return JSON.parse(await blob.text()); } catch { throw new Error(`备份 ${path} 不是有效JSON。`); } };
  const manifest = await read("manifest.json") as ArchiveManifest;
  if (!((manifest?.app === "zhidu-forest" && manifest.schemaVersion === 1) || (manifest?.app === "zhidu-study" && manifest.schemaVersion === 7)) || !/^[a-f0-9-]{36}$/.test(manifest.archiveId) || !Number.isFinite(Date.parse(manifest.exportedAt)) || !Array.isArray(manifest.entries) || manifest.entries.length !== files.size - 1) throw new Error("这不是有效的知度备份。");
  const listed = new Set<string>();
  for (const entry of manifest.entries) {
    abort(signal); const blob = files.get(entry.path);
    if (!safePath(entry.path) || entry.path === "manifest.json" || listed.has(entry.path) || !blob || !hashPattern.test(entry.hash) || blob.size !== entry.bytes || typeof entry.mime !== "string" || await digest(blob) !== entry.hash) throw new Error("备份清单、文件大小或摘要不匹配；当前空间未改动。");
    listed.add(entry.path); files.set(entry.path, new Blob([blob], { type: entry.mime }));
  }
  const notebook = validateNotebook(await read("data/notebook.json"));
  const forestResidents = files.has("data/residents.json") ? validateForestResidents(await read("data/residents.json")) : undefined;
  const attachments: PortableImport["attachments"] = [];
  for (const attachment of references(notebook)) { const blob = files.get(`blobs/${attachment.id}`); if (!blob) throw new Error("备份缺少任务附件。"); await checkedAttachment(attachment, blob); attachments.push({ attachment, blob: new Blob([blob], { type: attachment.mime }) }); }

  return { notebook, forestResidents, attachments };
}

// Attachments are addressed by content. Switch the active notebook only once
// all referenced files are available, and only if no other tab changed it.
export async function restoreFullStudyBackup(
  imported: FullStudyImport,
  options: { mode: ImageStorageMode; onProgress?: BackupProgress; signal?: AbortSignal },
) {
  if (options.mode !== "local") throw new Error("请在免登录版中恢复备份。");
  const notebook = validateNotebook(imported.notebook);
  const pointer = localStorage.getItem(LOCAL_WORKSPACE_KEY);
  const current = readLocalNotebook();
  const files = new Map(imported.attachments.map(item => [item.attachment.id, item.blob]));
  const attachments = references(notebook);
  for (const [index, attachment] of attachments.entries()) {
    abort(options.signal);
    options.onProgress?.("恢复任务附件", index + 1, attachments.length);
    const blob = files.get(attachment.id);
    if (!blob) throw new Error("备份缺少任务附件。");
    await checkedAttachment(attachment, blob);
    await saveTaskAttachment(attachment, blob, "local", options.signal);
  }
  await withLocalWorkspaceWrite(() => {
    abort(options.signal);
    commitLocalWorkspace({
      version: 1,
      id: crypto.randomUUID(),
      notebook: encodeBackup(notebook, imported.forestResidents),
    }, pointer, current);
  }, true);
}
