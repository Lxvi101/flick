// ------------------------------------------------------------------ text, LaTeX, numbers, code
// Em sizes match Manim CE at font_size 48: Text em = 2/3 unit, MathTex em = 1/2 unit.
const TEXT_EM = 2 / 3, TEX_EM = 0.5;
const WEIGHTS = { THIN: 100, EXTRALIGHT: 200, LIGHT: 300, NORMAL: 400, REGULAR: 400, MEDIUM: 500, SEMIBOLD: 600, BOLD: 700, EXTRABOLD: 800, HEAVY: 900, BLACK: 900 };
function weightOf(w) {
  if (w === undefined || w === null) return 400;
  if (typeof w === "number") return w;
  const k = String(w).toUpperCase().replace(/[^A-Z]/g, "");
  if (WEIGHTS[k]) return WEIGHTS[k];
  throw new Error(`weight: expected a number (100-900) or BOLD/NORMAL/LIGHT..., got ${describe(w)}`);
}
const BOLD = "BOLD", NORMAL = "NORMAL", LIGHT = "LIGHT", ITALIC = "ITALIC";
const LAYOUT_CACHE = new Map();
function layout(text, font, weight) {
  const key = font + "\0" + weight + "\0" + text;
  let d = LAYOUT_CACHE.get(key);
  if (!d) { d = JSON.parse(__host_text(text, font, weight)); LAYOUT_CACHE.set(key, d); }
  return d;
}
function glyphLeaf(paths, k, dx, dy, shear) {
  const m = internal(() => new VMobject());
  m.paths = paths.map((s) => { const o = new Array(s.length); for (let i = 0; i < s.length; i += 2) { const y = s[i + 1]; o[i] = (s[i] + y * shear) * k + dx; o[i + 1] = y * k + dy; } return o; });
  m._unit = false;
  m.fillOpacity = 1;
  m.strokeWidth = 0;
  return m;
}
function findAll(hay, needle) {
  const out = [];
  if (!needle) return out;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) out.push([i, i + needle.length]);
  return out;
}
function rangesFor(text, key) {
  const m = /^\[(-?\d*):(-?\d*)\]$/.exec(key);
  if (m) { const n = text.length; let a = m[1] === "" ? 0 : +m[1], b = m[2] === "" ? n : +m[2]; if (a < 0) a += n; if (b < 0) b += n; return [[a, b]]; }
  return findAll(text, key);
}
function wrapText(text, font, weight, maxEm) {
  return text.split("\n").map((para) => {
    const d = layout(para, font, weight);
    const xAt = new Map();
    for (const g of d.g) { const x = g.p.length ? subBBox(g.p[0])[0] : 0; if (!xAt.has(g.c) || x < xAt.get(g.c)) xAt.set(g.c, x); }
    const words = []; const re = /\S+/g; let mm;
    while ((mm = re.exec(para))) words.push([mm.index, mm.index + mm[0].length]);
    const lines = []; let lineStart = 0, lineX = 0, last = null;
    const xOf = (i) => { for (let j = i; j < para.length; j++) if (xAt.has(j)) return xAt.get(j); return d.w[0] || 0; };
    for (const [a, b] of words) {
      const xa = xOf(a), xb = b < para.length ? xOf(b) : d.w[0] || 0;
      if (last !== null && xb - lineX > maxEm) { lines.push(para.slice(lineStart, last).trim()); lineStart = a; lineX = xa; }
      last = b;
    }
    lines.push(para.slice(lineStart).trim());
    return lines.join("\n");
  }).join("\n");
}
class Text extends VGroup {
  constructor(text, o) {
    super();
    if (text instanceof Mobject) throw new Error("Text(): expected a string, got a mobject");
    o = opts(o, "Text", ["fontSize", "font", "weight", "lineSpacing", "align", "t2c", "t2w", "t2s", "slant", "italic", "gradient", "width", "height", "wrap", "maxWidth"]);
    this.text = String(text);
    this._unit = true;
    this._isText = true;
    this._desc = `Text(${JSON.stringify(short(this.text, 24))})`;
    const fs = o.fontSize ?? 48, k = (fs / 48) * TEXT_EM;
    const font = o.font || "sans", weight = weightOf(o.weight);
    this.fontSize = fs;
    let src = this.text;
    if (o.wrap || o.maxWidth) src = wrapText(src, font, weight, (o.wrap || o.maxWidth) / k);
    this._shown = src;
    const d = layout(src, font, weight);
    const ls = o.lineSpacing ?? 1;
    const align = o.align || "center";
    const shear = o.italic || o.slant === "ITALIC" || o.slant === "italic" ? 0.2 : 0;
    const maxW = Math.max(...d.w, 0);
    // per-char weight overrides need separate layout passes: lay out each weighted run alone
    const lineOff = (li) => (align === "left" ? 0 : align === "right" ? maxW - d.w[li] : (maxW - d.w[li]) / 2);
    this._glyphs = [];
    for (const g of d.g) {
      const leaf = glyphLeaf(g.p, k, lineOff(g.l) * k, -g.l * d.lh * (ls - 1) * k, shear);
      leaf._char = g.c;
      this._glyphs.push(leaf);
    }
    this.add(...this._glyphs);
    const col = parseColor(o.color ?? "WHITE", "Text color");
    for (const m of this._glyphs) { m.fillRGB = col; m.strokeRGB = col; }
    if (o.gradient) this.setColorByGradient(...o.gradient);
    if (o.t2c) for (const key of Object.keys(o.t2c)) { const c = parseColor(o.t2c[key], "t2c"); for (const m of this._charsIn(rangesFor(src, key))) { m.fillRGB = c; m.strokeRGB = c; } }
    if (o.t2s) for (const key of Object.keys(o.t2s)) if (/ital/i.test(o.t2s[key])) for (const m of this._charsIn(rangesFor(src, key))) { const b = m._bbox(), y0 = b[1]; m.paths = m.paths.map((s) => mapFlat(s, (p) => [p[0] + (p[1] - y0) * 0.2, p[1]])); }
    if (o.t2w) for (const key of Object.keys(o.t2w)) this._reweight(src, key, weightOf(o.t2w[key]), font, d, k, lineOff, ls, shear);
    this.center();
    if (o.width) this.setWidth(o.width);
    if (o.height) this.setHeight(o.height);
    this._groupStyle({ opacity: o.opacity, zIndex: o.zIndex, name: o.name, strokeWidth: o.strokeWidth, strokeColor: o.strokeColor });
  }
  _charsIn(ranges) { return this._glyphs.filter((m) => ranges.some(([a, b]) => m._char >= a && m._char < b)); }
  _reweight(src, key, w, font, d, k, lineOff, ls, shear) {
    const dw = layout(src, font, w);
    const ranges = rangesFor(src, key);
    const byChar = new Map(dw.g.map((g) => [g.c, g]));
    for (const m of this._charsIn(ranges)) {
      const g = byChar.get(m._char);
      if (!g) continue;
      const tmp = glyphLeaf(g.p, k, lineOff(g.l) * k, -g.l * d.lh * (ls - 1) * k, shear);
      // keep the glyph where the regular-weight layout put it (left aligned)
      const b0 = m._bbox(), b1 = tmp._bbox();
      m.paths = tmp.paths.map((s) => mapFlat(s, (p) => [p[0] + b0[0] - b1[0], p[1]]));
    }
  }
  getPart(s) {
    const r = rangesFor(this._shown, s);
    if (!r.length) throw new Error(`${this._label()}.getPart(${JSON.stringify(s)}): substring not found`);
    const g = new VGroup();
    g._view = true;
    g.add(...this._charsIn([r[0]]));
    g._desc = `${this._label()}.getPart(${JSON.stringify(s)})`;
    return g;
  }
  getParts(s) { return rangesFor(this._shown, s).map(([a, b]) => { const g = new VGroup(); g._view = true; g.add(...this._charsIn([[a, b]])); return g; }); }
  getPartByText(s) { return this.getPart(s); }
  get chars() { return this._glyphs; }
}
class MarkupText extends Text {
  constructor(markup, o) {
    // minimal: <b>..</b>, <i>..</i>, <span fgcolor="..">..</span> / <span color="..">
    const t2c = {}, t2w = {}, t2s = {};
    let plain = "", i = 0;
    const stack = [];
    const ranges = [];
    const re = /<(\/?)(b|i|u|span)([^>]*)>/gi;
    let m;
    while ((m = re.exec(markup))) {
      plain += markup.slice(i, m.index); i = m.index + m[0].length;
      if (!m[1]) { const col = /(?:fgcolor|color|foreground)\s*=\s*["']([^"']+)["']/i.exec(m[3]); stack.push({ tag: m[2].toLowerCase(), start: plain.length, col: col && col[1] }); }
      else { const s = stack.pop(); if (s) ranges.push(Object.assign(s, { end: plain.length })); }
    }
    plain += markup.slice(i);
    for (const r of ranges) {
      const key = `[${r.start}:${r.end}]`;
      if (r.tag === "b") t2w[key] = 700;
      if (r.tag === "i") t2s[key] = "ITALIC";
      if (r.col) t2c[key] = r.col;
    }
    super(plain.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"), Object.assign({}, o, { t2c: Object.assign(t2c, o && o.t2c), t2w, t2s }));
  }
}
class Paragraph extends Text {
  constructor(...lines) { let o = {}; if (lines.length && isPlain(lines[lines.length - 1])) o = lines.pop(); super(lines.join("\n"), Object.assign({ align: "left" }, o)); }
}

// ---- LaTeX via the bundled MathJax
const TEX_CACHE = new Map();
function texData(latex, display, who) {
  const key = (display ? "D" : "I") + latex;
  let d = TEX_CACHE.get(key);
  if (!d) {
    try { d = JSON.parse(__host_tex(latex, display)); }
    catch (e) {
      const msg = String((e && e.message) || e).replace(/^Error:\s*/, "");
      throw new Error(`${who}: LaTeX error: ${msg}\n    in: ${latex}`);
    }
    TEX_CACHE.set(key, d);
  }
  return d;
}
function texWrappable(s) {
  if (!s.trim() || /^\s*[\^_']/.test(s) || /[&]|\\\\/.test(s)) return false;
  let depth = 0;
  for (let i = 0; i < s.length; i++) { const c = s[i]; if (c === "\\") { i++; continue; } if (c === "{") depth++; else if (c === "}" && --depth < 0) return false; }
  if (depth !== 0) return false;
  const cnt = (re) => (s.match(re) || []).length;
  return cnt(/\\left\b/g) === cnt(/\\right\b/g) && cnt(/\\begin\b/g) === cnt(/\\end\b/g);
}
const TEX_ARG_SKIP = new Set(["begin", "end", "color", "cssId", "class", "style", "text", "textbf", "textit", "textrm", "mbox", "operatorname", "label", "href", "hspace", "vspace", "mathrm", "mathbf", "mathit", "mathcal", "mathbb", "mathsf", "boldsymbol"]);
function texColorize(src, map) {
  const keys = Object.keys(map).sort((a, b) => b.length - a.length);
  if (!keys.length) return src;
  let out = "", i = 0;
  while (i < src.length) {
    if (src[i] === "\\") {
      const m = /^\\([a-zA-Z]+|.)/.exec(src.slice(i));
      out += m[0]; i += m[0].length;
      if (TEX_ARG_SKIP.has(m[1])) {
        // copy optional [..] and one {...} argument verbatim
        const rest = src.slice(i);
        const am = /^\s*(\[[^\]]*\])?\s*\{/.exec(rest);
        if (am) {
          let j = am[0].length, depth = 1;
          while (j < rest.length && depth) { if (rest[j] === "\\") j++; else if (rest[j] === "{") depth++; else if (rest[j] === "}") depth--; j++; }
          out += rest.slice(0, j); i += j;
        }
      }
      continue;
    }
    const key = keys.find((k) => src.startsWith(k, i));
    if (key) { const rgb = parseColor(map[key], "t2c").map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255)).join(","); out += `{\\color[RGB]{${rgb}}${key}}`; i += key.length; continue; }
    out += src[i++];
  }
  return out;
}
class MathTex extends VGroup {
  constructor(...parts) {
    super();
    let o = {};
    if (parts.length && isPlain(parts[parts.length - 1])) o = parts.pop();
    o = opts(o, this.constructor.name, ["fontSize", "t2c", "tex2c", "texToColorMap", "substringsToIsolate", "display", "argSeparator", "tex"]);
    parts = parts.flat().map((p) => (typeof p === "number" ? String(p) : p));
    for (const p of parts) if (typeof p !== "string") throw new Error(`${this.constructor.name}(): expected LaTeX strings, got ${describe(p)}`);
    // {{ }} splits into parts like Manim
    if (parts.length === 1 && parts[0].includes("{{")) parts = parts[0].split(/\{\{|\}\}/).filter((s) => s.length);
    this.texStrings = parts;
    this._unit = true;
    this._isText = true;
    this._desc = `${this.constructor.name}(${JSON.stringify(short(parts.join(" "), 28))})`;
    const fs = o.fontSize ?? 48;
    this.fontSize = fs;
    const em = (fs / 48) * TEX_EM;
    const t2c = o.t2c || o.tex2c || o.texToColorMap || null;
    const display = o.display ?? this._display();
    const wrapped = parts.map((p) => parts.length > 1 && texWrappable(p));
    const src = parts.map((p, i) => { const q = this._prep(t2c ? texColorize(p, t2c) : p); return wrapped[i] ? `\\cssId{fp${i}}{${q}}` : q; }).join(o.argSeparator ?? " ");
    const data = texData(src, display, this._desc);
    this._data = data;
    const col = parseColor(o.color ?? "WHITE", "MathTex color");
    const groups = parts.map(() => internal(() => new VGroup()));
    let cur = -1;
    const firstUnwrappedAfter = (c) => { for (let j = c + 1; j < parts.length; j++) if (!wrapped[j]) return j; for (let j = parts.length - 1; j >= 0; j--) if (!wrapped[j]) return j; return Math.max(0, c); };
    for (const g of data.g) {
      const leaf = glyphLeaf(g.p, em, 0, 0, 0);
      const c = g.col ? g.col : col;
      leaf.fillRGB = c; leaf.strokeRGB = c;
      if (g.sw > 0) { leaf.fillOpacity = 0; leaf.strokeWidth = (g.sw * em) / 0.01; }
      let pi;
      if (parts.length === 1) pi = 0;
      else if (g.part >= 0 && g.part < parts.length) { pi = g.part; cur = g.part; }
      else pi = firstUnwrappedAfter(cur);
      groups[pi].add(leaf);
    }
    groups.forEach((g, i) => { g._unit = false; g._desc = `${this.constructor.name} part ${JSON.stringify(short(parts[i], 20))}`; });
    this.add(...groups);
    this.center();
    this._groupStyle(o);
  }
  _display() { return true; }
  _prep(s) { return s; }
  getPartByTex(s) {
    const i = this.texStrings.findIndex((p) => p === s);
    const j = i >= 0 ? i : this.texStrings.findIndex((p) => p.includes(s));
    if (j < 0) throw new Error(`${this._label()}.getPartByTex(${JSON.stringify(s)}): no part contains it. Parts: ${JSON.stringify(this.texStrings)}. Split the formula into parts, e.g. MathTex("a^2", "+", "b^2") or "{{a^2}} + {{b^2}}".`);
    return this.children[j];
  }
  getPartsByTex(s) { return this.texStrings.map((p, i) => (p.includes(s) ? this.children[i] : null)).filter(Boolean); }
  setColorByTex(s, color) { for (const p of this.getPartsByTex(s)) p.setColor(color); return this; }
  get glyphs() { return this.drawables(); }
}
class Tex extends MathTex {
  _display() { return false; }
  _prep(s) {
    // text mode with $...$ math, like LaTeX
    const segs = s.split(/(\$\$?[^$]*\$\$?)/);
    return segs.map((q) => (q.startsWith("$") ? q.replace(/^\$\$?|\$\$?$/g, "") : q ? `\\text{${q.replace(/([{}])/g, "\\$1")}}` : "")).join("");
  }
}
class SingleStringMathTex extends MathTex {}

// ---- numbers (glyph atlas: digits never jitter)
const NUM_ATLAS = new Map();
function numGlyph(ch, fontSpec) {
  const key = fontSpec + ch;
  let a = NUM_ATLAS.get(key);
  if (a) return a;
  if (fontSpec === "tex") {
    const tex = ch === "-" ? "-" : ch === "," ? "{,}" : ch === " " ? "\\ " : ch;
    const d = texData(tex, false, "DecimalNumber");
    a = { g: d.g, w: ch === "-" ? d.w * 0.75 : d.w, em: TEX_EM, dx: ch === "-" ? -d.w * 0.1 : 0 };
  } else {
    const d = layout(ch, fontSpec, 400);
    a = { g: d.g, w: d.w[0] || 0.3, em: TEXT_EM, dx: 0 };
  }
  NUM_ATLAS.set(key, a);
  return a;
}
function formatNumber(v, o) {
  const dp = o.numDecimalPlaces;
  let s = Math.abs(v).toFixed(dp);
  if (o.groupWithCommas) { const [ip, fp] = s.split("."); s = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (fp !== undefined ? "." + fp : ""); }
  const neg = v < 0 && +Math.abs(v).toFixed(dp) !== 0;
  return (neg ? "-" : o.includeSign ? "+" : "") + s;
}
class DecimalNumber extends VGroup {
  constructor(value = 0, o) {
    super();
    o = opts(o, this.constructor.name, ["numDecimalPlaces", "includeSign", "groupWithCommas", "fontSize", "unit", "edgeToFix", "font", "mobClass"]);
    this._o = { numDecimalPlaces: o.numDecimalPlaces ?? this._defaultPlaces(), includeSign: !!o.includeSign, groupWithCommas: o.groupWithCommas ?? true, unit: o.unit || null, font: o.font || "tex" };
    this._unit = true;
    this._isText = true;
    this.fontSize = o.fontSize ?? 48;
    const em = (this.fontSize / 48) * (this._o.font === "tex" ? TEX_EM : TEXT_EM);
    this._refs = [[0, 0, 0], [em, 0, 0]];
    this._edge = o.edgeToFix ? V(o.edgeToFix) : LEFT;
    this._numColor = parseColor(o.color ?? "WHITE", "DecimalNumber color");
    this.value = +value;
    this._build();
    this.center();
    this._groupStyle(o);
  }
  _defaultPlaces() { return 2; }
  get _desc() { return `${this.constructor.name}(${formatNumber(this.value, this._o)})`; }
  set _desc(v) {}
  _build() {
    const s = formatNumber(this.value, this._o);
    const a = this._refs[0], b = this._refs[1];
    const ex = [b[0] - a[0], b[1] - a[1]], ey = [-ex[1], ex[0]];
    const glyphs = [];
    let pen = 0;
    const put = (atlas) => {
      for (const g of atlas.g) glyphs.push(g.p.map((sp) => { const o2 = new Array(sp.length); for (let i = 0; i < sp.length; i += 2) { const x = sp[i] + pen + atlas.dx, y = sp[i + 1]; o2[i] = a[0] + ex[0] * x + ey[0] * y; o2[i + 1] = a[1] + ex[1] * x + ey[1] * y; } return o2; }));
      pen += atlas.w;
    };
    for (const ch of s) put(numGlyph(ch, this._o.font));
    if (this._o.unit) { const d = texData(this._o.unit, false, "DecimalNumber unit"); put({ g: d.g, w: d.w, dx: 0.08 }); }
    // anchor: LEFT keeps the left end fixed, RIGHT the right end, ORIGIN the center
    const shiftEm = this._edge[0] > 0 ? -pen : this._edge[0] === 0 ? -pen / 2 : 0;
    const sx = ex[0] * shiftEm, sy = ex[1] * shiftEm;
    while (this.children.length < glyphs.length) { const m = internal(() => new VMobject()); m._unit = false; m.fillOpacity = 1; m.strokeWidth = 0; m.fillRGB = this._numColor; m.strokeRGB = this._numColor; m.opacity = this.children.length ? this.children[0].opacity : 1; m.z = this.z; this.children.push(m); m._parent = this; }
    if (this.children.length > glyphs.length) this.children.length = glyphs.length;
    glyphs.forEach((p, i) => { const m = this.children[i]; m.paths = sx || sy ? p.map((sp) => mapFlat(sp, (q) => [q[0] + sx, q[1] + sy])) : p; m._touch(); });
    this._reindex();
    this._touch();
    return this;
  }
  setColor(c) { this._numColor = parseColor(c, "setColor"); return super.setColor(c); }
  setValue(v) {
    if (typeof v !== "number" || !isFinite(v)) throw new Error(`${this.constructor.name}.setValue(): expected a finite number, got ${describe(v)}`);
    this.value = v;
    return this._build();
  }
  getValue() { return this.value; }
  incrementValue(d) { return this.setValue(this.value + d); }
  _copyLeafState(o) { super._copyLeafState(o); if (o._refs) this._refs = o._refs.map((p) => p.slice()); if (o.value !== undefined) this.value = o.value; return this; }
}
class Integer extends DecimalNumber {
  _defaultPlaces() { return 0; }
  setValue(v) { return super.setValue(Math.round(v)); }
}
class Variable extends VGroup {
  constructor(value, label, o) {
    super();
    o = opts(o, "Variable", ["numDecimalPlaces", "fontSize", "varType"]);
    this.label = label instanceof Mobject ? label : new MathTex(String(label), { fontSize: o.fontSize });
    this.equals = new MathTex("=", { fontSize: o.fontSize });
    const Cls = o.varType === "Integer" || o.varType === Integer ? Integer : DecimalNumber;
    this.value = new Cls(value, { numDecimalPlaces: o.numDecimalPlaces, fontSize: o.fontSize });
    this.tracker = new ValueTracker(value);
    this.add(this.label, this.equals, this.value).arrange(RIGHT, { buff: 0.15 });
    this.value.addUpdater((m) => m.setValue(this.tracker.getValue()));
    if (o.color) this.setColor(o.color);
  }
}

// ---- code blocks
const CODE_THEME = { keyword: "#C678DD", string: "#98C379", comment: "#7F848E", number: "#D19A66", func: "#61AFEF", type: "#E5C07B", op: "#56B6C2", text: "#ABB2BF", bg: "#282C34", lineNo: "#4B5263" };
const KW = {
  python: "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield self print len range",
  js: "await break case catch class const continue debugger default delete do else export extends false finally for function if import in instanceof let new null return super switch this throw true try typeof undefined var void while with yield async of",
  rust: "as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while",
  c: "auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while bool true false nullptr class public private protected template typename namespace using new delete std include define",
  go: "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false",
};
KW.javascript = KW.ts = KW.typescript = KW.js; KW.py = KW.python; KW.cpp = KW["c++"] = KW.java = KW.c; KW.rs = KW.rust;
function tokenize(code, lang) {
  const kws = new Set((KW[lang] || KW.python).split(" "));
  const hash = /^(python|py|bash|sh|ruby|r|yaml)$/.test(lang);
  const re = new RegExp([
    hash ? "#[^\\n]*" : "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/",
    '"""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'|`(?:\\\\.|[^`\\\\])*`',
    "\\b\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?\\b|\\b0x[0-9a-f]+\\b",
    "[A-Za-z_][A-Za-z0-9_]*",
    "[+\\-*/%=<>!&|^~?:]+",
  ].map((s) => "(" + s + ")").join("|"), "gi");
  const toks = [];
  let m;
  while ((m = re.exec(code))) {
    let kind = "text";
    if (m[1]) kind = "comment"; else if (m[2]) kind = "string"; else if (m[3]) kind = "number";
    else if (m[4]) { const after = code.slice(re.lastIndex).match(/^\s*\(/); kind = kws.has(m[4]) ? "keyword" : after ? "func" : /^[A-Z]/.test(m[4]) ? "type" : "text"; }
    else if (m[5]) kind = "op";
    toks.push([m.index, m.index + m[0].length, kind]);
  }
  return toks;
}
class Code extends VGroup {
  constructor(code, o) {
    super();
    if (isPlain(code)) { o = code; code = o.code; }
    o = opts(o, "Code", ["code", "language", "fontSize", "lineNumbers", "background", "padding", "font", "theme", "tabWidth", "file"]);
    if (o.file) code = __host_read(o.file);
    code = String(code).replace(/\t/g, " ".repeat(o.tabWidth ?? 4)).replace(/\s+$/, "");
    // strip common indentation
    const lines = code.split("\n");
    const ind = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
    code = lines.map((l) => l.slice(isFinite(ind) ? ind : 0)).join("\n");
    this.code = code;
    this._unit = true;
    this._isText = true;
    this._desc = `Code(${JSON.stringify(short(code, 20))})`;
    const theme = Object.assign({}, CODE_THEME, o.theme || {});
    const lang = (o.language || "python").toLowerCase();
    const fs = o.fontSize ?? 24, k = (fs / 48) * TEXT_EM;
    const d = layout(code, o.font || "mono", 400);
    const kinds = new Array(code.length).fill("text");
    for (const [a, b, kind] of tokenize(code, lang)) for (let i = a; i < b; i++) kinds[i] = kind;
    const nLines = code.split("\n").length;
    const lineGroups = Array.from({ length: nLines }, (_, i) => { const g = internal(() => new VGroup()); g._desc = `Code line ${i + 1}`; return g; });
    const gutter = o.lineNumbers ? (String(nLines).length + 1.5) * 0.6 : 0;
    for (const g of d.g) {
      const leaf = glyphLeaf(g.p, k, gutter * k, 0, 0);
      const c = parseColor(theme[kinds[g.c]] || theme.text);
      leaf.fillRGB = c; leaf.strokeRGB = c;
      lineGroups[g.l].add(leaf);
    }
    this.lines = new VGroup(...lineGroups);
    this.lines._unit = false;
    for (const g of lineGroups) g._unit = false;
    if (o.lineNumbers) {
      this.lineNumbers = new VGroup();
      this.lineNumbers._unit = false;
      for (let i = 0; i < nLines; i++) {
        const nd = layout(String(i + 1), o.font || "mono", 400);
        const w = nd.w[0];
        const grp = internal(() => new VGroup());
        for (const g of nd.g) { const leaf = glyphLeaf(g.p, k, (gutter - 1.2 - w) * k, -i * d.lh * k, 0); leaf.fillRGB = parseColor(theme.lineNo); grp.add(leaf); }
        grp._unit = false;
        this.lineNumbers.add(grp);
      }
    }
    const content = this.lineNumbers ? new VGroup(this.lineNumbers, this.lines) : new VGroup(this.lines);
    content._unit = false;
    if (o.background !== false && o.background !== "none") {
      const pad = o.padding ?? 0.3;
      const b = content._bbox();
      const top = d.asc * k, bottom = -(nLines - 1) * d.lh * k + d.desc * k;
      const x0 = Math.min(b[0], 0), x1 = Math.max(b[2], x0 + 0.5);
      this.background = internal(() => new RoundedRectangle({ width: x1 - x0 + 2 * pad, height: top - bottom + 2 * pad, cornerRadius: 0.15, fillColor: theme.bg, fillOpacity: 1, strokeWidth: 0 }));
      this.background.moveTo([(x0 + x1) / 2, (top + bottom) / 2]);
      this.background._unit = false;
      this.add(this.background);
    }
    this.add(content);
    this.center();
    this._groupStyle(o);
  }
  line(n) {
    const g = this.lines.children[n - 1];
    if (!g) throw new Error(`Code.line(${n}): lines are numbered 1..${this.lines.children.length}`);
    return g;
  }
  get codeLines() { return this.lines; }
}

// ---- titles, lists, tables, matrices
class Title extends VGroup {
  constructor(text, o) {
    super();
    o = opts(o, "Title", ["fontSize", "underline", "includeUnderline", "weight", "font", "buff", "matchUnderlineWidthToText", "underlineBuff"]);
    this.text = text instanceof Mobject ? text : new Text(String(text), { fontSize: o.fontSize ?? 48, weight: o.weight, font: o.font, color: o.color });
    this.add(this.text);
    this.text.toEdge(UP, o.buff ?? MED_SMALL_BUFF + 0.15);
    if (o.underline !== false && o.includeUnderline !== false) {
      const w = o.matchUnderlineWidthToText ? this.text.getWidth() : FW - 2;
      const y = this.text.getBottom()[1] - (o.underlineBuff ?? MED_SMALL_BUFF);
      this.underline = new Line([-w / 2, y], [w / 2, y], { color: o.color ?? "WHITE", strokeWidth: 3 });
      this.underline.setX(this.text.getX());
      this.add(this.underline);
    }
    this._unit = true;
    this._isText = true;
    this._desc = `Title(${JSON.stringify(short(String(text), 20))})`;
  }
}
function textish(x, o) {
  if (x instanceof Mobject) return x;
  const s = String(x);
  if (/^\$.*\$$/.test(s)) return new MathTex(s.slice(1, -1), o);
  if (/\$[^$]+\$/.test(s)) return new Tex(s, o);
  return new Text(s, o);
}
class BulletedList extends VGroup {
  constructor(...items) {
    super();
    let o = {};
    if (items.length && isPlain(items[items.length - 1])) o = items.pop();
    o = opts(o, "BulletedList", ["fontSize", "buff", "bullet", "dotScale"]);
    items = items.flat();
    const fs = o.fontSize ?? 36;
    for (const it of items) {
      const t = textish(it, { fontSize: fs, color: o.color });
      if (t instanceof Text && t._glyphs) { const ln = t.text.split("\n"); if (ln.length > 1) { t.paths; } }
      const dot = internal(() => new Dot({ radius: 0.05 * (fs / 36) * (o.dotScale ?? 1), color: o.color ?? "WHITE" }));
      const row = new VGroup(dot, t);
      t.nextTo(dot, RIGHT, 0.25);
      dot.setY(t.getTop()[1] - 0.17 * (fs / 36));
      row._unit = true; row._isText = true; row._desc = `item(${JSON.stringify(short(String(it), 16))})`;
      this.add(row);
    }
    this.arrange(DOWN, { buff: o.buff ?? 0.3, alignedEdge: LEFT });
    this._unit = false;
  }
  item(i) { return this.children[i]; }
}
class Table extends VGroup {
  constructor(rows, o) {
    super();
    o = opts(o, "Table", ["rowLabels", "colLabels", "includeOuterLines", "hBuff", "vBuff", "fontSize", "lineColor", "lineWidth", "headerColor", "elementToMobject"]);
    if (!Array.isArray(rows) || !rows.every(Array.isArray)) throw new Error("Table(): expected a 2D array like [[\"a\", \"b\"], [\"c\", \"d\"]]");
    const fs = o.fontSize ?? 30;
    const mk = (x, hdr) => (x instanceof Mobject ? x : textish(String(x), { fontSize: fs, color: hdr && o.headerColor ? o.headerColor : o.color, weight: hdr ? "BOLD" : undefined }));
    let grid = rows.map((r) => r.map((x) => mk(x, false)));
    if (o.colLabels) grid.unshift(o.colLabels.map((x) => mk(x, true)));
    if (o.rowLabels) grid = grid.map((r, i) => [o.colLabels && i === 0 ? internal(() => new VGroup()) : mk(o.rowLabels[o.colLabels ? i - 1 : i], true), ...r]);
    const nr = grid.length, nc = Math.max(...grid.map((r) => r.length));
    const hb = o.hBuff ?? 0.6, vb = o.vBuff ?? 0.35;
    const cw = Array.from({ length: nc }, (_, c) => Math.max(...grid.map((r) => (r[c] ? r[c].getWidth() : 0))) + hb);
    const rh = grid.map((r) => Math.max(...r.map((m) => m.getHeight()), 0.3) + vb);
    const W = cw.reduce((a, b) => a + b, 0), H = rh.reduce((a, b) => a + b, 0);
    this.entries = new VGroup();
    this.entries._unit = false;
    let y = H / 2;
    for (let r = 0; r < nr; r++) {
      let x = -W / 2;
      for (let c = 0; c < nc; c++) { const m = grid[r][c]; if (m) { m.moveTo([x + cw[c] / 2, y - rh[r] / 2]); this.entries.add(m); } x += cw[c]; }
      y -= rh[r];
    }
    this._grid = grid;
    this.lines = new VGroup();
    this.lines._unit = false;
    const lc = o.lineColor ?? "GRAY_B", lw = o.lineWidth ?? 2;
    const outer = o.includeOuterLines ?? false;
    INTERNAL++;
    try {
      let yy = H / 2;
      for (let r = 0; r <= nr; r++) { if ((r > 0 && r < nr) || outer) this.lines.add(new Line([-W / 2, yy], [W / 2, yy], { color: lc, strokeWidth: lw })); if (r < nr) yy -= rh[r]; }
      let xx = -W / 2;
      for (let c = 0; c <= nc; c++) { if ((c > 0 && c < nc) || outer) this.lines.add(new Line([xx, H / 2], [xx, -H / 2], { color: lc, strokeWidth: lw })); if (c < nc) xx += cw[c]; }
    } finally { INTERNAL--; }
    for (const l of this.lines.children) l._unit = false;
    this.add(this.lines, this.entries);
    this._unit = false;
  }
  cell(r, c) { const row = this._grid[r]; if (!row || !row[c]) throw new Error(`Table.cell(${r}, ${c}): out of range (${this._grid.length} rows × ${this._grid[0].length} cols, 0-based, labels included)`); return row[c]; }
  getEntries() { return this.entries; }
  getRows() { return this._grid.map((r) => viewGroup(r)); }
  getColumns() { return this._grid[0].map((_, c) => viewGroup(this._grid.map((r) => r[c]).filter(Boolean))); }
  getHorizontalLines() { return this.lines; }
}
class Matrix extends VGroup {
  constructor(rows, o) {
    super();
    o = opts(o, "Matrix", ["fontSize", "bracket", "brackets", "elementToMobject"]);
    if (!Array.isArray(rows) || !rows.every(Array.isArray)) throw new Error("Matrix(): expected a 2D array like [[1, 2], [3, 4]]");
    const env = { "[": "bmatrix", "(": "pmatrix", "|": "vmatrix", "": "matrix", "{": "Bmatrix" }[o.bracket ?? o.brackets ?? "["] || "bmatrix";
    let n = 0;
    const body = rows.map((r) => r.map((x) => `\\cssId{fp${n++}}{${String(x)}}`).join(" & ")).join(" \\\\ ");
    const fs = o.fontSize ?? 48;
    const data = texData(`\\begin{${env}} ${body} \\end{${env}}`, true, "Matrix");
    const em = (fs / 48) * TEX_EM;
    const col = parseColor(o.color ?? "WHITE");
    const cells = Array.from({ length: n }, () => internal(() => new VGroup()));
    this.brackets = internal(() => new VGroup());
    for (const g of data.g) {
      const leaf = glyphLeaf(g.p, em, 0, 0, 0);
      leaf.fillRGB = g.col || col; leaf.strokeRGB = g.col || col;
      if (g.sw > 0) { leaf.fillOpacity = 0; leaf.strokeWidth = (g.sw * em) / 0.01; }
      (g.part >= 0 && g.part < n ? cells[g.part] : this.brackets).add(leaf);
    }
    for (const c of cells) { c._unit = true; c._isText = true; }
    this._cols = rows[0].length;
    this.entries = new VGroup(...cells);
    this.entries._unit = false;
    this.brackets._unit = false;
    this.add(this.entries, this.brackets);
    this.center();
    this._unit = true;
    this._isText = true;
    this._desc = "Matrix";
  }
  getEntries() { return this.entries; }
  getRows() { const out = []; for (let i = 0; i < this.entries.length; i += this._cols) out.push(viewGroup(this.entries.children.slice(i, i + this._cols))); return out; }
  getColumns() { const out = []; for (let c = 0; c < this._cols; c++) out.push(viewGroup(this.entries.children.filter((_, i) => i % this._cols === c))); return out; }
  getBrackets() { return this.brackets; }
  entry(r, c) { return this.entries.children[r * this._cols + c]; }
}
