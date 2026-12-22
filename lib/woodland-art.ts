export const WOODLAND_ASSETS = {
  grounds: ["/forest/woodland/ground-0.webp", "/forest/woodland/ground-1.webp", "/forest/woodland/ground-2.webp"],
  edgeLeft: "/forest/woodland/edge-left.webp",
  edgeRight: "/forest/woodland/edge-right.webp",
  rootBed: "/forest/woodland/root-bed.webp",
  background: "/forest/woodland/background.webp",
} as const;

// Stable variations avoid flicker when progress, selection or the camera changes.
export function woodlandVariant(key: string) {
  let seed = 2166136261;
  for (const character of key) seed = Math.imul(seed ^ character.charCodeAt(0), 16777619);
  const value = seed >>> 0;
  return {
    ground: value % 3,
  };
}

// Each transparent crop is one 96 x 50 logical diamond. Sparse grass stays
// within its own cell, so adjacent tiles never double their decorations.
export const WOODLAND_GROUND_FRAMES = [
  { width: 96, height: 50, anchorX: 48, anchorY: 25 },
  { width: 96, height: 50, anchorX: 48, anchorY: 25 },
  { width: 96, height: 50, anchorX: 48, anchorY: 25 },
] as const;

// Normalize the original sidewall's endpoints to one 48 × 25 cell edge.
// Core soil stays about 14 units deep; its grass fringe can cross the edge.
export function woodlandEdgeTransform(side: "left" | "right", x: number, y: number) {
  const start = side === "left" ? [100, 225] : [150, 718];
  const delta = side === "left" ? [1320, 519] : [1230, -528];
  const a = 48 / delta[0], d = .065;
  const b = ((side === "left" ? 25 : -25) - d * delta[1]) / delta[0];
  const edgeX = side === "left" ? x - 48 : x;
  const edgeY = side === "left" ? y : y + 25;
  return `matrix(${a} ${b} 0 ${d} ${edgeX - a * start[0]} ${edgeY - b * start[0] - d * start[1]})`;
}
