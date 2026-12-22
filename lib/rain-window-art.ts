import type { TreeStyleId } from "./notebook";
import generatedCrops from "./tree-growth-crops.json";

export const RAIN_WINDOW_ASSETS = { room: "/forest/rain-window/room-desk.webp" } as const;
export const RAIN_WINDOW_SPECIES_ASSETS = {
  broadleaf: "/forest/rain-window/broadleaf.webp", pine: "/forest/rain-window/pine.webp",
  cherry: "/forest/rain-window/cherry.webp", ginkgo: "/forest/rain-window/ginkgo.webp",
  maple: "/forest/rain-window/maple.webp", willow: "/forest/rain-window/willow.webp",
  plum: "/forest/rain-window/plum.webp", citrus: "/forest/rain-window/citrus.webp",
} as const;

// These coordinates belong to the painted plate, not the browser viewport.
export const RAIN_WINDOW_FRAME = { width: 1536, height: 1024, rootX: 770, rootY: 654 };
export const TREE_ATLAS_WIDTH = 1536, TREE_ATLAS_HEIGHT = 768;
export type FocusMotion = "static" | "gentle" | "lively";
export const TREE_MOTION: Record<TreeStyleId, { flex: number; speed: number; ripple: number }> = {
  broadleaf: { flex: .9, speed: .9, ripple: 1 },
  pine: { flex: .38, speed: .65, ripple: .35 },
  cherry: { flex: 1.05, speed: 1.15, ripple: 1.2 },
  ginkgo: { flex: .8, speed: .85, ripple: .8 },
  maple: { flex: 1, speed: .95, ripple: 1.15 },
  willow: { flex: 1.5, speed: .6, ripple: 1.4 },
  plum: { flex: .7, speed: 1.1, ripple: .9 },
  citrus: { flex: .65, speed: .8, ripple: .65 },
};

export type TreeSprite = {
  crop: readonly [number, number, number, number];
  root: readonly [number, number];
};

// Fifty-six independent painted shapes, cropped to their own alpha content.
// Every root is calibrated once and shared by forest, detail and focus.
export const WINDOW_TREE_SPRITES = (Object.keys(generatedCrops) as TreeStyleId[]).reduce((frames, species) => {
  frames[species] = generatedCrops[species].map(({crop, root}): TreeSprite => ({
    crop: [crop[0], crop[1], crop[2], crop[3]], root: [root[0], root[1]],
  }));
  return frames;
}, {} as Record<TreeStyleId, readonly TreeSprite[]>);

export function windowGrowthStage(progress: number) {
  if (progress <= 0) return { column: 0, name: "发芽" };
  if (progress < 20) return { column: 1, name: "小苗" };
  if (progress < 45) return { column: 2, name: "幼苗" };
  if (progress < 70) return { column: 3, name: "幼树" };
  if (progress < 90) return { column: 4, name: "成长树" };
  if (progress < 100) return { column: 5, name: "枝叶渐丰" };
  return { column: 6, name: "已完成" };
}

export function windowTreeFrame(species: TreeStyleId, progress: number) {
  const { column } = windowGrowthStage(progress);
  const atlasWidth = TREE_ATLAS_WIDTH, atlasHeight = TREE_ATLAS_HEIGHT;
  const sprite = WINDOW_TREE_SPRITES[species][column];
  const [x, y, width, height] = sprite.crop;
  const localRoot = [(sprite.root[0] - x) / width, (sprite.root[1] - y) / height] as const;
  // Small increases stay rooted in the pot. Crossing a threshold changes shape.
  const starts = [0, 1, 20, 45, 70, 90, 100], spans = [1, 19, 25, 25, 20, 10, 1];
  const withinStage = Math.max(0, Math.min(1, (progress - starts[column]) / spans[column]));
  // The first frame is visibly tiny, and every root stays at the same soil point.
  const stageHeights = [.085, .225, .405, .61, .745, .82, .92];
  // Fit every stage of a species together, so a broad mature crown cannot
  // make the completed tree shorter than the preceding growth stage.
  const speciesFit = Math.min(1, ...WINDOW_TREE_SPRITES[species].map((frame, index) => {
    const [fx, , fw, fh] = frame.crop;
    const rootFraction = (frame.root[0] - fx) / fw;
    const maximumWidth = Math.min(.475 / rootFraction, .475 / (1 - rootFraction));
    return maximumWidth / (stageHeights[index] * fw / fh);
  }));
  const treeHeight = stageHeights[column] * speciesFit * (column === 0 || column === 6 ? 1 : .92 + withinStage * .08);
  const treeWidth = treeHeight * width / height;
  return {
    sprite, column, localRoot, atlasWidth, atlasHeight,
    asset: RAIN_WINDOW_SPECIES_ASSETS[species],
    width: treeWidth, height: treeHeight,
    left: .5 - localRoot[0] * treeWidth,
    top: .94 - localRoot[1] * treeHeight,
  };
}
