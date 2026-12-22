import type { StudyNode } from "./notebook";
import { describeProgressReward, type ProgressIntent, type ProgressReward } from "./progress-feedback";

export type FocusScope = { taskId: string; generation: number; session: number };
export type PetConfirmationEvent = FocusScope & { sequence: number; kind: ProgressReward["kind"]; gain?: string; progress?: number };
type Interaction = { before: StudyNode; after: StudyNode; generation: number; scope: FocusScope | null };
type Confirmed = Interaction & { reward: ProgressReward };
const priority = { progress: 0, milestone: 1, complete: 2 };
const progressFields = ["progress", "progressMode", "completedCount", "targetCount"] as const;
const rowSnapshot = (node: StudyNode) => JSON.stringify(node.promptLines?.map(line => [line.id, line.text, line.checked, line.quantity, line.completedQuantity]));
const matches = (a: StudyNode, b: StudyNode) => progressFields.every(key => a[key] === b[key]) && rowSnapshot(a) === rowSnapshot(b);

/** A drag is one interaction; the playback debounce is a separate batch. */
export class ProgressConfirmationQueue {
  private interactions = new Map<string, Interaction>();
  private confirmed = new Map<string, Confirmed>();
  private generation = 0;
  scope: FocusScope | null = null;

  reset(generation: number, scope: FocusScope | null = null) {
    this.interactions.clear(); this.confirmed.clear();
    this.generation = generation; this.scope = scope;
  }

  stage(before: StudyNode, after: StudyNode, intent: ProgressIntent): boolean {
    const declined = (after.progress ?? 0) < (before.progress ?? 0) || (after.completedCount ?? 0) < (before.completedCount ?? 0);
    if (declined || intent === "target") this.confirmed.delete(before.id);
    if (intent === "target") { this.interactions.delete(before.id); return true; }
    const interaction = this.interactions.get(before.id);
    this.interactions.set(before.id, { before: interaction?.before ?? before, after, generation: this.generation, scope: interaction?.scope ?? this.scope });
    return declined;
  }

  commit(taskId: string, actual: StudyNode | undefined, celebrate = true) {
    const interaction = this.interactions.get(taskId);
    this.interactions.delete(taskId);
    if (!celebrate) { this.confirmed.delete(taskId); return; }
    if (!interaction || !actual || interaction.generation !== this.generation || !matches(actual, interaction.after)) return;
    const reward = describeProgressReward(interaction.before, actual);
    if (!reward) return;
    const previous = this.confirmed.get(taskId);
    const combined = previous ? describeProgressReward(previous.before, actual) : reward;
    const strongest = previous && priority[previous.reward.kind] > priority[reward.kind] ? previous.reward : reward;
    this.confirmed.set(taskId, { ...interaction, before: previous?.before ?? interaction.before, after: actual, reward: { ...(combined ?? reward), kind: strongest.kind, heading: combined?.kind === strongest.kind ? combined.heading : strongest.heading } });
  }

  drain(nodes: readonly StudyNode[]) {
    const results: { reward: ProgressReward; scope: FocusScope | null }[] = [];
    for (const item of this.confirmed.values()) {
      const actual = nodes.find(node => node.id === item.after.id && node.kind === "question");
      if (!actual || item.generation !== this.generation || !matches(actual, item.after)) continue;
      results.push({ reward: item.reward, scope: item.scope });
    }
    this.confirmed.clear();
    return results;
  }
}
