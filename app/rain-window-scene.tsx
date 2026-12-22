"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import type { TreeStyle } from "@/lib/forest";
import type { TreeStyleId } from "@/lib/notebook";
import { RAIN_WINDOW_ASSETS, RAIN_WINDOW_FRAME, TREE_MOTION, windowGrowthStage, windowTreeFrame, type FocusMotion } from "@/lib/rain-window-art";
import { FocusPet } from "./focus-pet";
import type { FocusScope, PetConfirmationEvent } from "@/lib/progress-confirmation";
import { FocusTreeResponse, useFocusGrowthFeedback } from "./focus-growth-feedback";

type SceneProps = {
  species: TreeStyle;
  progress: number;
  title: string;
  motion: FocusMotion;
  panelOpen: boolean;
  onToggleTask: () => void;
  onCloseTask: () => void;
  petScope: FocusScope;
  petEvent: PetConfirmationEvent | null;
  petCancelRevision: number;
};
type TreeFrame = NonNullable<ReturnType<typeof windowTreeFrame>>;
type Raindrop = { x: number; y: number; radius: number; speed: number; age: number; life: number; phase: number; moving: boolean; trace: number; trail: [number, number][] };

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

// The room plate already carries rain. These few small beads add quiet motion
// without a second bitmap layer, dark outlines, or a magnified background.
function createRain(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d");
  if (!context) return null;
  const { width, height } = RAIN_WINDOW_FRAME;
  const beadCount = 28, slidingCount = 4;
  let elapsed = 0;
  const rand = (min: number, max: number) => min + Math.random() * (max - min);
  // Inset from the window frame and lamp. The foreground pot stays dry.
  const inGlass = (x: number, y: number) => x >= 105 && x <= 1185 && y >= 14 && y <= 688 && !(x >= 609 && x <= 929 && y >= 624);
  function reset(drop: Raindrop, initial = false) {
    do {
      drop.x = rand(108, 1180);
      drop.y = initial || !drop.moving ? rand(22, 677) : rand(22, 195);
    } while (!inGlass(drop.x, drop.y));
    drop.radius = rand(1.05, drop.moving ? 1.9 : 2.15);
    drop.speed = drop.moving ? rand(13, 24) : 0;
    drop.age = initial ? rand(2, 7) : 0;
    drop.life = rand(12, 24);
    drop.phase = rand(0, Math.PI * 2);
    drop.trail = [];
  }
  const drops: Raindrop[] = Array.from({ length: beadCount }, (_, index) => {
    const drop: Raindrop = { x: 0, y: 0, radius: 0, speed: 0, age: 0, life: 0, phase: 0, moving: index % 7 === 3, trace: index % 6 === 0 ? rand(7, 13) : 0, trail: [] };
    reset(drop, true); return drop;
  });
  canvas.dataset.rainBeads = String(beadCount);
  canvas.dataset.rainSliding = String(slidingCount);

  function clipGlass() {
    context!.beginPath();
    context!.moveTo(96, 0); context!.lineTo(1256, 0);
    context!.lineTo(1256, 330); context!.lineTo(1198, 579);
    context!.lineTo(1256, 595); context!.lineTo(1256, 698);
    context!.lineTo(96, 698); context!.closePath();
    context!.clip();
    context!.beginPath(); context!.rect(0, 0, width, height);
    context!.rect(609, 624, 320, 400);
    context!.clip("evenodd");
  }

  function draw(dt: number) {
    elapsed += dt;
    const ctx = context!;
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.save(); clipGlass();
    for (const drop of drops) {
      if (dt > 0) {
        drop.age += dt;
        if (drop.moving) {
          drop.trail.unshift([drop.x, drop.y]);
          if (drop.trail.length > 8) drop.trail.pop();
          drop.y += drop.speed * dt * (.8 + .2 * Math.sin(elapsed * .35 + drop.phase));
          drop.x += Math.sin(drop.y * .025 + drop.phase) * dt * .32;
        }
        if (drop.age >= drop.life || !inGlass(drop.x, drop.y)) reset(drop);
      }
      const { x, y, radius: r } = drop;
      const opacity = Math.min(1, drop.age / .9, (drop.life - drop.age) / 1.5);
      ctx.globalAlpha = Math.max(0, opacity);
      if (drop.trace > 0 || drop.trail.length > 1) {
        ctx.beginPath(); ctx.moveTo(x, y + r * .6);
        if (drop.moving && drop.trail.length > 1) for (const [tx, ty] of drop.trail) ctx.lineTo(tx, ty);
        else ctx.quadraticCurveTo(x + .35, y - drop.trace * .5, x + .45, y - drop.trace);
        ctx.lineWidth = .55; ctx.lineCap = "round";
        ctx.strokeStyle = "rgba(203,224,229,.105)"; ctx.stroke();
      }
      ctx.beginPath(); ctx.ellipse(x, y, r, r * (drop.moving ? 1.2 : 1.06), -.06, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(215,230,232,.09)"; ctx.fill();
      // A tiny one-sided glint gives the bead volume without a bubble ring.
      ctx.beginPath(); ctx.ellipse(x - r * .16, y - r * .2, r * .52, r * .64, -.08, Math.PI * 1.08, Math.PI * 1.5);
      ctx.strokeStyle = "rgba(223,238,240,.23)"; ctx.lineWidth = .48; ctx.stroke();
    }
    ctx.restore();
  }
  return { draw };
}

// The bitmap supplies the artwork; this mesh only gives individual leaf masses
// a little flexibility. The trunk base is mathematically pinned to the soil.
function createTree(canvas: HTMLCanvasElement, atlas: HTMLImageElement) {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: "low-power" });
  if (!gl) { canvas.dataset.rendererError = "WebGL unavailable"; return null; }
  const vertexSource = `
    attribute vec2 aUV;
    uniform vec4 uCrop;
    uniform vec4 uFrame;
    uniform float uTime;
    uniform float uMotion;
    uniform float uFlex;
    uniform vec2 uProfile;
    uniform float uGrowth;
    varying vec2 vUV;
    varying vec2 vLocal;
    void main() {
      vec2 p = uFrame.xy + aUV * uFrame.zw;
      float canopy = smoothstep(.22, .70, 1.0-aUV.y);
      float time = uTime * uProfile.x;
      float quiet = .65 + .35 * smoothstep(-.22, .68, sin(time*.31));
      float left = exp(-pow((aUV.x-.23)*3.3,2.0));
      float right = exp(-pow((aUV.x-.79)*3.2,2.0));
      float smallAir = sin(time*.96-aUV.y*2.6)*left + sin(time*.78+1.9-aUV.y*2.1)*right;
      float ripple = sin(time*2.4+aUV.y*19.0+aUV.x*11.0) * uProfile.y;
      float flex = canopy * quiet * uMotion * uFlex;
      p.x += (smallAir*.007 + ripple*.0015) * flex;
      p.y += (sin(time*.87+2.1)*left-sin(time*.72)*right) * flex * .002;
      p.y -= canopy * uGrowth * .008;
      gl_Position = vec4(p.x*2.0-1.0, 1.0-p.y*2.0, 0.0, 1.0);
      vUV = uCrop.xy + aUV*uCrop.zw;
      vLocal = aUV;
    }
  `;
  const fragmentSource = `
    precision mediump float;
    uniform sampler2D uImage;
    uniform float uAlpha;
    varying vec2 vUV;
    varying vec2 vLocal;
    void main() {
      vec4 color = texture2D(uImage, vUV);
      if(color.a <= .0314) discard;
      vec3 light = mix(vec3(.73,.83,.87), vec3(1.0,.91,.77), smoothstep(.06,.95,vLocal.x));
      gl_FragColor = vec4(color.rgb*light, color.a*uAlpha);
    }
  `;
  const shaders: WebGLShader[] = [];
  let program: WebGLProgram | null = null;
  let buffer: WebGLBuffer | null = null;
  let texture: WebGLTexture | null = null;
  const dispose = () => { if (texture) gl.deleteTexture(texture); if (buffer) gl.deleteBuffer(buffer); if (program) gl.deleteProgram(program); shaders.forEach(shader => gl.deleteShader(shader)); };
  try {
    function shader(type: number, source: string) {
      const item = gl!.createShader(type);
      if (!item) throw new Error("No shader");
      shaders.push(item); gl!.shaderSource(item, source); gl!.compileShader(item);
      if (!gl!.getShaderParameter(item, gl!.COMPILE_STATUS)) throw new Error(gl!.getShaderInfoLog(item) || "Shader unavailable");
      return item;
    }
    program = gl.createProgram(); if (!program) throw new Error("No program");
    gl.attachShader(program, shader(gl.VERTEX_SHADER, vertexSource));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragmentSource)); gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("Program unavailable");
    gl.useProgram(program);
    const grid: number[] = [], cols = 28, rows = 32;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const x0 = x / cols, x1 = (x + 1) / cols, y0 = y / rows, y1 = (y + 1) / rows;
      grid.push(x0,y0,x1,y0,x0,y1,x0,y1,x1,y0,x1,y1);
    }
    buffer = gl.createBuffer(); if (!buffer) throw new Error("No buffer");
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(grid), gl.STATIC_DRAW);
    const uv = gl.getAttribLocation(program, "aUV"); gl.enableVertexAttribArray(uv); gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 0, 0);
    texture = gl.createTexture(); if (!texture) throw new Error("No texture");
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (gl.getError() !== gl.NO_ERROR) throw new Error("Tree texture unavailable");
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const uniforms = Object.fromEntries(["uCrop", "uFrame", "uTime", "uMotion", "uFlex", "uProfile", "uGrowth", "uAlpha", "uImage"].map(name => [name, gl.getUniformLocation(program!, name)]));
    gl.uniform1i(uniforms.uImage, 0);
    let current: TreeFrame | null = null, previous: TreeFrame | null = null, fade = 1;
    let currentSpecies: TreeStyleId | null = null;
    let progressValue = -1;
    let growthAge = 2;
    const draw = (species: TreeStyleId, progress: number, seconds: number, dt: number, strength: number) => {
      const moving = strength > 0;
      if (gl.isContextLost()) return;
      if (progress !== progressValue || species !== currentSpecies) {
        const next = windowTreeFrame(species, progress);
        const changedStage = next?.column !== current?.column || species !== currentSpecies;
        previous = current;
        fade = moving && progressValue >= 0 && changedStage ? 0 : 1;
        current = next; currentSpecies = species; progressValue = progress;
      }
      if (!moving) fade = 1;
      fade = Math.min(1, fade + dt / 1.8);
      growthAge = Math.min(2, growthAge + dt);
      const eased = fade * fade * (3 - 2 * fade);
      gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(uniforms.uTime, seconds); gl.uniform1f(uniforms.uMotion, strength);
      const profile = TREE_MOTION[species];
      gl.uniform1f(uniforms.uFlex, profile.flex);
      gl.uniform2f(uniforms.uProfile, profile.speed, profile.ripple);
      gl.uniform1f(uniforms.uGrowth, moving && growthAge < 1.2 ? Math.sin(growthAge / 1.2 * Math.PI) : 0);
      function paint(frame: TreeFrame | null, alpha: number) {
        if (!frame || alpha <= 0) return;
        const [x,y,w,h] = frame.sprite.crop;
        gl!.uniform4f(uniforms.uCrop, x / atlas.width, y / atlas.height, w / atlas.width, h / atlas.height);
        gl!.uniform4f(uniforms.uFrame, frame.left, frame.top, frame.width, frame.height);
        gl!.uniform1f(uniforms.uAlpha, alpha);
        gl!.drawArrays(gl!.TRIANGLES, 0, grid.length / 2);
      }
      if (fade < 1) paint(previous, 1 - eased);
      paint(current, eased);
    };
    return { draw, dispose };
  } catch (error) { canvas.dataset.rendererError = error instanceof Error ? error.message : "Renderer unavailable"; dispose(); return null; }
}

function createTreeFallback(canvas: HTMLCanvasElement, atlas: HTMLImageElement) {
  const context = canvas.getContext("2d");
  if (!context) return null;
  let current: TreeFrame | null = null, previous: TreeFrame | null = null, fade = 1;
  let currentSpecies: TreeStyleId | null = null, progressValue = -1;
  const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  let growthAge = 2;
  const draw = (species: TreeStyleId, progress: number, seconds: number, dt: number, strength: number) => {
    const moving = strength > 0;
    const ctx = context, size = canvas.width;
    if (progress !== progressValue || species !== currentSpecies) {
      const next = windowTreeFrame(species, progress);
      previous = current;
      fade = moving && progressValue >= 0 && (next?.column !== current?.column || species !== currentSpecies) ? 0 : 1;
      current = next; currentSpecies = species; progressValue = progress;
    }
    if (!moving) fade = 1;
    fade = Math.min(1, fade + dt / 1.8);
    growthAge = Math.min(2, growthAge + dt);
    const eased = smooth(0, 1, fade), profile = TREE_MOTION[species], flex = profile.flex * strength, time = seconds * profile.speed;
    ctx.clearRect(0, 0, size, size);
    ctx.filter = "brightness(.85) saturate(.9) sepia(.1)";
    function paint(frame: TreeFrame | null, alpha: number) {
      if (!frame || alpha <= 0) return;
      ctx.globalAlpha = alpha;
      const [x,y,w,h] = frame.sprite.crop;
      const strips = moving ? 48 : 1;
      for (let band = 0; band < strips; band++) {
        const v = band / strips, sourceHeight = Math.min(h - v * h, h / strips + .45);
        const canopy = smooth(.22, .7, 1 - v), quiet = .65 + .35 * smooth(-.22, .68, Math.sin(time * .31));
        const dx = moving ? ((Math.sin(time * .96 - v * 2.6) + .55 * Math.sin(time * .78 + 1.9)) * .007 + Math.sin(time * 2.4 + v * 19) * profile.ripple * .0015) * canopy * quiet * flex : 0;
        const grow = moving && growthAge < 1.2 ? Math.sin(growthAge / 1.2 * Math.PI) * canopy * .008 : 0;
        ctx.drawImage(atlas, x, y + h * v, w, sourceHeight, (frame.left + dx) * size, (frame.top + frame.height * v - grow) * size, frame.width * size, frame.height * sourceHeight / h * size);
      }
    }
    if (fade < 1) paint(previous, 1 - eased);
    paint(current, eased);
    ctx.globalAlpha = 1; ctx.filter = "none";
  };
  return { draw, dispose: () => context.clearRect(0, 0, canvas.width, canvas.height) };
}

export function RainWindowScene({ species, progress, title, motion, panelOpen, onToggleTask, onCloseTask, petScope, petEvent, petCancelRevision }: SceneProps) {
  const growthFeedback = useFocusGrowthFeedback(petScope, petEvent, petCancelRevision, motion, panelOpen);
  const artboard = useRef<HTMLDivElement>(null), rainCanvas = useRef<HTMLCanvasElement>(null), treeCanvas = useRef<HTMLCanvasElement>(null), fallbackCanvas = useRef<HTMLCanvasElement>(null);
  const controller = useRef<{ refresh: () => void } | null>(null);
  const latest = useRef({ species: species.id, progress, motion, panelOpen });
  latest.current = { species: species.id, progress, motion, panelOpen };
  const tree = windowTreeFrame(species.id, progress);
  const stage = windowGrowthStage(progress);

  useEffect(() => {
    const board = artboard.current, rainElement = rainCanvas.current, treeElement = treeCanvas.current, fallbackElement = fallbackCanvas.current;
    if (!board || !rainElement || !treeElement || !fallbackElement) return;
    board.dataset.treeCanvas = "fallback";
    let disposed = false, frame = 0, lastTime = 0, sceneTime = 0;
    let rain: ReturnType<typeof createRain> = null, treeRenderer: ReturnType<typeof createTree> = null;
    let atlasImage: HTMLImageElement | null = null;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)"), mobile = matchMedia("(max-width: 650px)");
    const shouldMove = () => latest.current.motion !== "static" && !reduced.matches && !document.hidden && !(latest.current.panelOpen && mobile.matches);

    function resize() {
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      const rainWidth = Math.min(1600, Math.round(board!.clientWidth * ratio));
      const treeWidth = Math.min(1000, Math.round(treeElement!.clientWidth * ratio));
      if (rainElement!.width !== rainWidth) { rainElement!.width = rainWidth; rainElement!.height = Math.round(rainWidth / 1.5); }
      if (treeElement!.width !== treeWidth) { treeElement!.width = treeWidth; treeElement!.height = treeWidth; }
      if (fallbackElement!.width !== treeWidth) { fallbackElement!.width = treeWidth; fallbackElement!.height = treeWidth; }
    }
    function draw(dt = 0) {
      const state = latest.current, moving = shouldMove();
      sceneTime += dt;
      rain?.draw(moving ? dt * (state.motion === "gentle" ? .6 : 1) : 0);
      treeRenderer?.draw(state.species, state.progress, sceneTime, dt, moving ? state.motion === "gentle" ? .45 : 1 : 0);
      board!.dataset.motion = moving ? "running" : "paused";
      board!.dataset.motionStrength = state.motion;
    }
    function tick(now: number) {
      frame = 0;
      if (disposed || !shouldMove()) { lastTime = 0; draw(); return; }
      if (!lastTime) lastTime = now;
      const elapsed = now - lastTime;
      if (elapsed >= 1000 / 24) { const dt = Math.min(elapsed / 1000, .08); lastTime = now; draw(dt); }
      frame = requestAnimationFrame(tick);
    }
    function refresh() {
      if (disposed) return;
      resize(); draw();
      if (frame) cancelAnimationFrame(frame);
      frame = 0; lastTime = 0;
      if (shouldMove() && (rain || treeRenderer)) frame = requestAnimationFrame(tick);
    }
    function contextLost(event: Event) {
      event.preventDefault(); board!.dataset.treeCanvas = "fallback";
      treeRenderer?.dispose(); treeRenderer = null;
      if (atlasImage) { treeRenderer = createTreeFallback(fallbackElement!, atlasImage); board!.dataset.treeCanvas = treeRenderer ? "canvas2d" : "fallback"; refresh(); }
    }
    function contextRestored() {
      if (!disposed && atlasImage) {
        treeRenderer?.dispose(); treeRenderer = createTree(treeElement!, atlasImage);
        board!.dataset.treeCanvas = treeRenderer ? "ready" : "fallback";
        if (!treeRenderer) { treeRenderer = createTreeFallback(fallbackElement!, atlasImage); board!.dataset.treeCanvas = treeRenderer ? "canvas2d" : "fallback"; }
        refresh();
      }
    }
    controller.current = { refresh };
    const observer = new ResizeObserver(refresh); observer.observe(board); observer.observe(treeElement);
    reduced.addEventListener("change", refresh); mobile.addEventListener("change", refresh);
    document.addEventListener("visibilitychange", refresh);
    treeElement.addEventListener("webglcontextlost", contextLost); treeElement.addEventListener("webglcontextrestored", contextRestored);

    // Trees and rain load independently; either retains its still artwork if a
    // canvas context is unavailable. There is never an empty tree placeholder.
    void loadImage(windowTreeFrame(species.id, 0).asset).then(atlas => {
      if (disposed) return;
      atlasImage = atlas; treeRenderer = createTree(treeElement, atlas);
      board.dataset.treeCanvas = treeRenderer ? "ready" : "fallback";
      if (!treeRenderer) { treeRenderer = createTreeFallback(fallbackElement, atlas); board.dataset.treeCanvas = treeRenderer ? "canvas2d" : "fallback"; }
      refresh();
    }).catch(() => { if (!disposed) board.dataset.treeCanvas = "fallback"; });
    rain = createRain(rainElement);
    refresh();
    return () => {
      disposed = true; controller.current = null; if (frame) cancelAnimationFrame(frame);
      observer.disconnect(); reduced.removeEventListener("change", refresh); mobile.removeEventListener("change", refresh);
      document.removeEventListener("visibilitychange", refresh);
      treeElement.removeEventListener("webglcontextlost", contextLost); treeElement.removeEventListener("webglcontextrestored", contextRestored);
      treeRenderer?.dispose();
    };
  }, [species.id]);

  useEffect(() => { controller.current?.refresh(); }, [species.id, progress, motion, panelOpen]);

  const staticStyle = tree ? {
    left: `${tree.left * 100}%`, top: `${tree.top * 100}%`, width: `${tree.width * 100}%`, height: `${tree.height * 100}%`,
    backgroundImage: `url(${tree.asset})`,
    backgroundSize: `${tree.atlasWidth / tree.sprite.crop[2] * 100}% ${tree.atlasHeight / tree.sprite.crop[3] * 100}%`,
    backgroundPosition: `${tree.sprite.crop[0] / (tree.atlasWidth - tree.sprite.crop[2]) * 100}% ${tree.sprite.crop[1] / (tree.atlasHeight - tree.sprite.crop[3]) * 100}%`,
  } as CSSProperties : undefined;

  return <div className="focus-landscape" aria-label={`${title}的雨窗小树`}
    onClick={event => {
      if (panelOpen && !(event.target as HTMLElement).closest("button,[role=button]")) onCloseTask();
    }}>
    <div ref={artboard} className="rain-window-artboard" data-tree-canvas="fallback" data-species={species.id} data-stage={stage.column}>
      <img className="rain-window-room" src={RAIN_WINDOW_ASSETS.room} alt="" draggable={false}/>
      <canvas ref={rainCanvas} className="rain-window-glass" aria-hidden="true"/>
      <span className="rain-window-lamp-light" aria-hidden="true"/>
      <span className="rain-window-distance-light" aria-hidden="true"/>
      <span className="rain-window-root-shadow" aria-hidden="true" style={{ opacity: progress > 0 ? .48 : .2 }}/>
      <button type="button" className="rain-window-tree" aria-label={`${title}，${species.name}，${stage.name}，完成 ${progress}%，${panelOpen ? "隐藏" : "显示"}任务面板`} aria-expanded={panelOpen} aria-controls="focus-task-panel" onClick={event => { event.stopPropagation(); onToggleTask(); }}>
        {tree && <span className="rain-tree-static" style={staticStyle} aria-hidden="true"/>}
        <canvas ref={treeCanvas} className="rain-tree-canvas" aria-hidden="true"/>
        <canvas ref={fallbackCanvas} className="rain-tree-fallback-canvas" aria-hidden="true"/>
        {growthFeedback.event && growthFeedback.animate && tree && <FocusTreeResponse key={growthFeedback.event.sequence} event={growthFeedback.event} spriteStyle={staticStyle ?? {}} root={tree.localRoot}/>}
      </button>
      <img className="rain-window-pot-front" src={RAIN_WINDOW_ASSETS.room} alt="" draggable={false}/>
      <FocusPet scope={petScope} event={petEvent} cancelRevision={petCancelRevision} motion={motion} panelOpen={panelOpen}/>
    </div>
    <div className="focus-scene-shade" aria-hidden="true"/>
  </div>;
}
