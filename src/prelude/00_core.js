// flick prelude — the manim-style scene API. Runs inside QuickJS; the user's
// scene script is evaluated right after this file. Everything here is
// synchronous: play()/wait() only *record* a timeline, the Rust side renders.
(function (G) {
"use strict";
const CFG = JSON.parse(__CONFIG);
let FPS = CFG.fps;
const FH = CFG.fh;
let FW = (FH * CFG.w) / CFG.h;
const SCRIPT = CFG.file;
const PI = Math.PI, TAU = 2 * Math.PI, DEGREES = Math.PI / 180;

// ------------------------------------------------------------------ diagnostics
const WARNINGS = [];
const WARN_SEEN = new Set();
let INTERNAL = 0; // >0 while building sub-objects (skip line lookups)
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
const LINE_RE = new RegExp(escapeRe(SCRIPT) + ":(\\d+)");
// Line of the user's code that is running now. LAST_VIA is set as a side
// effect: the outer end of the same run of user frames (the call site when the
// code is inside a helper function), 0 if there is none. Frames called back by
// flick itself (voiceover/updater callbacks) don't count as call sites.
let LAST_VIA = 0;
function userLine() {
  LAST_VIA = 0;
  if (SC.stepping) return 0;
  const st = new Error().stack || "";
  let inner = 0, outer = 0;
  for (const fr of st.split("\n")) {
    const m = fr.match(LINE_RE);
    if (m) { if (!inner) inner = +m[1]; outer = +m[1]; }
    else if (inner && fr.trim()) break;
  }
  LAST_VIA = outer !== inner ? outer : 0;
  return inner;
}
function lineRef(line, via) { return line ? `line ${line}` + (via ? ` (called from line ${via})` : "") : ""; }
function warn(msg, line, via) {
  if (line === undefined) { line = userLine(); via = LAST_VIA; }
  const s = (line ? `${lineRef(line, via)}: ` : "") + msg;
  if (!WARN_SEEN.has(s)) { WARN_SEEN.add(s); WARNINGS.push(s); }
}
function internal(fn) { INTERNAL++; try { return fn(); } finally { INTERNAL--; } }
function lev(a, b) {
  const d = []; for (let i = 0; i <= a.length; i++) d[i] = [i];
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
function suggest(name, list) {
  let best = null, bd = 1e9;
  for (const k of list) { const d = lev(name.toLowerCase(), k.toLowerCase()); if (d < bd) { bd = d; best = k; } }
  return best && bd <= Math.max(2, Math.floor(name.length / 3)) ? best : null;
}
function camel(k) { return k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase()); }
function isPlain(o) { return o !== null && typeof o === "object" && !Array.isArray(o) && !(o instanceof Mobject) && !(o instanceof Animation) && !o.__animate; }
const STYLE_KEYS = ["color", "fillColor", "fillOpacity", "strokeColor", "strokeWidth", "strokeOpacity", "opacity", "zIndex", "dash", "name"];
// Normalize an options object: snake_case -> camelCase, warn on unknown keys.
function opts(o, who, known) {
  const out = {};
  if (o === undefined || o === null) return out;
  if (!isPlain(o)) throw new Error(`${who}: expected an options object like {color: BLUE}, got ${describe(o)}`);
  const all = known ? known.concat(STYLE_KEYS) : null;
  for (const k0 of Object.keys(o)) {
    const k = camel(k0);
    if (o[k0] === undefined) continue; // {x: undefined} means "not given"
    if (all && !all.includes(k)) {
      const s = suggest(k, all);
      warn(`${who}: unknown option "${k0}"` + (s ? ` (did you mean "${s}"?)` : ` (known: ${known.join(", ")})`));
    }
    out[k] = o[k0];
  }
  return out;
}
function describe(v) {
  if (v === undefined) return "undefined";
  if (v === null) return "null";
  if (v instanceof Mobject) return v._label();
  if (Array.isArray(v) && v.length >= 2 && v.length <= 3 && typeof DIR_NAMES !== "undefined") { const k = v[0] + "," + v[1] + "," + (v[2] || 0); if (DIR_NAMES[k]) return DIR_NAMES[k]; }
  if (Array.isArray(v)) return "[" + v.map((x) => (typeof x === "number" ? +x.toFixed(3) : describe(x))).join(", ") + "]";
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "function") return "a function";
  if (typeof v === "object") return "{" + Object.keys(v).join(", ") + "}";
  return String(v);
}
function short(s, n) { s = String(s).replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; }

// ------------------------------------------------------------------ vectors
function badVec(p, what) {
  let hint = "";
  if (typeof p === "string" && /\d/.test(p)) hint = " It looks like vectors were combined with '+'. JS has no vector operators: use UP.plus(LEFT) or add(UP, LEFT).";
  else if (typeof p === "number" && isNaN(p)) hint = " Got NaN: JS has no vector operators, write UP.times(2) or mul(UP, 2) instead of 2*UP.";
  else if (Array.isArray(p) && p.some((x) => typeof x !== "number" || !isFinite(x))) hint = " A coordinate is not a finite number (2*UP gives NaN in JS: use UP.times(2)).";
  throw new Error(`${what || "point"}: expected [x, y] or a mobject, got ${describe(p)}.${hint}`);
}
function V(p, what) {
  if (p instanceof Mobject) return p.getCenter();
  if (Array.isArray(p) && p.length >= 2) {
    const x = p[0], y = p[1], z = p.length > 2 ? p[2] : 0;
    if (typeof x !== "number" || typeof y !== "number" || !isFinite(x) || !isFinite(y)) badVec(p, what);
    return [x, y, typeof z === "number" && isFinite(z) ? z : 0];
  }
  badVec(p, what);
}
const add = (...vs) => vs.reduce((a, v) => { v = V(v, "add"); return [a[0] + v[0], a[1] + v[1], a[2] + v[2]]; }, [0, 0, 0]);
const sub = (a, b) => { a = V(a, "sub"); b = V(b, "sub"); return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; };
const mul = (v, k) => { if (typeof v === "number") [v, k] = [k, v]; v = V(v, "mul"); return [v[0] * k, v[1] * k, v[2] * k]; };
const norm = (v) => { v = V(v); return Math.hypot(v[0], v[1], v[2]); };
const normalize = (v) => { const n = norm(v); v = V(v); return n < 1e-12 ? [0, 0, 0] : [v[0] / n, v[1] / n, v[2] / n]; };
const dot = (a, b) => { a = V(a); b = V(b); return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };
const midpoint = (a, b) => { a = V(a); b = V(b); return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]; };
const distance = (a, b) => norm(sub(a, b));
const rotateVector = (v, ang) => { v = V(v); const c = Math.cos(ang), s = Math.sin(ang); return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]]; };
const angleOf = (v) => { v = V(v); return Math.atan2(v[1], v[0]); };
const polar = (r, th) => [r * Math.cos(th), r * Math.sin(th), 0];
function interpolate(a, b, t) {
  if (typeof a === "number") return a + (b - a) * t;
  a = V(a); b = V(b);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
for (const [name, fn] of [
  ["plus", function (...vs) { return add(this, ...vs); }],
  ["minus", function (v) { return sub(this, v); }],
  ["times", function (k) { return mul(this, k); }],
  ["div", function (k) { return mul(this, 1 / k); }],
  ["neg", function () { return mul(this, -1); }],
  ["rotate", function (a) { return rotateVector(this, a); }],
  ["norm", function () { return norm(this); }],
  ["unit", function () { return normalize(this); }],
]) Object.defineProperty(Array.prototype, name, { value: fn, enumerable: false, configurable: true, writable: true });

const ORIGIN = [0, 0, 0], UP = [0, 1, 0], DOWN = [0, -1, 0], LEFT = [-1, 0, 0], RIGHT = [1, 0, 0];
const UL = [-1, 1, 0], UR = [1, 1, 0], DL = [-1, -1, 0], DR = [1, -1, 0], IN = [0, 0, -1], OUT = [0, 0, 1];
for (const v of [ORIGIN, UP, DOWN, LEFT, RIGHT, UL, UR, DL, DR, IN, OUT]) Object.freeze(v);
const DIR_NAMES = { "0,0,0": "ORIGIN", "0,1,0": "UP", "0,-1,0": "DOWN", "-1,0,0": "LEFT", "1,0,0": "RIGHT", "-1,1,0": "UL", "1,1,0": "UR", "-1,-1,0": "DL", "1,-1,0": "DR" };
const SMALL_BUFF = 0.1, MED_SMALL_BUFF = 0.25, MED_LARGE_BUFF = 0.5, LARGE_BUFF = 1;

// ------------------------------------------------------------------ colors (ManimCE palette)
const PALETTE = {
  WHITE: "#FFFFFF", BLACK: "#000000",
  GRAY_A: "#DDDDDD", GRAY_B: "#BBBBBB", GRAY_C: "#888888", GRAY_D: "#444444", GRAY_E: "#222222",
  BLUE_A: "#C7E9F1", BLUE_B: "#9CDCEB", BLUE_C: "#58C4DD", BLUE_D: "#29ABCA", BLUE_E: "#236B8E",
  TEAL_A: "#ACEAD7", TEAL_B: "#76DDC0", TEAL_C: "#5CD0B3", TEAL_D: "#55C1A7", TEAL_E: "#49A88F",
  GREEN_A: "#C9E2AE", GREEN_B: "#A6CF8C", GREEN_C: "#83C167", GREEN_D: "#77B05D", GREEN_E: "#699C52",
  YELLOW_A: "#FFF1B6", YELLOW_B: "#FFEA94", YELLOW_C: "#FFFF00", YELLOW_D: "#F4D345", YELLOW_E: "#E8C11C",
  GOLD_A: "#F7C797", GOLD_B: "#F9B775", GOLD_C: "#F0AC5F", GOLD_D: "#E1A158", GOLD_E: "#C78D46",
  RED_A: "#F7A1A3", RED_B: "#FF8080", RED_C: "#FC6255", RED_D: "#E65A4C", RED_E: "#CF5044",
  MAROON_A: "#ECABC1", MAROON_B: "#EC92AB", MAROON_C: "#C55F73", MAROON_D: "#A24D61", MAROON_E: "#94424F",
  PURPLE_A: "#CAA3E8", PURPLE_B: "#B189C6", PURPLE_C: "#9A72AC", PURPLE_D: "#715582", PURPLE_E: "#644172",
  PINK: "#D147BD", LIGHT_PINK: "#DC75CD", ORANGE: "#FF862F", LIGHT_BROWN: "#CD853F", DARK_BROWN: "#8B4513",
  GRAY_BROWN: "#736357", PURE_RED: "#FF0000", PURE_GREEN: "#00FF00", PURE_BLUE: "#0000FF",
};
for (const base of ["BLUE", "TEAL", "GREEN", "YELLOW", "GOLD", "RED", "MAROON", "PURPLE", "GRAY"]) PALETTE[base] = PALETTE[base + "_C"];
Object.assign(PALETTE, { LIGHT_GRAY: PALETTE.GRAY_B, LIGHTER_GRAY: PALETTE.GRAY_A, DARK_GRAY: PALETTE.GRAY_D, DARKER_GRAY: PALETTE.GRAY_E, DARK_BLUE: PALETTE.BLUE_E });
for (const k of Object.keys(PALETTE)) if (k.includes("GRAY")) PALETTE[k.replace("GRAY", "GREY")] = PALETTE[k];
const CSS = { red: "RED", green: "GREEN", blue: "BLUE", yellow: "YELLOW", orange: "ORANGE", purple: "PURPLE", pink: "PINK", white: "WHITE", black: "BLACK", gray: "GRAY", grey: "GRAY", teal: "TEAL", gold: "GOLD", maroon: "MAROON",
  cyan: "#00FFFF", magenta: "#FF00FF", brown: "#8B4513", navy: "#000080", lime: "#32CD32", violet: "#8F00FF", indigo: "#4B0082", silver: "#C0C0C0", transparent: "#000000" };
function hex2(n) { return Math.round(clamp(n, 0, 1) * 255).toString(16).padStart(2, "0"); }
function rgb2hex(c) { return "#" + hex2(c[0]) + hex2(c[1]) + hex2(c[2]); }
function parseColor(c, who) {
  if (c instanceof Mobject) return c._color();
  if (Array.isArray(c) && c.length >= 3) { const big = c.some((x) => x > 1); return c.slice(0, 3).map((x) => (big ? x / 255 : x)); }
  if (typeof c !== "string") throw new Error(`${who || "color"}: expected a color like BLUE or "#58C4DD", got ${describe(c)}`);
  let s = c.trim();
  if (PALETTE[s.toUpperCase()]) s = PALETTE[s.toUpperCase()];
  else if (CSS[s.toLowerCase()]) { const v = CSS[s.toLowerCase()]; s = PALETTE[v] || v; }
  let m = s.match(/^#([0-9a-f]{3})$/i);
  if (m) return m[1].split("").map((h) => parseInt(h + h, 16) / 255);
  m = s.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
  m = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (m) return [m[1], m[2], m[3]].map((x) => +x / 255);
  const sg = suggest(s.toUpperCase(), Object.keys(PALETTE));
  throw new Error(`${who || "color"}: unknown color ${JSON.stringify(c)}${sg ? ` (did you mean ${sg}?)` : ""}`);
}
function interpolateColor(a, b, t) { a = parseColor(a); b = parseColor(b); return rgb2hex([0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t)); }
function colorGradient(colors, n) {
  colors = colors.map((c) => parseColor(c));
  if (n <= 1) return [rgb2hex(colors[0])];
  return Array.from({ length: n }, (_, i) => {
    const x = (i / (n - 1)) * (colors.length - 1), j = Math.min(Math.floor(x), colors.length - 2), f = x - j;
    return colors.length === 1 ? rgb2hex(colors[0]) : rgb2hex([0, 1, 2].map((k) => colors[j][k] + (colors[j + 1][k] - colors[j][k]) * f));
  });
}
function lighten(c, t = 0.3) { return interpolateColor(c, "#FFFFFF", t); }
function darken(c, t = 0.3) { return interpolateColor(c, "#000000", t); }

// ------------------------------------------------------------------ rate functions (ManimCE definitions)
const sigmoid = (x) => 1 / (1 + Math.exp(-x));
function smooth(t, inflection = 10) { const e = sigmoid(-inflection / 2); return clamp((sigmoid(inflection * (t - 0.5)) - e) / (1 - 2 * e), 0, 1); }
const linear = (t) => t;
const rushInto = (t) => 2 * smooth(t / 2);
const rushFrom = (t) => 2 * smooth(t / 2 + 0.5) - 1;
const slowInto = (t) => Math.sqrt(1 - (1 - t) * (1 - t));
const doubleSmooth = (t) => (t < 0.5 ? 0.5 * smooth(2 * t) : 0.5 * (1 + smooth(2 * t - 1)));
const thereAndBack = (t) => smooth(t < 0.5 ? 2 * t : 2 * (1 - t));
function thereAndBackWithPause(t, pauseRatio = 1 / 3) { const a = 1 / pauseRatio; if (t < 0.5 - pauseRatio / 2) return smooth(a * t); if (t < 0.5 + pauseRatio / 2) return 1; return smooth(a - a * t); }
function runningStart(t, pull = -0.5) { const p = [0, 0, pull, pull, 1, 1, 1], n = p.length - 1; let s = 0; for (let k = 0; k <= n; k++) s += binom(n, k) * Math.pow(t, k) * Math.pow(1 - t, n - k) * p[k]; return s; }
function binom(n, k) { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return r; }
const wiggle = (t, wiggles = 2) => thereAndBack(t) * Math.sin(wiggles * Math.PI * t);
const lingering = (t) => clamp(t / 0.8, 0, 1);
const exponentialDecay = (t, halfLife = 0.1) => 1 - Math.exp(-t / halfLife);
const easeInSine = (t) => 1 - Math.cos((t * Math.PI) / 2), easeOutSine = (t) => Math.sin((t * Math.PI) / 2), easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
const easeInQuad = (t) => t * t, easeOutQuad = (t) => 1 - (1 - t) * (1 - t), easeInOutQuad = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const easeInCubic = (t) => t * t * t, easeOutCubic = (t) => 1 - Math.pow(1 - t, 3), easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeInQuart = (t) => t ** 4, easeOutQuart = (t) => 1 - (1 - t) ** 4, easeInOutQuart = (t) => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2);
const easeInExpo = (t) => (t === 0 ? 0 : Math.pow(2, 10 * t - 10)), easeOutExpo = (t) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t));
const easeInOutExpo = (t) => (t === 0 ? 0 : t === 1 ? 1 : t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2);
const easeInCirc = (t) => 1 - Math.sqrt(1 - t * t), easeOutCirc = (t) => Math.sqrt(1 - (t - 1) ** 2), easeInOutCirc = (t) => (t < 0.5 ? (1 - Math.sqrt(1 - (2 * t) ** 2)) / 2 : (Math.sqrt(1 - (-2 * t + 2) ** 2) + 1) / 2);
const C1 = 1.70158, C2 = C1 * 1.525, C3 = C1 + 1;
const easeInBack = (t) => C3 * t ** 3 - C1 * t * t, easeOutBack = (t) => 1 + C3 * (t - 1) ** 3 + C1 * (t - 1) ** 2;
const easeInOutBack = (t) => (t < 0.5 ? ((2 * t) ** 2 * ((C2 + 1) * 2 * t - C2)) / 2 : ((2 * t - 2) ** 2 * ((C2 + 1) * (t * 2 - 2) + C2) + 2) / 2);
const easeOutElastic = (t) => (t === 0 ? 0 : t === 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1);
const easeInElastic = (t) => (t === 0 ? 0 : t === 1 ? 1 : -Math.pow(2, 10 * t - 10) * Math.sin((t * 10 - 10.75) * ((2 * Math.PI) / 3)));
function easeOutBounce(t) { const n = 7.5625, d = 2.75; if (t < 1 / d) return n * t * t; if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75; if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375; return n * (t -= 2.625 / d) * t + 0.984375; }
const easeInBounce = (t) => 1 - easeOutBounce(1 - t);
const RATE_FUNCS = { smooth, linear, rushInto, rushFrom, slowInto, doubleSmooth, thereAndBack, thereAndBackWithPause, runningStart, wiggle, lingering, exponentialDecay,
  easeInSine, easeOutSine, easeInOutSine, easeInQuad, easeOutQuad, easeInOutQuad, easeInCubic, easeOutCubic, easeInOutCubic, easeInQuart, easeOutQuart, easeInOutQuart,
  easeInExpo, easeOutExpo, easeInOutExpo, easeInCirc, easeOutCirc, easeInOutCirc, easeInBack, easeOutBack, easeInOutBack, easeInElastic, easeOutElastic, easeInBounce, easeOutBounce };
function rateFn(r, who) {
  if (r === undefined || r === null) return smooth;
  if (typeof r === "function") return r;
  if (typeof r === "string") { const f = RATE_FUNCS[camel(r)]; if (f) return f; const s = suggest(camel(r), Object.keys(RATE_FUNCS)); throw new Error(`${who || "rateFunc"}: unknown rate function "${r}"${s ? ` (did you mean ${s}?)` : ""}`); }
  throw new Error(`${who || "rateFunc"}: expected a rate function like smooth or linear, got ${describe(r)}`);
}
const LUTS = [], LUT_IDX = new Map();
function lut(fn) {
  let i = LUT_IDX.get(fn);
  if (i !== undefined) return i;
  const N = 1024, v = new Array(N + 1);
  for (let k = 0; k <= N; k++) { const y = fn(k / N); v[k] = isFinite(y) ? Math.round(y * 1e6) / 1e6 : 0; }
  LUTS.push(v); i = LUTS.length - 1; LUT_IDX.set(fn, i); return i;
}

// ------------------------------------------------------------------ timeline recorder
const STATES = [];
const TRACKS = new Map();
const RETIRED = []; // tracks closed because the leaf's z-index changed
const OWNERS = new Map();
const XFS = [];
const MARKS = [];
const AUDIO = [];
let ORDER = 0;
const SC = { t: 0, roots: [], present: new Set(), hidden: new Set(), bg: [0, 0, 0], started: false };
const END = 1e9;

function snap(m) {
  if (m._snapV === m._v && m._snapIdx !== undefined) return m._snapIdx;
  const a = clamp(m.opacity, 0, 1);
  const st = { p: m.paths, f: [m.fillRGB[0], m.fillRGB[1], m.fillRGB[2], clamp(m.fillOpacity * a, 0, 1)], s: [m.strokeRGB[0], m.strokeRGB[1], m.strokeRGB[2], clamp(m.strokeOpacity * a, 0, 1)], w: m.strokeWidth };
  if (m.dash) st.d = m.dash;
  STATES.push(st);
  m._snapIdx = STATES.length - 1;
  m._snapV = m._v;
  return m._snapIdx;
}
function ownerOf(m) {
  let u = null;
  for (let p = m; p; p = p._parent) if (p._unit) u = p;
  u = u || m;
  if (!OWNERS.has(u._id)) OWNERS.set(u._id, { id: u._id, label: u._label(), text: !!u._isText, line: u._line || 0, via: u._via || 0, nolint: !!(m._noLint || u._noLint) });
  return u._id;
}
// outermost text ancestor (a Text/MathTex/... even when it sits inside a group
// or an Axes): the unit for the text-overlap lint. 0 = not text.
function textOwnerOf(m) {
  let u = null, top = null, root = null;
  for (let p = m; p; p = p._parent) { if (p._isText) u = p; if (p._unit) top = p; root = p; }
  if (!u) return 0;
  if (!OWNERS.has(u._id)) {
    const inner = u._label(), outer = root && root !== u && !root._isText ? root : null;
    let label = inner, line = u._line || 0, via = u._via || 0;
    if (outer && !line) { label = `${inner} in ${outer._label()}`; line = outer._line || 0; via = outer._via || 0; }
    OWNERS.set(u._id, { id: u._id, label, text: true, line, via, nolint: !!(m._noLint || u._noLint || (top && top._noLint)) });
  }
  return u._id;
}
function track(m) {
  let tr = TRACKS.get(m._id);
  if (!tr) { const tw = textOwnerOf(m); /* first: its label carries context */ tr = { id: m._id, z: m.z, o: ORDER++, own: ownerOf(m), tw, segs: [], open: null, snapV: -1 }; TRACKS.set(m._id, tr); }
  return tr;
}
function pushSeg(tr, seg) {
  while (tr.segs.length) {
    const last = tr.segs[tr.segs.length - 1];
    if (last.t1 <= seg.t0 + 1e-9) break;
    if (last.t0 >= seg.t0 - 1e-9) { tr.segs.pop(); continue; }
    last.t1 = seg.t0;
    break;
  }
  if (seg.t1 > seg.t0 + 1e-9) tr.segs.push(seg);
}
function closeStatic(m, t) {
  const tr = track(m);
  if (tr.open) { if (t > tr.open.t0 + 1e-9) pushSeg(tr, { k: "s", t0: tr.open.t0, t1: t, s: tr.open.s }); tr.open = null; }
}
function openStatic(m, t) {
  const tr = track(m);
  closeStatic(m, t);
  tr.open = { t0: t, s: snap(m) };
  tr.snapV = m._v;
}
function computePresent() {
  const s = new Set();
  const visit = (m) => { if (SC.hidden.has(m)) return; if (m.paths.length) s.add(m); for (const c of m.children) visit(c); };
  for (const r of SC.roots) visit(r);
  return s;
}
function sync() {
  if (SC.stepping) return;
  const T = SC.t;
  const now = computePresent();
  for (const m of SC.present) if (!now.has(m)) closeStatic(m, T);
  for (const m of now) {
    const tr = TRACKS.get(m._id);
    if (tr && tr.z !== m.z) { closeStatic(m, T); RETIRED.push(tr); TRACKS.delete(m._id); }
  }
  for (const m of now) { const tr = track(m); if (!tr.open || tr.snapV !== m._v) { if (!tr.open || tr.open.t0 <= T + 1e-9) openStatic(m, T); } }
  SC.present = now;
}
function isPresent(m) {
  if (m._view) return m.children.every(isPresent);
  for (let p = m; p; p = p._parent) { if (SC.hidden.has(p)) return false; if (SC.roots.includes(p)) return true; }
  return false;
}
function addRoot(m) {
  SC.started = true;
  if (m._view) { for (const x of m.children) addRoot(x); return; }
  SC.hidden.delete(m);
  if (!isPresent(m)) SC.roots.push(m);
}
// Removing hides the mobject wherever it appears in the scene (also inside
// groups that stay on screen); adding or animating it again un-hides it.
function removeRoot(m) {
  if (m._view) { for (const x of m.children) removeRoot(x); return; }
  const i = SC.roots.indexOf(m);
  if (i >= 0) SC.roots.splice(i, 1);
  SC.hidden.add(m);
  for (const d of m.family()) { const j = SC.roots.indexOf(d); if (j >= 0 && d !== m) SC.roots.splice(j, 1); }
}
