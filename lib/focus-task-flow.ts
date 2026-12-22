import { clamp, hasPromptChecklist, MAX_TASK_COUNT, type QuestionPatch, type StudyNode } from "./notebook";

export function focusTaskNeighbors(nodes: readonly StudyNode[], task: StudyNode) {
  const siblings = nodes.filter(node => node.kind === "question" && node.parentId === task.parentId);
  const index = siblings.findIndex(node => node.id === task.id);
  return { previous: siblings[index - 1], next: siblings[index + 1], position: index + 1, total: siblings.length };
}

export function stepTaskProgress(task: StudyNode, direction: 1 | -1): QuestionPatch | null {
  const checklist = hasPromptChecklist(task), target = task.targetCount ?? 0;
  if (checklist && target === 0) return null;
  if (task.progressMode === "count" && target > 0) {
    const before = task.completedCount ?? 0;
    const completedCount = clamp(before + direction, 0, checklist ? target : MAX_TASK_COUNT);
    return before === completedCount ? null : { targetCount: target, completedCount };
  }
  const progress = clamp((task.progress ?? 0) + direction);
  return progress === (task.progress ?? 0) ? null : { progress };
}
