export const LOCAL_NOTEBOOK_KEY = "zhidu-forest-notebook-v1";
export const LOCAL_WORKSPACE_KEY = "zhidu-forest-workspace-v1";
export type LocalWorkspace = { version: 1; id: string; notebook: string };

export function readLocalWorkspace(): LocalWorkspace | null {
  const raw = localStorage.getItem(LOCAL_WORKSPACE_KEY);
  if (raw === null) return null;
  let value: LocalWorkspace;
  try { value = JSON.parse(raw); } catch { throw new Error("本机学习空间指针损坏，请先导出已有记录，不要覆盖。 "); }
  if (!value || value.version !== 1 || typeof value.id !== "string" || typeof value.notebook !== "string") throw new Error("本机学习空间信息不完整。");
  return value;
}
export const localWorkspaceIdentity = () => readLocalWorkspace()?.id ?? "legacy";
export async function withLocalWorkspaceWrite<T>(work: () => T | Promise<T>, requireLock = false): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) return navigator.locks.request("zhidu-local-workspace-write", { mode: "exclusive" }, work);
  if (requireLock) throw new Error("当前浏览器缺少完整恢复需要的多窗口保护，请用新版 Chrome 或 Edge 打开知度后恢复。");
  return work();
}
export const readLocalNotebook = () => readLocalWorkspace()?.notebook ?? localStorage.getItem(LOCAL_NOTEBOOK_KEY);
export function writeLocalNotebook(text: string | null, expectedIdentity?: string): void {
  const active = readLocalWorkspace();
  if (expectedIdentity !== undefined && (active?.id ?? "legacy") !== expectedIdentity) throw new Error("本机学习空间已经切换，请重新载入后保存。");
  if (active) {
    if (text === null) throw new Error("不能单独删除已恢复空间的目录。");
    localStorage.setItem(LOCAL_WORKSPACE_KEY, JSON.stringify({ ...active, notebook: text }));
  } else if (text === null) localStorage.removeItem(LOCAL_NOTEBOOK_KEY);
  else localStorage.setItem(LOCAL_NOTEBOOK_KEY, text);
}
export function commitLocalWorkspace(value: LocalWorkspace, expectedPointer: string | null, expectedNotebook: string | null): void {
  if (localStorage.getItem(LOCAL_WORKSPACE_KEY) !== expectedPointer || readLocalNotebook() !== expectedNotebook) throw new Error("暂存恢复期间，另一窗口更新了学习空间。原记录未切换，请重新开始恢复。");
  // setItem itself is atomic: quota errors leave the old pointer unchanged.
  localStorage.setItem(LOCAL_WORKSPACE_KEY, JSON.stringify(value));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("zhidu-workspace-restored", { detail: value.id }));
}
