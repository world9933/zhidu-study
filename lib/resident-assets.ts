import type { ResidentId } from "./forest-residents";
import type { TreeStyleId } from "./notebook";
import { windowTreeFrame } from "./rain-window-art";

export type ResidentAsset = {
  src: string;
  cell: number;
  columns: number;
  frames: number;
  width: number;
  anchor: readonly [number, number];
};

/** Four independently painted poses share one contact point in each cell. */
export const RESIDENT_ASSETS: Record<ResidentId, ResidentAsset> = {
  butterfly: { src: "/forest/residents/butterfly.webp", cell: 512, columns: 2, frames: 4, width: 22, anchor: [.5, 450 / 512] },
  bird: { src: "/forest/residents/bird.webp", cell: 512, columns: 2, frames: 4, width: 28, anchor: [.5, 450 / 512] },
  rabbit: { src: "/forest/residents/rabbit.webp", cell: 512, columns: 2, frames: 4, width: 32, anchor: [.5, 450 / 512] },
  squirrel: { src: "/forest/residents/squirrel.webp", cell: 512, columns: 2, frames: 4, width: 30, anchor: [.5, 450 / 512] },
  fox: { src: "/forest/residents/fox.webp", cell: 512, columns: 2, frames: 4, width: 42, anchor: [.5, 450 / 512] },
};

type BranchPoint = readonly [number, number];
// Measured source-atlas points on exposed branches (alpha >= 210).
// The first four growth frames offer no reliable perch; never invent a branch.
const TREE_BRANCHES: Record<TreeStyleId, readonly (BranchPoint | null)[]> = {
  broadleaf: [null, null, null, null, [216, 687], [597, 670], [1000, 681]],
  pine: [null, null, null, null, [212, 682], [609, 663], [994, 662]],
  cherry: [null, null, null, null, [201, 682], [595, 680], [1012, 671]],
  ginkgo: [null, null, null, null, [210, 648], [608, 638], [977, 663]],
  maple: [null, null, null, null, [218, 666], [602, 672], [998, 669]],
  willow: [null, null, null, null, [199, 691], [583, 690], [940, 661]],
  plum: [null, null, null, null, [208, 687], [587, 674], [994, 654]],
  citrus: [null, null, null, null, [205, 679], [588, 661], [1001, 649]],
};

export function forestBranchAnchor(species: TreeStyleId, progress: number, x: number, y: number) {
  const frame = windowTreeFrame(species, progress), point = TREE_BRANCHES[species][frame.column];
  if (!point) return null;
  // Match ForestTreeArt exactly: the displayed root is always (x, y + 4).
  const size = 108, [cropX, cropY, width, height] = frame.sprite.crop;
  const localX = (point[0] - cropX) / width, localY = (point[1] - cropY) / height;
  return { x: x - size / 2 + (frame.left + frame.width * localX) * size, y: y - size * .94 + 4 + (frame.top + frame.height * localY) * size, depth: y + 4.1 };
}
