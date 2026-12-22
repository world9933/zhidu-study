import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const ts = require("typescript");
const modules = new Map();

// Load the actual TypeScript modules in memory; do not emit or alter source files.
function load(relative) {
  const filename = path.resolve(projectRoot, relative);
  if (filename.endsWith(".json")) return JSON.parse(fs.readFileSync(filename, "utf8"));
  if (modules.has(filename)) return modules.get(filename).exports;
  const moduleBox = { exports: {} };
  modules.set(filename, moduleBox);
  const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const fromFile = createRequire(filename);
  const localRequire = specifier => {
    if (!specifier.startsWith(".")) return fromFile(specifier);
    let resolved = path.resolve(path.dirname(filename), specifier);
    if (!path.extname(resolved)) resolved += ".ts";
    return load(resolved);
  };
  new Function("require", "module", "exports", code)(localRequire, moduleBox, moduleBox.exports);
  return moduleBox.exports;
}

function loadSharp() {
  try { return require("sharp"); } catch { /* pnpm keeps this transitive dependency beside Next. */ }
  const nextRequire = createRequire(require.resolve("next/package.json"));
  try { return nextRequire("sharp"); } catch { /* Fall through to the pnpm store. */ }
  const store = path.join(projectRoot, "node_modules", ".pnpm");
  const folder = fs.readdirSync(store).find(name => name.startsWith("sharp@"));
  if (!folder) throw new Error("Install project dependencies before running resident asset checks (sharp is required).");
  return require(path.join(store, folder, "node_modules", "sharp"));
}

const sharp = loadSharp();
const { RESIDENT_IDS } = load("lib/forest-residents.ts");
const { TREE_STYLE_IDS } = load("lib/notebook.ts");
const { ResidentMotionController, residentScenePose } = load("lib/resident-motion.ts");
const { RESIDENT_ASSETS, forestBranchAnchor } = load("lib/resident-assets.ts");
const { windowTreeFrame, RAIN_WINDOW_SPECIES_ASSETS } = load("lib/rain-window-art.ts");
const ids = [...RESIDENT_IDS];
assert.deepEqual(ids, ["butterfly", "bird", "rabbit", "squirrel", "fox"]);

const anchor = { x: 22, y: 51, flightX: 25, flightY: -66, rootDirection: -1, branch: { x: 10, y: 30, depth: 79.1 } };
const playback = { id: "bird", moving: true, phase: 0, direction: 1, frame: 0, nextFrame: 1, mix: .5, opacity: 1 };
let assertions = 0;

function validSnapshot(snapshot, ordinary = true) {
  assert(snapshot.residents.length <= 5);
  assert.equal(new Set(snapshot.residents.map(item => item.id)).size, snapshot.residents.length);
  assert(snapshot.residents.filter(item => item.moving).length <= (ordinary ? 2 : 5));
  assert(snapshot.residents.filter(item => residentScenePose(item, anchor).moving).length <= (ordinary ? 2 : 5));
  for (const item of snapshot.residents) {
    assert(ids.includes(item.id));
    assert(item.phase >= 0 && item.phase <= 1);
    assert(item.opacity >= 0 && item.opacity <= 1);
    assert(item.mix >= 0 && item.mix <= 1);
    assert(Number.isInteger(item.frame) && item.frame >= 0 && item.frame < 4);
    assert(Number.isInteger(item.nextFrame) && item.nextFrame >= 0 && item.nextFrame < 4);
  }
  assertions++;
}

function seededRandom(seed) {
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
}

// Simulate thirty minutes without sleeping or interfering with browser soak tests.
for (const seed of [1, 728]) {
  const machine = new ResidentMotionController(0, seededRandom(seed));
  machine.configure(ids, true, 0);
  assert.equal(machine.tick(0).residents.length, 3, "Loaded records must not replay arrivals or summon a rare fox.");
  const observed = new Set();
  for (let now = 0; now <= 30 * 60 * 1000; now += 100) {
    const snapshot = machine.tick(now);
    validSnapshot(snapshot);
    for (const item of snapshot.residents) if (item.moving) observed.add(item.id);
    assert(machine.activities.size <= 2 && machine.nextAt.size <= 5 && machine.presentUntil.size <= 5, "Schedules must remain bounded during a long session.");
    for (const [id, activity] of machine.activities) {
      assert(activity.duration >= (id === "fox" ? 8000 : 4000));
      assert(activity.duration <= (id === "fox" ? 12000 : 6000));
    }
  }
  assert.equal(observed.size, 5, "Every unlocked species must receive an ordinary activity, including the rare fox.");
  machine.dispose();
}

// Check interval and visit duration boundaries using both ends of the random range.
for (const random of [0, .5, 1]) {
  const machine = new ResidentMotionController(0, () => random);
  machine.configure(ids, true, 1000);
  for (const [id, at] of machine.nextAt) assert(at >= 1000 + (id === "fox" ? 120000 : 30000) && at <= 1000 + (id === "fox" ? 240000 : 60000));
  assert(machine.accept({ sequence: 1, unlocked: ids, complete: false }, 1000));
  const initial = machine.tick(1100);
  assert.equal(initial.residents.length, 5);
  assert.equal(initial.residents.filter(item => item.moving).length, 2);
  assert(initial.residents.find(item => item.id === "fox").moving, "The first fox unlock must appear immediately.");
  const foxDuration = machine.activities.get("fox").duration;
  assert(foxDuration >= 8000 && foxDuration <= 12000);
  assert(machine.tick(1000 + foxDuration - 1).residents.some(item => item.id === "fox"));
  assert(!machine.tick(1000 + foxDuration).residents.some(item => item.id === "fox"));
  assert(!machine.accept({ sequence: 1, unlocked: ids, complete: false }, 15000), "Consumed unlock events cannot replay.");
  machine.dispose();
}

const celebration = new ResidentMotionController(0, () => .5);
celebration.configure(ids, true, 0);
assert(celebration.accept({ sequence: 1, unlocked: ids, complete: true }, 0));
validSnapshot(celebration.tick(1), false);
assert.equal(celebration.tick(1).residents.filter(item => item.moving).length, 5);
assert(celebration.tick(3999).celebrating);
assert(!celebration.tick(4000).celebrating, "Completion celebration must end at four seconds.");
assert(!celebration.tick(4000).residents.some(item => item.moving));
assert(!celebration.accept({ sequence: 1, unlocked: ids, complete: true }, 4100));

// Hidden/disabled scenes consume events, discard current work, and schedule afresh.
celebration.accept({ sequence: 2, unlocked: [], complete: true }, 5000);
celebration.configure(ids, false, 5500);
assert.equal(celebration.nextWakeAt(5500), Infinity);
assert.equal(celebration.activities.size + celebration.nextAt.size + celebration.presentUntil.size, 0);
assert.equal(celebration.tick(5500).residents.length, 5, "Reduced motion retains static unlocked residents.");
assert(!celebration.tick(5500).residents.some(item => item.moving));
assert(!celebration.accept({ sequence: 3, unlocked: ids, complete: true }, 6000));
celebration.configure(ids, true, 1800000);
assert(!celebration.tick(1800000).celebrating);
assert(!celebration.tick(1800000).residents.some(item => item.moving), "Returning after a long hidden period must not drain a backlog.");
assert(celebration.nextWakeAt(1800000) >= 1830000);
assert(!celebration.accept({ sequence: 3, unlocked: ids, complete: true }, 1800001));
celebration.accept({ sequence: 4, unlocked: [], complete: true }, 1801000);
celebration.cancel(1801500);
assert(!celebration.tick(1801501).celebrating);
assert(!celebration.accept({ sequence: 4, unlocked: [], complete: true }, 1801502));
celebration.configure([], true, 1801600);
assert.equal(celebration.tick(1801600).residents.length, 0);
celebration.dispose();
assert.equal(celebration.nextWakeAt(1801600), Infinity);
assert.equal(celebration.activities.size + celebration.nextAt.size + celebration.presentUntil.size, 0);
const remount = new ResidentMotionController(4, () => .5);
remount.configure(ids, true, 1801700);
assert(!remount.accept({ sequence: 4, unlocked: ids, complete: true }, 1801700), "A new forest visit must seed the consumed sequence and remain quiet.");
assert(!remount.tick(1801700).residents.some(item => item.moving));
remount.dispose();

for (const phase of [0, .12, .27, .73, .9, .99]) {
  const pose = residentScenePose({ ...playback, phase }, anchor);
  assert.equal(pose.behavior, "fly"); assert.equal(pose.layer, "air");
  assert(pose.frame < 2 && pose.nextFrame < 2, "Standing poses cannot be played in flight.");
}
for (const phase of [.28, .4, .6, .72]) {
  const pose = residentScenePose({ ...playback, phase }, anchor);
  assert.equal(pose.behavior, "perch"); assert.equal(pose.layer, "ground"); assert.equal(pose.moving, false);
  assert.equal(pose.frame, 2); assert.equal(pose.x, 10); assert.equal(pose.y, 30); assert.equal(pose.depth, 79.1);
}
for (const phase of [0, .5, .99]) assert.equal(residentScenePose({ ...playback, phase }, { ...anchor, branch: undefined }).behavior, "fly");
for (const phase of [.13, .85]) {
  const pose = residentScenePose({ ...playback, id: "squirrel", phase }, anchor);
  assert.equal(pose.behavior, "jump"); assert(pose.y < anchor.y - 4.9); assert.equal(pose.depth, anchor.y);
}
const collection = residentScenePose({ ...playback, id: "squirrel", phase: .5 }, anchor);
assert.equal(collection.behavior, "collect"); assert.equal(collection.frame, 2); assert.equal(collection.moving, false);
assert.equal(collection.x, 15); assert.equal(collection.y, 51);

let verifiedBranches = 0;
for (const species of TREE_STYLE_IDS) {
  const { data, info } = await sharp(path.join(projectRoot, "public", RAIN_WINDOW_SPECIES_ASSETS[species])).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (const progress of [0, 1, 20, 45]) assert.equal(forestBranchAnchor(species, progress, 97, 80), null);
  for (const progress of [70, 90, 100]) {
    const branch = forestBranchAnchor(species, progress, 97, 80), frame = windowTreeFrame(species, progress);
    assert(branch && branch.y < 84 && branch.depth > 84);
    const [cropX, cropY, cropWidth, cropHeight] = frame.sprite.crop;
    const displayX = 97 - 108 / 2 + frame.left * 108, displayY = 80 - 108 * .94 + 4 + frame.top * 108;
    const sourceX = Math.round(cropX + (branch.x - displayX) / (frame.width * 108) * cropWidth);
    const sourceY = Math.round(cropY + (branch.y - displayY) / (frame.height * 108) * cropHeight);
    assert(sourceX >= cropX && sourceX < cropX + cropWidth && sourceY >= cropY && sourceY < cropY + cropHeight);
    assert(data[(sourceY * info.width + sourceX) * info.channels + 3] >= 210, `${species} ${progress}% perch must contact an actual opaque branch.`);
    verifiedBranches++;
  }
}
assert.equal(verifiedBranches, 24);

for (const id of ids) {
  const asset = RESIDENT_ASSETS[id];
  assert.equal(asset.cell, 512); assert.equal(asset.columns, 2); assert.equal(asset.frames, 4);
  const filename = path.join(projectRoot, "public", asset.src);
  const metadata = await sharp(filename).metadata();
  assert(metadata.hasAlpha); assert.equal(metadata.width, 1024); assert.equal(metadata.height, 1024);
  const { data, info } = await sharp(filename).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let pose = 0; pose < 4; pose++) {
    const left = pose % 2 * 512, top = Math.floor(pose / 2) * 512;
    let opaque = 0, bottom = -1;
    for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) if (data[((top + y) * info.width + left + x) * info.channels + 3] >= 16) { opaque++; bottom = y; }
    assert(opaque > 1000, `${id} pose ${pose} must contain painted artwork.`);
    assert(Math.abs(bottom - asset.anchor[1] * asset.cell) <= 3, `${id} pose ${pose} must preserve the calibrated contact point.`);
  }
}

console.log(`PASS: ${assertions} simulated snapshots; 30-minute bounded scheduling; arrival/fox intervals; exact 4-second celebration; hidden/dispose/remount without backlog; flight/perch and squirrel phases; ${verifiedBranches} opaque branch contacts; five aligned RGBA atlases.`);
