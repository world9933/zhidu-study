import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const ts = require("typescript");
const modules = new Map();
function load(relative) {
  const filename = path.resolve(root, relative);
  if (modules.has(filename)) return modules.get(filename).exports;
  const box = { exports: {} };
  modules.set(filename, box);
  const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  new Function("require", "module", "exports", code)(specifier => load(path.relative(root, path.resolve(path.dirname(filename), `${specifier}.ts`))), box, box.exports);
  return box.exports;
}

const { countdownDialArcRatio: ratio, countdownDialPointAngle: pointAngle, countdownDialClickMinutes: click, beginCountdownDialDrag: begin, moveCountdownDialDrag: move } = load("lib/focus-countdown-dial.ts");
let checks = 0;
function check(name, callback) { callback(); checks++; console.log(`PASS ${name}`); }
function close(actual, expected, tolerance = 1e-8) { assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} to be near ${expected}`); }
function point(relativeAngle, radius = 82, size = 210) {
  const angle = (210 + relativeAngle) * Math.PI / 180;
  return [(105 + Math.sin(angle) * radius) * size / 210, (105 - Math.cos(angle) * radius) * size / 210, size];
}

check("fixed 120-minute scale keeps 45 minutes at 37.5% before and after start", () => {
  assert.equal(ratio(45 * 60_000), .375);
  close(ratio(45 * 60_000 - 1000), 2699 / 7200);
  assert.equal(ratio(30 * 60_000), .25);
  assert.equal(ratio(119 * 60_000 + 57_000), 7197 / 7200);
  assert.equal(ratio(27 * 60_000), 27 / 120);
});
check("finished and invalid values never draw negative or overflowing arcs", () => {
  assert.equal(ratio(0), 0); assert.equal(ratio(-1), 0); assert.equal(ratio(121 * 60_000), 1);
  assert.equal(ratio(Number.NaN), 0); assert.equal(ratio(1000, 0), 0);
});
check("click scale follows 0/30/60/90/120 with 5-minute minimum", () => {
  assert.deepEqual([0, 75, 150, 225, 300].map(click), [5, 30, 60, 90, 120]);
  assert.equal(click(112.5), 45);
});
check("5-minute snapping rounds exact midpoints upward", () => {
  assert.equal(click(7.49 / 120 * 300), 5);
  assert.equal(click(7.5 / 120 * 300), 10);
  assert.equal(click(27.49 / 120 * 300), 25);
  assert.equal(click(27.5 / 120 * 300), 30);
  assert.equal(click(117.5 / 120 * 300), 120);
});
check("bottom gap clicks leave the current setting untouched", () => {
  for (const angle of [300.01, 315, 330, 345, 359.99, -1, Number.NaN]) {
    assert.equal(click(angle), null); assert.equal(begin(angle), null);
  }
});
check("ring hit detection ignores center and empty square corners at all responsive sizes", () => {
  for (const size of [104, 128, 144, 156, 200]) {
    for (const angle of [0, 75, 150, 225, 300]) close(pointAngle(...point(angle, 82, size), true), angle);
    assert.equal(pointAngle(size / 2, size / 2, size, true), null);
    assert.equal(pointAngle(...point(150, 40, size), true), null);
    assert.equal(pointAngle(...point(150, 130, size), true), null);
    assert.equal(pointAngle(0, 0, size, true), null);
  }
});
check("captured drag accepts movement outside the ring but keeps the center dead zone", () => {
  close(pointAngle(...point(175, 180), false), 175);
  assert.equal(pointAngle(...point(175, 10), false), null);
  assert.equal(pointAngle(Number.NaN, 40, 210), null);
});
check("dragging clockwise across the full gap remains at maximum instead of wrapping to minimum", () => {
  let drag = begin(280);
  for (const angle of [290, 300, 310, 330, 350, 359, 0, 10, 30, 60]) {
    const next = move(drag, angle); drag = next.state;
    if (angle >= 300 || angle <= 60) assert.equal(next.minutes, 120, `gap angle ${angle}`);
  }
  const reverse = move(drag, 35);
  assert.equal(reverse.minutes, 110, "reversing from the boundary responds without accumulated overscroll");
});
check("dragging counterclockwise across the full gap remains at minimum instead of wrapping to maximum", () => {
  let drag = begin(12.5);
  for (const angle of [5, 0, 359, 350, 330, 310, 300, 280, 250]) {
    const next = move(drag, angle); drag = next.state;
    assert.equal(next.minutes, 5, `gap angle ${angle}`);
  }
  const reverse = move(drag, 275);
  assert.equal(reverse.minutes, 10);
});
check("every drag update remains bounded and quantized through repeated revolutions", () => {
  let drag = begin(150);
  for (let index = 0; index < 5000; index++) {
    const angle = ((index * 17.3) % 360 + 360) % 360;
    const next = move(drag, angle); drag = next.state;
    assert.ok(drag.continuousAngle >= 0 && drag.continuousAngle <= 300);
    assert.ok(next.minutes >= 5 && next.minutes <= 120);
    assert.equal(next.minutes % 5, 0);
  }
});
console.log(`PASS ${checks} countdown dial scenarios`);
