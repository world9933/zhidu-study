import { z } from "zod";
import { questionsIn, summarize, type Notebook } from "./notebook";

export const RESIDENT_IDS = ["butterfly", "bird", "rabbit", "squirrel", "fox"] as const;
export type ResidentId = typeof RESIDENT_IDS[number];
export const RESIDENT_REWARD_IDS = [...RESIDENT_IDS, "complete"] as const;
export type ResidentRewardId = typeof RESIDENT_REWARD_IDS[number];
export const RESIDENT_THRESHOLDS: Readonly<Record<ResidentId, number>> = {
  butterfly: 25, bird: 40, rabbit: 55, squirrel: 70, fox: 85,
};
export const RESIDENT_NAMES: Readonly<Record<ResidentId, string>> = {
  butterfly: "蝴蝶", bird: "小鸟", rabbit: "小兔子", squirrel: "松鼠", fox: "小狐狸",
};
export type ForestResidentsState = { version: 1; unlocked: ResidentId[]; handledRewards: ResidentRewardId[] };
export type ForestResidentsDelta = { unlocked: ResidentId[]; complete: boolean; rewardIds: ResidentRewardId[]; progress: number };
export type ResidentsSettlementReason = "progress" | "structure" | "clear";
export type ForestResidentsWriteMode = "merge" | "replace";

export function emptyForestResidents(): ForestResidentsState {
  return { version: 1, unlocked: [], handledRewards: [] };
}

function canonicalState(state: ForestResidentsState): ForestResidentsState {
  // An imported unlocked resident is already rewarded, even if its old ledger
  // is incomplete. A handled completion also implies all five residents.
  const earned = new Set<ResidentRewardId>([...state.unlocked, ...state.handledRewards]);
  if (earned.has("complete")) for (const id of RESIDENT_IDS) earned.add(id);
  return { version: 1, unlocked: RESIDENT_IDS.filter(id => earned.has(id)), handledRewards: RESIDENT_REWARD_IDS.filter(id => earned.has(id)) };
}

export const forestResidentsSchema = z.object({
  version: z.literal(1),
  unlocked: z.array(z.enum(RESIDENT_IDS)).max(RESIDENT_IDS.length),
  handledRewards: z.array(z.enum(RESIDENT_REWARD_IDS)).max(RESIDENT_REWARD_IDS.length),
}).strict().superRefine((state, context) => {
  if (new Set(state.unlocked).size !== state.unlocked.length || new Set(state.handledRewards).size !== state.handledRewards.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "森林居民记录不能重复。" });
  }
}).transform(canonicalState);

export function validateForestResidents(value: unknown): ForestResidentsState {
  const result = forestResidentsSchema.safeParse(value);
  if (!result.success) throw new Error("森林居民记录格式不正确，请选择完整的知度备份。");
  return result.data;
}

export function sameForestResidents(a: ForestResidentsState, b: ForestResidentsState): boolean {
  return a.unlocked.join(",") === b.unlocked.join(",") && a.handledRewards.join(",") === b.handledRewards.join(",");
}

export function mergeForestResidents(a: ForestResidentsState, b: ForestResidentsState): ForestResidentsState {
  return canonicalState({ version: 1, unlocked: [...new Set([...a.unlocked, ...b.unlocked])], handledRewards: [...new Set([...a.handledRewards, ...b.handledRewards])] });
}

export function globalForestProgress(notebook: Notebook): number | null {
  return summarize(questionsIn(notebook.nodes, null)).mean;
}

/** Call at the accepted end of an interaction, never for intermediate drag values. */
export function settleForestResidents(state: ForestResidentsState, notebook: Notebook, reason: ResidentsSettlementReason): { state: ForestResidentsState; delta: ForestResidentsDelta | null } {
  if (reason === "clear") return { state: emptyForestResidents(), delta: null };
  const progress = globalForestProgress(notebook);
  if (progress === null) return { state, delta: null };
  const unlocked = RESIDENT_IDS.filter(id => progress >= RESIDENT_THRESHOLDS[id] && !state.unlocked.includes(id));
  const rewardIds: ResidentRewardId[] = RESIDENT_IDS.filter(id => progress >= RESIDENT_THRESHOLDS[id] && !state.handledRewards.includes(id));
  const complete = progress === 100 && !state.handledRewards.includes("complete");
  if (complete) rewardIds.push("complete");
  if (!unlocked.length && !rewardIds.length) return { state, delta: null };
  const next = mergeForestResidents(state, { version: 1, unlocked, handledRewards: rewardIds });
  return { state: next, delta: reason === "progress" ? { unlocked, complete, rewardIds, progress } : null };
}

/** Old records and imports are brought up to date without replaying rewards. */
export function initializeForestResidents(notebook: Notebook, value?: unknown): ForestResidentsState {
  const state = value === undefined || value === null ? emptyForestResidents() : validateForestResidents(value);
  return settleForestResidents(state, notebook, "structure").state;
}
