import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const ts = require("typescript");
let activeHarness;
const hooks = {
  useRef(value) { const h = activeHarness, index = h.cursor++; return h.slots[index] ??= { current: value }; },
  useState(value) {
    const h = activeHarness, index = h.cursor++;
    const slot = h.slots[index] ??= { value: typeof value === "function" ? value() : value };
    return [slot.value, next => { const result = typeof next === "function" ? next(slot.value) : next; if (!Object.is(slot.value, result)) { slot.value = result; h.dirty = true; } }];
  },
  useEffect(effect, dependencies) {
    const h = activeHarness, index = h.cursor++, previous = h.slots[index];
    if (!previous || dependencies.some((item, i) => !Object.is(item, previous.dependencies[i]))) {
      const slot = { dependencies, cleanup: previous?.cleanup };
      h.slots[index] = slot;
      h.effects.push(() => { slot.cleanup?.(); slot.cleanup = effect(); });
    }
  },
};

let environment;
class FakeSound {
  constructor() { this.armed = false; this.disposed = false; environment.sounds.push(this); }
  async arm() { this.armed = true; environment.arms++; return true; }
  play(kind, volume) { if (!this.armed || this.disposed) return false; environment.plays.push({ kind, volume }); return true; }
  stop() { environment.stops++; }
  dispose() { this.disposed = true; environment.disposals++; }
}
const toast = {
  success(message, options) { environment.toasts.push({ message, ...options }); },
  dismiss(id) { environment.dismissals.push(id); },
};
const modules = new Map();
function load(relative) {
  const filename = path.resolve(root, relative);
  if (modules.has(filename)) return modules.get(filename).exports;
  const box = { exports: {} };
  modules.set(filename, box);
  const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const fromFile = createRequire(filename);
  const localRequire = specifier => {
    if (specifier === "react") return hooks;
    if (specifier === "sonner") return { toast };
    if (specifier === "@/lib/progress-sound") return { ProgressSound: FakeSound };
    if (specifier.startsWith("@/")) return load(`${specifier.slice(2)}.ts`);
    if (specifier.startsWith(".")) return load(path.relative(root, path.resolve(path.dirname(filename), `${specifier}.ts`)));
    return fromFile(specifier);
  };
  new Function("require", "module", "exports", code)(localRequire, box, box.exports);
  return box.exports;
}

const logic = load("lib/focus-countdown.ts");
const { useFocusCountdown } = load("app/use-focus-countdown.ts");
const { createFocusCountdownState: initial, transitionFocusCountdown: transition, finishFocusCountdownIfDue: finish, focusCountdownRemainingSeconds: seconds, parseFocusCountdownState: parse, focusCountdownStorageKey: key } = logic;
const epoch = Date.UTC(2026, 9, 20, 8);
const legacyInitial = (minutes, soundEnabled = true) => ({ version: 1, status: "idle", durationMinutes: minutes, remainingMs: minutes * 60000, endAt: null, runId: null, soundEnabled });
let checks = 0;
async function check(name, callback) { await callback(); checks++; console.log(`PASS ${name}`); }

function surface() {
  const listeners = new Map();
  return {
    hidden: false,
    addEventListener(type, callback) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(callback); },
    removeEventListener(type, callback) { listeners.get(type)?.delete(callback); },
    dispatch(type, extra = {}) { for (const callback of [...(listeners.get(type) ?? [])]) callback({ type, ...extra }); },
    listenerCount() { return [...listeners.values()].reduce((count, group) => count + group.size, 0); },
  };
}

class Harness {
  constructor(scope) { this.scope = scope; this.slots = []; this.effects = []; this.dirty = false; this.render(); }
  render() {
    do {
      // eslint-disable-next-line @typescript-eslint/no-this-alias -- The isolated React double needs its current renderer.
      this.dirty = false; this.cursor = 0; activeHarness = this;
      // eslint-disable-next-line react-hooks/rules-of-hooks -- This test renderer intentionally executes the actual hook with isolated React primitives.
      try { this.value = useFocusCountdown(this.scope); } finally { activeHarness = null; }
      for (const effect of this.effects.splice(0)) effect();
    } while (this.dirty);
    return this.value;
  }
  destroy() { for (const slot of this.slots) slot?.cleanup?.(); }
}

function browser({ locks = true, denied = false } = {}) {
  const originalNow = Date.now, descriptors = new Map();
  const data = new Map(), intervals = new Map(), lockQueue = new Map();
  const win = surface(), doc = surface();
  let time = epoch, sequence = 0, storageDenied = denied;
  const env = { sounds: [], arms: 0, plays: [], stops: 0, disposals: 0, toasts: [], dismissals: [], reads: 0, writes: 0, data, win, doc };
  environment = env;
  const storage = {
    getItem(name) { env.reads++; if (storageDenied) throw Error("denied"); return data.get(name) ?? null; },
    setItem(name, value) { env.writes++; if (storageDenied) throw Error("denied"); data.set(name, value); },
  };
  win.setInterval = callback => { const id = ++sequence; intervals.set(id, callback); return id; };
  win.clearInterval = id => intervals.delete(id);
  const navigator = locks ? { locks: { request(name, callback) { const pending = (lockQueue.get(name) ?? Promise.resolve()).then(callback); lockQueue.set(name, pending.catch(() => {})); return pending; } } } : {};
  for (const [name, value] of Object.entries({ window: win, document: doc, localStorage: storage, navigator })) {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  Date.now = () => time;
  return {
    ...env,
    get now() { return time; },
    get counts() { return env; },
    denyStorage() { storageDenied = true; },
    elapse(milliseconds) { time += milliseconds; },
    holdLock(scope) { let release; const barrier = new Promise(resolve => { release = resolve; }); const lockName = `${key(scope)}:write`; lockQueue.set(lockName, (lockQueue.get(lockName) ?? Promise.resolve()).then(() => barrier)); return () => release(); },
    async flush(...harnesses) { for (let i = 0; i < 30; i++) { await Promise.resolve(); for (const harness of harnesses) if (harness.dirty) harness.render(); } },
    async tick(index, ...harnesses) { [...intervals.values()][index]?.(); await this.flush(...harnesses); },
    async advance(milliseconds, ...harnesses) { time += milliseconds; for (const callback of [...intervals.values()]) callback(); await this.flush(...harnesses); },
    async external(scope, state, ...harnesses) { const storageKey = key(scope); if (state === null) data.delete(storageKey); else data.set(storageKey, JSON.stringify(state)); win.dispatch("storage", { key: storageKey }); await this.flush(...harnesses); },
    async restore() {
      await this.flush();
      assert.equal(intervals.size, 0, "all timer intervals must be cleaned up");
      assert.equal(win.listenerCount() + doc.listenerCount(), 0, "all browser listeners must be cleaned up");
      Date.now = originalNow;
      for (const [name, descriptor] of descriptors) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
    },
  };
}

await check("时长规范、电子钟格式与损坏记录防护", () => {
  assert.equal(initial().durationMinutes, 25);
  assert.equal(initial(-3).durationMinutes, 5);
  assert.equal(initial(180).durationMinutes, 120);
  assert.equal(initial(24.6).durationMinutes, 25);
  assert.equal(initial(NaN).durationMinutes, 25);
  assert.equal(logic.MIN_FOCUS_MINUTES, 5);
  assert.equal(logic.FOCUS_MINUTE_STEP, 5);
  for (const [input, expected] of [[1, 5], [5, 5], [7.49, 5], [7.5, 10], [27, 25], [27.5, 30], [117.5, 120], [125, 120]]) assert.equal(logic.normalizeFocusMinutes(input), expected);
  assert.equal(logic.formatFocusCountdown(7200), "02:00:00");
  assert.equal(logic.formatFocusCountdown(-1), "00:00:00");
  assert.equal(parse("not json"), null);
  assert.equal(parse(JSON.stringify({ ...initial(), durationMinutes: 121 })), null);
  assert.equal(parse(JSON.stringify({ ...initial(), status: "running", endAt: epoch + 60000, runId: null })), null);
  assert.equal(parse(JSON.stringify({ ...initial(), status: "paused", remainingMs: 0, runId: "invalid" })), null);
  assert.deepEqual(parse(JSON.stringify(initial())), initial());
});

await check("截止时间按真实时间计算并保留暂停的毫秒精度", () => {
  const running = transition(legacyInitial(1), { type: "start", runId: "round-1" }, epoch);
  assert.equal(seconds(running, epoch + 1), 60);
  assert.equal(seconds(running, epoch + 1001), 59);
  const paused = transition(running, { type: "pause" }, epoch + 1250);
  assert.equal(paused.remainingMs, 58750);
  assert.equal(seconds(paused, epoch + 3600000), 59);
  const resumed = transition(paused, { type: "resume" }, epoch + 5000);
  assert.equal(resumed.endAt, epoch + 63750);
  assert.equal(resumed.runId, "round-1");
  assert.equal(finish(resumed, epoch + 63749), resumed);
  const finished = finish(resumed, epoch + 63750);
  assert.equal(finished.status, "finished");
  assert.equal(seconds(finished, epoch + 10 ** 9), 0);
  assert.equal(finish(finished, epoch + 10 ** 9), finished);
  assert.equal(running.status, "running", "transitions must not mutate prior snapshots");
});

await check("新时长与重置等待手动开始，声音偏好和本轮标识正确", () => {
  const running = transition(transition(initial(25, false), { type: "start", runId: "one" }, epoch), { type: "pause" }, epoch + 5000);
  assert.equal(transition(running, { type: "duration", minutes: 45 }, epoch), running);
  assert.deepEqual(transition(running, { type: "reset" }, epoch), initial(25, false));
  const next = transition(finish(transition(legacyInitial(1), { type: "start", runId: "one" }, epoch), epoch + 60000), { type: "start", runId: "two" }, epoch + 65000);
  assert.equal(next.runId, "two"); assert.equal(seconds(next, epoch + 65000), 60);
  assert.equal(key(), undefined);
  assert.notEqual(key("cloud:alice"), key("cloud:bob"));
  assert.notEqual(key("cloud:alice"), key("local:alice"));
});

await check("历史 1–120 整分钟的四种状态保持原值，仅主动调时使用五分钟档", () => {
  for (const minutes of [1, 4, 27, 119, 120]) {
    const idle = legacyInitial(minutes, false);
    const running = transition(idle, { type: "start", runId: `legacy-${minutes}` }, epoch);
    const paused = transition(running, { type: "pause" }, epoch + 1234);
    const finished = finish(running, epoch + minutes * 60000);
    for (const snapshot of [idle, running, paused, finished]) {
      assert.deepEqual(parse(JSON.stringify(snapshot)), snapshot, `restore ${minutes} minute ${snapshot.status}`);
      const reset = transition(snapshot, { type: "reset" }, epoch + 5000);
      assert.deepEqual(reset, idle, `reset preserves ${minutes} minute ${snapshot.status}`);
      if (snapshot.status !== "idle") assert.equal(transition(snapshot, { type: "duration", minutes: 45 }, epoch), snapshot);
    }
    const restarted = transition(finished, { type: "start", runId: "again" }, epoch + 9000000);
    assert.equal(restarted.durationMinutes, minutes);
    assert.equal(restarted.remainingMs, minutes * 60000);
    assert.deepEqual(transition(idle, { type: "duration", minutes: 27.5 }, epoch), initial(30, false));
  }
  const pauseAt119m57s = transition(transition(legacyInitial(120), { type: "start", runId: "two-hours" }, epoch), { type: "pause" }, epoch + 3000);
  assert.equal(pauseAt119m57s.remainingMs, 7197000);
  assert.deepEqual(parse(JSON.stringify(pauseAt119m57s)), pauseAt119m57s);
});

await check("hook 圆盘毫秒与 ceil 秒读数来自同一快照，量程固定 120 分钟", async () => {
  const b = browser(), h = new Harness("cloud:scale");
  try {
    await b.flush(h); h.value.setDuration(45); await b.flush(h);
    assert.equal(h.value.remainingMs / (h.value.scaleMaxMinutes * 60000), 0.375);
    h.value.start(); await b.flush(h);
    assert.equal(h.value.remainingMs / (h.value.scaleMaxMinutes * 60000), 0.375, "starting must not fill the dial");
    await b.advance(250, h);
    assert.equal(h.value.remainingMs, 2699750);
    assert.equal(h.value.remainingSeconds, Math.ceil(h.value.remainingMs / 1000));
    assert.equal(h.value.remainingSeconds, 2700);
    await b.advance(750, h); assert.equal(h.value.remainingSeconds, 2699);
    await b.advance(899000, h);
    assert.equal(h.value.remainingMs, 1800000);
    assert.equal(h.value.remainingMs / (h.value.scaleMaxMinutes * 60000), 0.25);
    h.value.pause(); await b.flush(h);
    const frozen = h.value.remainingMs;
    await b.advance(60000, h); assert.equal(h.value.remainingMs, frozen);
  } finally { h.destroy(); await b.restore(); }
});

await check("hook 历史 27 分钟恢复、暂停与重置不量化，主动设时才吸附", async () => {
  for (const status of ["idle", "running", "paused", "finished"]) {
    const b = browser(), scope = `cloud:legacy-${status}`;
    const idle = legacyInitial(27, false), running = transition(idle, { type: "start", runId: "legacy-27" }, b.now);
    const snapshot = status === "idle" ? idle : status === "running" ? running : status === "paused" ? transition(running, { type: "pause" }, b.now + 1234) : finish(running, b.now + 27 * 60000);
    b.data.set(key(scope), JSON.stringify(snapshot));
    const h = new Harness(scope);
    try {
      await b.flush(h);
      assert.equal(h.value.durationMinutes, 27); assert.equal(h.value.status, status);
      assert.equal(h.value.remainingMs, snapshot.remainingMs);
      assert.equal(b.counts.writes, 0, "hydration must not rewrite a valid legacy snapshot");
      if (status !== "idle") {
        h.value.setDuration(45); await b.flush(h);
        assert.equal(h.value.durationMinutes, 27); assert.equal(h.value.status, status);
        assert.equal(b.counts.writes, 0);
      }
      h.value.reset(); await b.flush(h);
      assert.equal(h.value.durationMinutes, 27); assert.equal(h.value.remainingMs, 1620000);
      h.value.start(); await b.flush(h); assert.equal(h.value.durationMinutes, 27);
      h.value.reset(); await b.flush(h);
      h.value.setDuration(27.5); await b.flush(h);
      assert.equal(h.value.durationMinutes, 30); assert.equal(h.value.remainingMs, 1800000); assert.equal(h.value.status, "idle");
    } finally { h.destroy(); await b.restore(); }
  }
});

await check("锁内拒绝另一标签刚开始的计时改时，不仅依赖本页按钮禁用", async () => {
  const b = browser(), scope = "cloud:remote-running", h = new Harness(scope);
  try {
    await b.flush(h);
    const remoteRunning = transition(legacyInitial(27), { type: "start", runId: "remote" }, b.now);
    b.data.set(key(scope), JSON.stringify(remoteRunning));
    h.value.setDuration(45); await b.flush(h);
    assert.equal(h.value.status, "running"); assert.equal(h.value.durationMinutes, 27);
    assert.deepEqual(JSON.parse(b.data.get(key(scope))), remoteRunning);
    assert.equal(b.counts.writes, 0);
  } finally { h.destroy(); await b.restore(); }
});

await check("hook 开始、暂停、继续及归零只提示一次，刷新间隔不写存储", async () => {
  const b = browser(), h = new Harness("cloud:alice");
  try {
    await b.flush(h); assert.equal(h.value.ready, true);
    h.value.setDuration(5); h.value.start(); await b.flush(h);
    assert.equal(h.value.status, "running"); assert.equal(b.counts.arms, 1);
    const writes = b.counts.writes;
    await b.advance(1250, h); assert.equal(h.value.remainingSeconds, 299); assert.equal(h.value.remainingMs, 298750); assert.equal(b.counts.writes, writes);
    h.value.pause(); await b.flush(h); assert.equal(h.value.status, "paused");
    await b.advance(200000, h); assert.equal(h.value.remainingSeconds, 299); assert.equal(h.value.remainingMs, 298750);
    h.value.resume(); await b.flush(h); assert.equal(h.value.status, "running");
    await b.advance(298750, h); assert.equal(h.value.status, "finished"); assert.equal(h.value.remainingSeconds, 0); assert.equal(h.value.remainingMs, 0);
    assert.equal(b.toasts.length, 1); assert.equal(b.plays.length, 1); assert.deepEqual(b.plays[0], { kind: "progress", volume: 20 });
    await b.advance(200000, h); b.win.dispatch("focus"); await b.flush(h); assert.equal(b.toasts.length, 1);
  } finally { h.destroy(); await b.restore(); }
});

await check("同一工作空间刷新恢复运行，已过期恢复静默且不会再次补播", async () => {
  const b = browser(); let h = new Harness("cloud:refresh");
  try {
    await b.flush(h); h.value.setDuration(5); h.value.start(); await b.flush(h);
    const endAt = JSON.parse(b.data.get(key("cloud:refresh"))).endAt;
    await b.advance(10000, h); h.destroy();
    h = new Harness("cloud:refresh"); await b.flush(h);
    assert.equal(h.value.status, "running"); assert.equal(h.value.remainingSeconds, 290);
    assert.equal(JSON.parse(b.data.get(key("cloud:refresh"))).endAt, endAt);
    h.destroy(); await b.advance(300000);
    h = new Harness("cloud:refresh"); await b.flush(h);
    assert.equal(h.value.status, "finished"); assert.equal(h.value.remainingSeconds, 0);
    assert.equal(b.toasts.length, 0); assert.equal(b.plays.length, 0);
    await b.advance(60000, h); assert.equal(b.toasts.length, 0);
    assert.equal(JSON.parse(b.data.get(key("cloud:refresh"))).status, "finished");
  } finally { h.destroy(); await b.restore(); }
});

await check("页面恢复可校准被降频的计时，关闭声音仍显示到时文字", async () => {
  const b = browser(), h = new Harness("cloud:visibility");
  try {
    await b.flush(h); h.value.setDuration(5); h.value.start(); h.value.setSoundEnabled(false); await b.flush(h);
    b.doc.hidden = true;
    // Simulate a suspended browser: move the wall clock without interval delivery.
    const saved = JSON.parse(b.data.get(key("cloud:visibility")));
    saved.endAt = b.now - 1;
    b.data.set(key("cloud:visibility"), JSON.stringify(saved));
    b.doc.hidden = false; b.doc.dispatch("visibilitychange"); await b.flush(h);
    assert.equal(h.value.status, "finished"); assert.equal(b.toasts.length, 1); assert.equal(b.plays.length, 0);
    assert.equal(h.value.soundEnabled, false);
  } finally { h.destroy(); await b.restore(); }
});

await check("同一存储空间的两个活动控制器争用归零认领只产生一次提醒", async () => {
  const b = browser(), first = new Harness("cloud:shared"), second = new Harness("cloud:shared");
  try {
    await b.flush(first, second);
    first.value.setDuration(5); first.value.start(); await b.flush(first, second);
    b.win.dispatch("storage", { key: key("cloud:shared") }); await b.flush(first, second);
    assert.equal(second.value.status, "running");
    await b.advance(300000, first, second);
    assert.equal(first.value.status, "finished"); assert.equal(second.value.status, "finished");
    assert.equal(b.toasts.length, 1); assert.equal(b.plays.length, 1);
  } finally { first.destroy(); second.destroy(); await b.restore(); }
});

await check("未解锁音频的标签先完成，已解锁标签收到 finished 后成功补充唯一声音认领", async () => {
  const b = browser(), scope = "cloud:sound-race";
  b.data.set(key(scope), JSON.stringify(transition(legacyInitial(1), { type: "start", runId: "shared-sound" }, b.now)));
  const unarmed = new Harness(scope), armed = new Harness(scope);
  try {
    await b.flush(unarmed, armed);
    armed.value.setSoundEnabled(true); await b.flush(unarmed, armed);
    b.elapse(60000); await b.tick(0, unarmed, armed);
    assert.equal(unarmed.value.status, "finished"); assert.equal(b.toasts.length, 1); assert.equal(b.plays.length, 0);
    assert.equal(b.data.get(`${key(scope)}:sound-claimed`), undefined, "a failed play must not consume the sound claim");
    b.win.dispatch("storage", { key: key(scope) }); await b.flush(unarmed, armed);
    assert.equal(armed.value.status, "finished"); assert.equal(b.plays.length, 1);
    assert.equal(b.data.get(`${key(scope)}:sound-claimed`), "shared-sound");
    await b.advance(5000, unarmed, armed); b.win.dispatch("focus"); await b.flush(unarmed, armed);
    assert.equal(b.plays.length, 1); assert.equal(b.toasts.length, 1);
  } finally { unarmed.destroy(); armed.destroy(); await b.restore(); }
});

await check("刷新恢复后进入页面的鼠标和键盘手势解锁独立提示音，不改变截止时间", async () => {
  const b = browser(), scope = "cloud:gesture";
  const running = transition(legacyInitial(1), { type: "start", runId: "restored-live" }, b.now);
  b.data.set(key(scope), JSON.stringify(running));
  const h = new Harness(scope);
  try {
    await b.flush(h); assert.equal(b.counts.arms, 0);
    b.doc.dispatch("pointerdown"); b.doc.dispatch("keydown"); await b.flush(h);
    assert.equal(b.counts.arms, 2); assert.equal(JSON.parse(b.data.get(key(scope))).endAt, running.endAt);
    await b.advance(60000, h); assert.equal(b.plays.length, 1);
  } finally { h.destroy(); await b.restore(); }
});

await check("结束前不足一秒可暂停，截止后暂停归零提醒一次", async () => {
  const b = browser(), h = new Harness("cloud:edge");
  try {
    await b.flush(h); h.value.setDuration(5); h.value.start(); await b.flush(h);
    b.elapse(299900); h.value.pause(); await b.flush(h);
    assert.equal(h.value.status, "paused"); assert.equal(h.value.remainingSeconds, 1); assert.equal(b.toasts.length, 0);
    h.value.resume(); await b.flush(h); b.elapse(101); h.value.pause(); await b.flush(h);
    assert.equal(h.value.status, "finished"); assert.equal(b.toasts.length, 1); assert.equal(b.plays.length, 1);
    await b.advance(1000, h); assert.equal(b.toasts.length, 1);
  } finally { h.destroy(); await b.restore(); }
});

await check("等待跨标签锁的旧账号命令在 scope 切换后不得写入或提醒", async () => {
  const b = browser(), h = new Harness("cloud:old"); let release;
  try {
    await b.flush(h); release = b.holdLock("cloud:old"); h.value.start();
    h.scope = "cloud:new"; h.render(); await b.flush(h);
    assert.equal(h.value.status, "idle"); assert.equal(h.value.ready, true);
    release(); await b.flush(h);
    assert.equal(b.data.has(key("cloud:old")), false); assert.equal(b.data.has(key("cloud:new")), false);
    assert.equal(h.value.status, "idle"); assert.equal(b.toasts.length, 0);
  } finally { release?.(); h.destroy(); await b.restore(); }
});

await check("外部暂停和删除存储同步，账号切换清理旧声音并隔离状态", async () => {
  const b = browser(), h = new Harness("cloud:alice");
  try {
    await b.flush(h); h.value.setDuration(45); h.value.start(); await b.flush(h);
    const running = JSON.parse(b.data.get(key("cloud:alice")));
    const paused = transition(running, { type: "pause" }, b.now + 1200);
    await b.external("cloud:alice", paused, h); assert.equal(h.value.status, "paused");
    h.scope = "cloud:bob"; h.render(); assert.equal(h.value.ready, false); await b.flush(h);
    assert.equal(h.value.durationMinutes, 25); assert.equal(h.value.status, "idle"); assert.equal(b.counts.disposals, 1);
    h.value.setDuration(15); await b.flush(h);
    h.scope = "cloud:alice"; h.render(); await b.flush(h);
    assert.equal(h.value.status, "paused"); assert.equal(h.value.durationMinutes, 45);
    await b.external("cloud:alice", null, h); assert.equal(h.value.status, "idle"); assert.equal(h.value.durationMinutes, 25);
  } finally { h.destroy(); await b.restore(); }
});

await check("没有 scope 时只用内存，存储被禁用时计时和提示仍工作", async () => {
  for (const scope of [undefined, "cloud:denied"]) {
    const b = browser({ locks: false, denied: true }), h = new Harness(scope);
    try {
      await b.flush(h); h.value.setDuration(5); h.value.start(); await b.flush(h);
      await b.advance(300000, h); assert.equal(h.value.status, "finished"); assert.equal(b.toasts.length, 1);
      await b.advance(60000, h); assert.equal(b.toasts.length, 1);
      if (scope === undefined) { assert.equal(b.counts.reads, 0); assert.equal(b.counts.writes, 0); }
    } finally { h.destroy(); await b.restore(); }
  }
});

console.log(`PASS ${checks} focus countdown scenarios (actual logic and hook; browser/audio are isolated doubles)`);
