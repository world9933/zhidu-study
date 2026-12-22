import type { StudyNode } from "./notebook";

export type ProgressIntent = "progress" | "target";
export type RewardKind = "progress" | "milestone" | "complete";
export type ProgressReward = {
  taskId: string;
  taskTitle: string;
  kind: RewardKind;
  heading: string;
  detail: string;
  progress: number;
  gain?: string;
};

// Compare the accepted result of one interaction, never intermediate input digits.
export function describeProgressReward(before: StudyNode, after: StudyNode): ProgressReward | null {
  const from = before.progress ?? 0, to = after.progress ?? 0;
  const countDelta = after.progressMode === "count"
    ? (after.completedCount ?? 0) - (before.progressMode === "count" ? before.completedCount ?? 0 : 0)
    : 0;
  const percentDelta = to - from;
  if (percentDelta <= 0 && countDelta <= 0) return null;
  const gain = countDelta > 0 ? `+${countDelta.toLocaleString()} 项` : `+${percentDelta} 个百分点`;
  const base = { taskId: after.id, taskTitle: after.title, progress: to, gain };
  if (from < 100 && to === 100) return { ...base, kind: "complete", heading: "任务完成！", detail: `${gain} · 已达成 100%` };
  const milestone = [90, 70, 45, 20].find(level => from < level && to >= level);
  if (milestone) return { ...base, kind: "milestone", heading: milestone === 90 ? "枝叶渐丰！" : milestone === 70 ? "小树长大了！" : milestone === 45 ? "长成幼树！" : "新枝展开！", detail: `${gain} · 当前 ${to}%` };
  return { ...base, kind: "progress", heading: `推进 ${gain}`, detail: after.progressMode === "count" && !(after.targetCount ?? 0) ? "完成数量已记录" : `当前进度 ${to}%` };
}

export type FeedbackPreferences = { sound: boolean; effects: boolean; volume: number; residentMotion: boolean };
export const DEFAULT_FEEDBACK: FeedbackPreferences = { sound: true, effects: true, volume: 25, residentMotion: true };

export function parseFeedbackPreferences(value: unknown): FeedbackPreferences {
  if (!value || typeof value !== "object") return { ...DEFAULT_FEEDBACK };
  const v = value as Partial<FeedbackPreferences>;
  return { sound: typeof v.sound === "boolean" ? v.sound : true, effects: typeof v.effects === "boolean" ? v.effects : true,
    volume: typeof v.volume === "number" && Number.isFinite(v.volume) ? Math.max(0, Math.min(100, v.volume)) : DEFAULT_FEEDBACK.volume,
    residentMotion: typeof v.residentMotion === "boolean" ? v.residentMotion : true };
}
