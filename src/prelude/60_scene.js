// ------------------------------------------------------------------ narration (Kyutai Pocket TTS via the host)
const BOOKMARK_RE = /<bookmark\s+mark\s*=\s*["']([^"']+)["']\s*\/?>|\[\[([^\]]+)\]\]/g;
function parseBookmarks(text) {
  const marks = {};
  let clean = "", last = 0, m;
  BOOKMARK_RE.lastIndex = 0;
  while ((m = BOOKMARK_RE.exec(text))) { clean += text.slice(last, m.index); marks[m[1] || m[2]] = clean.replace(/\s+/g, " ").trimStart().length; last = m.index + m[0].length; }
  clean += text.slice(last);
  clean = clean.replace(/\s+/g, " ").trim();
  return { clean, marks };
}
function speechClip(text, voice) {
  if (CFG.tts === false) return { path: "", dur: estimateSpeech(text), est: true };
  return JSON.parse(__host_tts(text, voice || CFG.voice || ""));
}
// Fitted to real Pocket TTS clips (peter_yearsley): ~4.1 words/s plus pauses at
// sentence ends and commas. Mean error 0 s, mean |error| 0.33 s.
function estimateSpeech(text) {
  const w = text.split(/\s+/).filter(Boolean).length;
  const stops = Math.max(1, (text.match(/[.;:?!]+/g) || []).length), commas = (text.match(/,/g) || []).length;
  return Math.max(0.6, -0.26 + 0.245 * w + 0.8 * stops + 0.14 * commas);
}
function makeVO(text, o, line, via) {
  if (typeof text !== "string" || !text.trim()) throw new Error(`voiceover(): expected the narration text as a string, got ${describe(text)}`);
  if (SC.stepping) throw new Error("voiceover()/say() can't be called inside an updater");
  sync();
  const { clean, marks } = parseBookmarks(text);
  const clip = speechClip(clean, o.voice);
  const t0 = SC.t, dur = clip.dur;
  if (clip.path) AUDIO.push({ path: clip.path, t: t0, gain: o.gain ?? 1, label: short(clean, 40), kind: "voice" });
  const cap = o.caption ?? o.captions ?? CFG.captions;
  if (cap) addCaption(typeof cap === "string" ? cap : clean, t0, dur);
  MARKS.push({ t0, t1: t0 + dur, label: `🔊 "${short(clean, 60)}"${clip.est ? " (estimated)" : ""}`, line, via: via || 0, kind: "voice" });
  const vo = {
    text: clean, duration: dur, start: t0, end: t0 + dur, estimated: !!clip.est,
    get elapsed() { return SC.t - t0; },
    get remaining() { return Math.max(0, t0 + dur - SC.t); },
    timeOf(mark) {
      if (typeof mark === "number") return t0 + clamp(mark, 0, 1) * dur;
      if (!(mark in marks)) { const s = suggest(String(mark), Object.keys(marks)); throw new Error(`voiceover bookmark "${mark}" not found${s ? ` (did you mean "${s}"?)` : ""}. Put <bookmark mark="${mark}"/> or [[${mark}]] in the text.`); }
      return t0 + (clean.length ? marks[mark] / clean.length : 0) * dur;
    },
    untilMark(mark) { return Math.max(0, vo.timeOf(mark) - SC.t); },
    waitUntil(mark) { const d = vo.untilMark(mark); if (d > 1e-6) wait(d); return vo; },
    wait() { if (vo.remaining > 1e-6) wait(vo.remaining); return vo; },
  };
  return vo;
}
function voiceover(text, fn, o) {
  const line = userLine(), via = LAST_VIA;
  if (isPlain(fn)) { o = fn; fn = null; }
  o = opts(o, "voiceover", ["voice", "gain", "pad", "caption", "captions"]);
  const vo = makeVO(text, o, line, via);
  if (typeof fn === "function") fn(vo);
  const pad = o.pad ?? 0.15;
  const left = vo.end + pad - SC.t;
  if (left > 1e-6) wait(left);
  return vo;
}
function say(text, o) { return voiceover(text, null, o); }
function narrate(text, o) { const line = userLine(), via = LAST_VIA; o = opts(o, "narrate", ["voice", "gain", "caption", "captions"]); return makeVO(text, o, line, via); }
function sound(path, o) {
  o = opts(o, "sound", ["at", "gain", "offset"]);
  const r = JSON.parse(__host_audio(String(path)));
  AUDIO.push({ path: r.path, t: SC.t + (o.at ?? o.offset ?? 0), gain: o.gain ?? 1, label: String(path), kind: "sound" });
  return { duration: r.dur };
}

// ---- captions: overlay tracks outside the scene graph
function overlayTracks(mob, ta, tb, fade) {
  fade = Math.min(fade, (tb - ta) / 3);
  for (const m of mob.drawables()) {
    const tr = track(m);
    const on = grab(m), off = withF(on, { opacity: 0 });
    pushSeg(tr, { k: "i", t0: ta, t1: ta + fade, a: snapF(off), b: snapF(on), ls: ta, le: ta + fade, r: lut(linear), arc: 0 });
    pushSeg(tr, { k: "s", t0: ta + fade, t1: tb - fade, s: snapF(on) });
    pushSeg(tr, { k: "i", t0: tb - fade, t1: tb, a: snapF(on), b: snapF(off), ls: tb - fade, le: tb, r: lut(linear), arc: 0 });
  }
}
function captionMob(text) {
  return internal(() => {
    const t = new Text(text, { fontSize: CFG.captionSize || 30, wrap: FW - 2.5, color: "WHITE" });
    t.toEdge(DOWN, 0.45);
    const bg = new BackgroundRectangle(t, { buff: 0.15, fillOpacity: 0.6, cornerRadius: 0.1 });
    const g = new VGroup(bg, t);
    for (const m of g.family()) { m.z = 1e6; m._noLint = true; }
    g._unit = true; g._desc = "caption";
    return g;
  });
}
function addCaption(text, t0, dur) {
  const chunks = (text.match(/[^.!?]+[.!?]*\s*/g) || [text]).map((s) => s.trim()).filter(Boolean);
  const merged = [];
  for (const c of chunks) { if (merged.length && (merged[merged.length - 1] + " " + c).length < 70) merged[merged.length - 1] += " " + c; else merged.push(c); }
  const total = merged.reduce((a, c) => a + c.length, 0) || 1;
  let t = t0;
  for (const c of merged) { const d = (dur * c.length) / total; overlayTracks(captionMob(c), t, t + d, 0.12); t += d; }
}
function caption(text, o) {
  o = opts(o, "caption", ["duration", "at"]);
  const t0 = SC.t + (o.at ?? 0), d = o.duration ?? estimateSpeech(text);
  overlayTracks(captionMob(String(text)), t0, t0 + d, 0.12);
}

// ------------------------------------------------------------------ config / misc globals
function config(o) {
  o = opts(o, "config", ["width", "height", "fps", "background", "backgroundColor", "voice", "captions", "resolution", "captionSize"]);
  if (SC.started && (o.width || o.height || o.resolution)) warn("config(): call it before creating or adding mobjects; resolution changes after that can misplace things");
  const fixed = CFG.fixed || {};
  if (!fixed.res) {
    if (o.resolution) {
      const R = { "480p": [854, 480], "720p": [1280, 720], "1080p": [1920, 1080], "1440p": [2560, 1440], "4k": [3840, 2160], square: [1080, 1080], vertical: [1080, 1920], portrait: [1080, 1920] }[String(o.resolution).toLowerCase()];
      if (!R) throw new Error(`config(): unknown resolution ${JSON.stringify(o.resolution)} (use 720p, 1080p, 4k, square, vertical)`);
      CFG.w = R[0]; CFG.h = R[1];
    }
    if (o.width) CFG.w = Math.round(o.width / 2) * 2;
    if (o.height) CFG.h = Math.round(o.height / 2) * 2;
    FW = (FH * CFG.w) / CFG.h;
  }
  if (o.fps && !fixed.fps) { CFG.fps = o.fps; FPS = o.fps; }
  const bg = o.background ?? o.backgroundColor;
  if (bg) SC.bg = parseColor(bg, "config background");
  if (o.voice && !fixed.voice) CFG.voice = String(o.voice);
  if (o.captions !== undefined && !fixed.captions) CFG.captions = !!o.captions;
  if (o.captionSize) CFG.captionSize = o.captionSize;
}
function setBackground(c) { SC.bg = parseColor(c, "background"); }
function time() { return SC.now !== undefined ? SC.now : SC.t; }
const consoleObj = {};
for (const k of ["log", "info", "warn", "error", "debug"]) consoleObj[k] = (...a) => __host_print(a.map((x) => (typeof x === "string" ? x : x instanceof Mobject ? x._label() : (() => { try { return JSON.stringify(x); } catch (e) { return String(x); } })())).join(" "));
let SEED = 0x2f6b;
function seededRandom() { SEED |= 0; SEED = (SEED + 0x6d2b79f5) | 0; let t = Math.imul(SEED ^ (SEED >>> 15), 1 | SEED); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
Math.random = seededRandom;
function randomSeed(s) { SEED = s | 0; }
function random(a, b) { if (a === undefined) return seededRandom(); if (b === undefined) { b = a; a = 0; } return a + (b - a) * seededRandom(); }
function readFile(p) { return __host_read(String(p)); }

// ------------------------------------------------------------------ finish: serialize the IR for Rust
G.__finish = function () {
  const tf0 = Date.now();
  sync();
  const tracks = [];
  for (const tr of RETIRED.concat([...TRACKS.values()])) {
    if (tr.open) { pushSeg(tr, { k: "s", t0: tr.open.t0, t1: END, s: tr.open.s }); tr.open = null; }
    if (tr.segs.length) tracks.push({ id: tr.id, z: tr.z, o: tr.o, own: tr.own, tw: tr.tw, segs: tr.segs });
  }
  // path data goes to Rust as one Float32Array (JSON number formatting is slow in QuickJS)
  const seen = new Map();
  let total = 0;
  for (const s of STATES) if (!seen.has(s.p)) { seen.set(s.p, -1); for (const sp of s.p) total += sp.length; }
  const buf = new Float32Array(total);
  let k = 0;
  const states = STATES.map((s) => {
    let ref = seen.get(s.p);
    if (ref === -1) {
      const lens = new Array(s.p.length);
      const off = k;
      for (let i = 0; i < s.p.length; i++) { const sp = s.p[i]; lens[i] = sp.length; for (let j = 0; j < sp.length; j++) buf[k++] = sp[j]; }
      ref = [off, lens];
      seen.set(s.p, ref);
    }
    const o = { po: ref[0], pl: ref[1], f: s.f, s: s.s, w: s.w };
    if (s.d) o.d = s.d;
    return o;
  });
  G.__PATHS = buf;
  if (!PLAY_COUNT && SC.t === 0 && !SC.roots.length && !tracks.length) warn("the scene is empty: nothing was added or played. Use add(m) or play(Create(m)).", 0);
  const out = JSON.stringify({ w: CFG.w, h: CFG.h, fps: FPS, fh: FH, bg: [SC.bg[0], SC.bg[1], SC.bg[2], 1], duration: SC.t, states, tracks, luts: LUTS, xfs: XFS, marks: MARKS, owners: [...OWNERS.values()], warnings: WARNINGS, audio: AUDIO });
  if (CFG.debug) __host_print(`finish: ${Date.now() - tf0}ms, ${STATES.length} states, ${out.length} bytes`);
  return out;
};

// ------------------------------------------------------------------ exports
function wrapClass(C) {
  const f = function (...a) { return Reflect.construct(C, a, new.target || f); };
  f.prototype = C.prototype;
  Object.defineProperty(f, "name", { value: C.name });
  for (const k of Object.getOwnPropertyNames(C)) if (!["length", "name", "prototype"].includes(k)) { try { f[k] = C[k]; } catch (e) {} }
  return f;
}
const CLASSES = {
  Mobject, VMobject, VGroup, Group, ValueTracker, Circle, Dot, Ellipse, Arc, ArcBetweenPoints, Sector, AnnularSector, Annulus, Polygon, RegularPolygon, Triangle, Square, Rectangle, RoundedRectangle, Star,
  Line, DashedLine, TangentLine, Arrow, DoubleArrow, Vector, CurvedArrow, CurvedDoubleArrow, Cross, Underline, SurroundingRectangle, BackgroundRectangle, Angle, RightAngle, Brace, BraceLabel, BraceBetweenPoints,
  ParametricFunction, FunctionGraph, TracedPath, SVGMobject, Text, MarkupText, Paragraph, MathTex, Tex, SingleStringMathTex, DecimalNumber, Integer, Variable, Code, Title, BulletedList, Table, Matrix,
  NumberLine, UnitInterval, Axes, NumberPlane, ComplexPlane, PolarPlane, BarChart,
  Animation, Wait, AnimationGroup, LaggedStart, Succession, Transform, ReplacementTransform, TransformFromCopy, ClockwiseTransform, CounterclockwiseTransform, MoveToTarget, Restore, ApplyFunction, ApplyPointwiseFunction, ApplyMatrix,
  FadeIn, FadeOut, FadeTransform, FadeTransformPieces, TransformMatchingShapes, TransformMatchingTex, GrowFromPoint, GrowFromCenter, GrowFromEdge, GrowArrow, SpinInFromNothing, ShrinkToCenter, FadeToColor, ScaleInPlace, Indicate, Swap, CyclicReplace, FocusOn,
  Create, Uncreate, ShowCreation, ShowPassingFlash, ShowPassingFlashWithThinningStrokeWidth, Write, Unwrite, DrawBorderThenFill, AddTextLetterByLetter, AddTextWordByWord, RemoveTextLetterByLetter, TypeWithCursor,
  Rotate, Rotating, Wiggle, MoveAlongPath, Homotopy, UpdateFromAlphaFunc, UpdateFromFunc, ChangeDecimalToValue, ChangingDecimal,
};
const snake = (k) => k.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
for (const C of Object.values(CLASSES)) {
  const p = C.prototype;
  for (const k of Object.getOwnPropertyNames(p)) {
    const d = Object.getOwnPropertyDescriptor(p, k);
    if (k === "constructor" || k.startsWith("_") || !/[A-Z]/.test(k)) continue;
    const s = snake(k);
    if (Object.prototype.hasOwnProperty.call(p, s)) continue;
    Object.defineProperty(p, s, d);
  }
}
for (const [k, C] of Object.entries(CLASSES)) G[k] = wrapClass(C);
const FUNCS = {
  play, wait, add: sceneAdd, remove: sceneRemove, clear: sceneClear, bringToFront: (...ms) => { const zs = [...computePresent()].map((m) => m.z); const z = Math.max(0, ...zs) + 1; for (const m of ms.flat()) m.setZIndex(z); sync(); }, bringToBack: (...ms) => { const zs = [...computePresent()].map((m) => m.z); const z = Math.min(0, ...zs) - 1; for (const m of ms.flat()) m.setZIndex(z); sync(); },
  voiceover, say, narrate, sound, caption, config, setBackground, time, random, randomSeed, readFile,
  Flash, Circumscribe, ShowCreationThenDestruction, ShowCreationThenFadeOut, ApplyWave, LaggedStartMap, alwaysRedraw,
  V, vec: V, sub, mul, norm, normalize, dot, midpoint, distance, rotateVector, angleOf, angleOfVector: angleOf, polar, interpolate, clamp, lineIntersection,
  parseColor, interpolateColor, colorGradient, lighten, darken, rgbToHex: rgb2hex, colorToRgb: (c) => parseColor(c), rateFn,
};
// vector helpers are also reachable without clobbering add(): vadd/vsub/vmul
Object.assign(FUNCS, { vadd: add, vsub: sub, vmul: mul, addVectors: add });
for (const [k, f] of Object.entries(FUNCS)) { G[k] = f; const s = snake(k); if (s !== k && !(s in G)) G[s] = f; }
for (const [k, f] of Object.entries(RATE_FUNCS)) { G[k] = f; G[snake(k)] = f; }
G.rate_functions = G.rateFunctions = Object.assign({}, RATE_FUNCS, Object.fromEntries(Object.entries(RATE_FUNCS).map(([k, f]) => [snake(k), f])));
const CONSTS = { ORIGIN, UP, DOWN, LEFT, RIGHT, UL, UR, DL, DR, IN, OUT, PI, TAU, DEGREES, DEG: DEGREES, SMALL_BUFF, MED_SMALL_BUFF, MED_LARGE_BUFF, LARGE_BUFF, BOLD, NORMAL, LIGHT, ITALIC, DEFAULT_FONT_SIZE: 48 };
Object.assign(G, CONSTS);
for (const [k, v] of Object.entries(PALETTE)) G[k] = v;
Object.defineProperty(G, "FRAME_WIDTH", { get: () => FW, configurable: true });
Object.defineProperty(G, "FRAME_HEIGHT", { get: () => FH, configurable: true });
Object.defineProperty(G, "FRAME_X_RADIUS", { get: () => FW / 2, configurable: true });
Object.defineProperty(G, "FRAME_Y_RADIUS", { get: () => FH / 2, configurable: true });
Object.defineProperty(G, "FPS", { get: () => FPS, configurable: true });
Object.defineProperty(G, "config_", { get: () => CFG, configurable: true });
G.console = consoleObj;
G.print = consoleObj.log;
// manim-style `self.play(...)` / `scene.play(...)`
const sceneObj = {};
for (const k of ["play", "wait", "add", "remove", "clear", "bringToFront", "bringToBack", "voiceover", "say", "narrate", "sound", "caption", "time"]) { sceneObj[k] = G[k]; sceneObj[snake(k)] = G[k]; }
Object.defineProperty(sceneObj, "mobjects", { get: () => SC.roots.slice() });
Object.defineProperty(sceneObj, "renderer", { get: () => ({ time: time() }) });
sceneObj.addForegroundMobject = sceneObj.add_foreground_mobject = (...ms) => { for (const m of ms) m.setZIndex(1e5); return sceneAdd(...ms); };
G.scene = sceneObj;
G.self = sceneObj;
G.__suggest = function (kind, name) {
  if (kind === "method") {
    const names = new Set();
    for (const C of Object.values(CLASSES)) for (const k of methodNames(Object.create(C.prototype))) names.add(k);
    for (const k of ["plus", "minus", "times", "div", "neg", "rotate", "norm", "unit"]) names.add(k);
    return suggest(name, [...names]);
  }
  return suggest(name, Object.getOwnPropertyNames(G).filter((k) => !k.startsWith("__")));
};
G.mobjects = () => SC.roots.slice();
})(globalThis);
