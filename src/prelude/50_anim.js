// ------------------------------------------------------------------ animations
// Every animation is recorded, not run: emit() writes pure-function-of-t
// segments for the Rust renderer. Only when updaters (or stepped animations
// like UpdateFromAlphaFunc) are involved does play() step frame by frame in JS.
function grab(m) {
  const f = { paths: m.paths, fillRGB: m.fillRGB, fillOpacity: m.fillOpacity, strokeRGB: m.strokeRGB, strokeOpacity: m.strokeOpacity, strokeWidth: m.strokeWidth, opacity: m.opacity, dash: m.dash };
  if (m._snapV === m._v && m._snapIdx !== undefined) f._si = m._snapIdx;
  return f;
}
function withF(f, o) { const g = Object.assign({}, f, o); delete g._si; return g; }
function put(m, f) {
  m.paths = f.paths; m.fillRGB = f.fillRGB; m.fillOpacity = f.fillOpacity; m.strokeRGB = f.strokeRGB; m.strokeOpacity = f.strokeOpacity; m.strokeWidth = f.strokeWidth; m.opacity = f.opacity; m.dash = f.dash;
  m._touch();
  if (f._si !== undefined) { m._snapIdx = f._si; m._snapV = m._v; }
}
function snapF(f) {
  if (f._si !== undefined) return f._si;
  const a = clamp(f.opacity, 0, 1);
  const st = { p: f.paths, f: [f.fillRGB[0], f.fillRGB[1], f.fillRGB[2], clamp(f.fillOpacity * a, 0, 1)], s: [f.strokeRGB[0], f.strokeRGB[1], f.strokeRGB[2], clamp(f.strokeOpacity * a, 0, 1)], w: f.strokeWidth };
  if (f.dash) st.d = f.dash;
  STATES.push(st);
  return (f._si = STATES.length - 1);
}
function pathsCenter(P) { const b = pathsBBox(P, null); return b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : [0, 0]; }
function pointSub(c) { return [c[0], c[1], c[0], c[1], c[0], c[1], c[0], c[1]]; }
function refine(s, n) {
  const k = (s.length - 2) / 6;
  if (k <= 0) { const out = [s[0], s[1]]; for (let i = 0; i < n; i++) out.push(s[0], s[1], s[0], s[1], s[0], s[1]); return out; }
  const counts = new Array(k).fill(0);
  for (let i = 0; i < n; i++) counts[Math.floor((i * k) / n)]++;
  const out = [s[0], s[1]];
  for (let c = 0; c < k; c++) for (let j = 0; j < counts[c]; j++) out.push(...splitCubicFlat(s, c * 6, j / counts[c], (j + 1) / counts[c]).slice(2));
  return out;
}
function alignPaths(A, B) {
  A = A.filter((s) => s.length >= 2); B = B.filter((s) => s.length >= 2);
  if (!A.length && !B.length) return [[], []];
  if (!A.length) A = [pointSub(pathsCenter(B))];
  if (!B.length) B = [pointSub(pathsCenter(A))];
  const n = Math.max(A.length, B.length), ca = pathsCenter(A), cb = pathsCenter(B);
  A = A.slice(); B = B.slice();
  while (A.length < n) A.push(pointSub(ca));
  while (B.length < n) B.push(pointSub(cb));
  const A2 = [], B2 = [];
  for (let i = 0; i < n; i++) {
    let a = A[i].length < 8 ? pointSub(A[i]) : A[i], b = B[i].length < 8 ? pointSub(B[i]) : B[i];
    const ka = (a.length - 2) / 6, kb = (b.length - 2) / 6;
    if (ka < kb) a = refine(a, kb); else if (kb < ka) b = refine(b, ka);
    A2.push(a); B2.push(b);
  }
  return [A2, B2];
}
function lerpPaths(A, B, t, arc) {
  if (!arc) return A.map((a, i) => { const b = B[i], o = new Array(a.length); for (let j = 0; j < a.length; j++) o[j] = a[j] + (b[j] - a[j]) * t; return o; });
  const tn = Math.tan(arc / 2), c = Math.cos(arc * t), s = Math.sin(arc * t);
  return A.map((a, i) => {
    const b = B[i], o = new Array(a.length);
    for (let j = 0; j < a.length; j += 2) {
      const vx = b[j] - a[j], vy = b[j + 1] - a[j + 1];
      const cx = a[j] + vx / 2 - vy / (2 * tn), cy = a[j + 1] + vy / 2 + vx / (2 * tn);
      const dx = a[j] - cx, dy = a[j + 1] - cy;
      o[j] = cx + dx * c - dy * s; o[j + 1] = cy + dx * s + dy * c;
    }
    return o;
  });
}
function putLerp(m, a, b, t, arc, cache) {
  let al = cache.get(m);
  if (!al) { al = alignPaths(a.paths, b.paths); cache.set(m, al); }
  if (t <= 0 && !arc) { put(m, a); return; }
  if (t >= 1 && !arc) { put(m, b); return; }
  m.paths = lerpPaths(al[0], al[1], t, arc);
  const L = (x, y) => x + (y - x) * t;
  m.fillRGB = [0, 1, 2].map((i) => L(a.fillRGB[i], b.fillRGB[i]));
  m.strokeRGB = [0, 1, 2].map((i) => L(a.strokeRGB[i], b.strokeRGB[i]));
  m.fillOpacity = L(a.fillOpacity * a.opacity, b.fillOpacity * b.opacity);
  m.strokeOpacity = L(a.strokeOpacity * a.opacity, b.strokeOpacity * b.opacity);
  m.opacity = 1;
  m.strokeWidth = L(a.strokeWidth, b.strokeWidth);
  m.dash = t < 0.5 ? a.dash : b.dash;
  m._touch();
}
function mapM(s, M) { const o = new Array(s.length); for (let i = 0; i < s.length; i += 2) { const x = s[i], y = s[i + 1]; o[i] = M[0] * x + M[2] * y + M[4]; o[i + 1] = M[1] * x + M[3] * y + M[5]; } return o; }
function matMul(A, B) { return [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]]; }
function rotM(a, c) { const cs = Math.cos(a), sn = Math.sin(a); return [cs, sn, -sn, cs, c[0] - cs * c[0] + sn * c[1], c[1] - sn * c[0] - cs * c[1]]; }
function scaleM(k, c) { return [k, 0, 0, k, c[0] * (1 - k), c[1] * (1 - k)]; }
function transM(d) { return [1, 0, 0, 1, d[0], d[1]]; }

const ANIM_KEYS = ["runTime", "duration", "rateFunc", "lagRatio", "remover", "introducer", "pathArc", "name", "suspendMobjectUpdating"];
SC.overlay = new Set();
class Animation {
  constructor(mob, o) {
    const who = this.constructor.name;
    if (mob === undefined) throw new Error(`${who}(): expected a mobject, got undefined (a variable that was never set, or an index past the end of a group?)`);
    if (Array.isArray(mob) && mob.length && mob.flat(Infinity).every((x) => x instanceof Mobject)) mob = multiMob(mob.flat(Infinity));
    if (mob !== null && !(mob instanceof Mobject)) {
      const hint = mob && mob.__animate ? " (an .animate builder can't be wrapped: pass it to play() directly)" : Array.isArray(mob) ? " (wrap several mobjects in a VGroup(...))" : typeof mob === "string" ? ` (make a mobject first, e.g. ${who}(Text(${JSON.stringify(mob)})))` : "";
      throw new Error(`${who}(): expected a mobject, got ${describe(mob)}${hint}`);
    }
    this.mob = mob || null;
    this.o = opts(o, who, ANIM_KEYS.concat(this.constructor.K || []));
    this.runTime = this.o.runTime ?? this.o.duration ?? this.defRunTime();
    if (typeof this.runTime !== "number" || !(this.runTime >= 0)) throw new Error(`${who}: runTime must be a number >= 0, got ${describe(this.runTime)}`);
    this.rateFunc = rateFn(this.o.rateFunc ?? this.defRate(), who + " rateFunc");
    this.lagRatio = this.o.lagRatio ?? this.defLag();
    this.pathArc = this.o.pathArc ?? 0;
    this.remover = this.o.remover ?? this.defRemover();
    this._line = userLine();
    this._via = LAST_VIA;
    this.stepped = false;
  }
  defRunTime() { return 1; }
  defRate() { return smooth; }
  defLag() { return 0; }
  defRemover() { return false; }
  label() { return `${this.constructor.name}(${this.mob ? this.mob._label() : ""})`; }
  totalTime() { return this.runTime; }
  schedule(t0, k) { this.t0 = t0; this.t1 = t0 + this.runTime * k; }
  flatten() { return [this]; }
  windows(n) {
    const lag = this.lagRatio, full = (n - 1) * lag + 1;
    return Array.from({ length: n }, (_, i) => [(i * lag) / full, (i * lag + 1) / full]);
  }
  abs(w) { const D = this.t1 - this.t0; return [this.t0 + w[0] * D, this.t0 + w[1] * D]; }
  local(alpha, w) { return w[1] > w[0] ? clamp((alpha - w[0]) / (w[1] - w[0]), 0, 1) : alpha >= w[1] ? 1 : 0; }
  _suspend(d) { if (this.mob && this.o.suspendMobjectUpdating !== false) for (const m of this.mob.family()) m._suspended = (m._suspended || 0) + d; }
  begin() {
    if (this.mob && !this.noAdd) {
      const src = this.mob._transformedInto;
      if (src && !isPresent(this.mob) && isPresent(src)) warn(`${this.mob._label()} was the target of Transform(${src._label()}, ...): ${src._label()} now looks like it, but ${this.mob._label()} itself was never added, so animating it shows a second copy. Animate ${src._label()} instead, or use ReplacementTransform.`, this._line, this._via);
      addRoot(this.mob);
    }
    this._suspend(1);
  }
  emit() {}
  interpolate() {}
  finish() { this._suspend(-1); if (this.remover && this.mob) removeRoot(this.mob); }
  touched() { return this.mob ? this.mob.drawables() : []; }
}
class Wait extends Animation {
  constructor(t = 1, o) { if (isPlain(t)) { o = t; t = undefined; } super(null, Object.assign({}, o, t !== undefined ? { runTime: t } : {})); }
  // (null mob = no mobject)
  label() { return `Wait(${this.runTime})`; }
}
function toAnim(a, who) {
  if (a instanceof Animation) return a;
  if (a && a.__animate) return new MethodAnimation(a.__animate);
  if (a instanceof Mobject) throw new Error(`${who}: got ${a._label()}, which is a mobject, not an animation. Use play(Create(x)) / play(FadeIn(x)) / play(Write(x)), or add(x) to show it instantly.`);
  if (typeof a === "function") throw new Error(`${who}: got a function (${a.name || "anonymous"}), expected an animation. Did you forget to call it, e.g. Create(circle)?`);
  if (a === undefined) throw new Error(`${who}: got undefined instead of an animation (a variable that was never set?)`);
  throw new Error(`${who}: expected an animation, got ${describe(a)}`);
}
class AnimationGroup extends Animation {
  constructor(...anims) {
    let o = {};
    if (anims.length && isPlain(anims[anims.length - 1])) o = anims.pop();
    super(null, o);
    this.anims = anims.flat(Infinity).filter((a) => a !== null && a !== false).map((a) => toAnim(a, this.constructor.name));
    if (this.o.rateFunc !== undefined) for (const a of this.flatten()) a.rateFunc = this.rateFunc;
  }
  defLag() { return 0; }
  defRate() { return linear; }
  label() { return `${this.constructor.name}(${this.anims.map((a) => a.label()).join(", ")})`; }
  _timings() {
    let cur = 0;
    const out = [];
    for (const a of this.anims) { const s = cur, e = s + a.totalTime(); out.push([a, s, e]); cur = s + (e - s) * this.lagRatio; }
    return out;
  }
  totalTime() { if (this.o.runTime !== undefined || this.o.duration !== undefined) return this.runTime; return Math.max(0, ...this._timings().map((x) => x[2])); }
  schedule(t0, k) {
    const T = this._timings(), max = Math.max(0, ...T.map((x) => x[2]));
    const fixed = this.o.runTime !== undefined || this.o.duration !== undefined;
    const kk = fixed && max > 0 ? (k * this.runTime) / max : k;
    for (const [a, s] of T) a.schedule(t0 + s * kk, kk);
    this.t0 = t0; this.t1 = t0 + max * kk;
  }
  flatten() { return this.anims.flatMap((a) => a.flatten()); }
}
class LaggedStart extends AnimationGroup { defLag() { return 0.05; } }
class Succession extends AnimationGroup { defLag() { return 1; } }
function LaggedStartMap(AnimClass, group, o) {
  o = Object.assign({}, o);
  const lag = o.lagRatio ?? o.lag_ratio ?? 0.05, rt = o.runTime ?? o.run_time ?? o.duration;
  const argCreator = o.argCreator; delete o.argCreator;
  for (const k of ["lagRatio", "lag_ratio", "runTime", "run_time", "duration"]) delete o[k];
  const kids = group instanceof Mobject ? group.children : group;
  const anims = kids.map((m) => (argCreator ? new AnimClass(...argCreator(m)) : new AnimClass(m, o)));
  return new LaggedStart(...anims, Object.assign({ lagRatio: lag }, rt !== undefined ? { runTime: rt } : {}));
}

// ---- morphs (pointwise interpolation between two states per leaf)
class MorphAnim extends Animation {
  begin() {
    super.begin();
    this.ghosts = [];
    this.P = this.pairs();
    for (const [m, a] of this.P) put(m, a);
  }
  ghost(src) {
    const g = internal(() => new VMobject());
    g._copyLeafState(src);
    g._parent = src._parent;
    g.z = src.z;
    this.ghosts.push(g);
    SC.overlay.add(g);
    return g;
  }
  emit() {
    const W = this.windows(this.P.length), r = lut(this.rateFunc);
    this.P.forEach(([m, a, b], i) => {
      const [ls, le] = this.abs(W[i]);
      closeStatic(m, this.t0);
      pushSeg(track(m), { k: "i", t0: this.t0, t1: this.t1, a: snapF(a), b: snapF(b), ls, le, r, arc: this.pathArc || 0 });
    });
  }
  interpolate(alpha) {
    const W = this._W || (this._W = this.windows(this.P.length));
    const cache = this._cache || (this._cache = new Map());
    this.P.forEach(([m, a, b], i) => putLerp(m, a, b, this.rateFunc(this.local(alpha, W[i])), this.pathArc || 0, cache));
  }
  finish() {
    for (const [m, a, b] of this.P) put(m, this.keepStart ? a : b);
    for (const g of this.ghosts) SC.overlay.delete(g);
    super.finish();
  }
}
function pairLeaves(anim, S, T, center) {
  const out = [];
  if (!S.length && !T.length) return out;
  if (!T.length) {
    for (const s of S) { const f = grab(s); out.push([s, f, withF(f, { paths: f.paths.map((p) => mapFlat(p, () => center)), opacity: 0 })]); }
    return out;
  }
  if (!S.length) {
    for (const t of T) { const g = anim.ghost(t); const f = grab(t); out.push([g, withF(f, { paths: f.paths.map((p) => mapFlat(p, () => center)), opacity: 0 }), f]); }
    return out;
  }
  const n = Math.max(S.length, T.length), used = new Set();
  for (let i = 0; i < n; i++) {
    const si = Math.floor((i * S.length) / n), ti = Math.floor((i * T.length) / n);
    const src = S[si];
    const leaf = used.has(src) ? anim.ghost(src) : src;
    used.add(src);
    out.push([leaf, grab(src), grab(T[ti])]);
  }
  return out;
}
class Transform extends MorphAnim {
  static K = ["replace"];
  constructor(mob, target, o) {
    super(mob, o);
    if (target !== null && !(target instanceof Mobject)) throw new Error(`${this.constructor.name}(): the target must be a mobject, got ${describe(target)}`);
    this.target = target;
    if (target && mob === target) warn(`${this.constructor.name}(x, x): source and target are the same object; did you mean x.animate...?`, this._line, this._via);
  }
  label() { return `${this.constructor.name}(${this.mob._label()} → ${this.target ? this.target._label() : "?"})`; }
  pairs() { return pairLeaves(this, this.mob.drawables(), this.target.drawables(), this.mob.getCenter()); }
  finish() {
    super.finish();
    if (this._replace()) { removeRoot(this.mob); addRoot(this.target); }
    else { this.mob.become(this.target); if (this.target._transformedInto === undefined) this.target._transformedInto = this.mob; }
  }
  _replace() { return false; }
  touched() { return this._replace() ? this.target.drawables() : this.mob.drawables(); }
}
class ReplacementTransform extends Transform { _replace() { return true; } }
class TransformFromCopy extends ReplacementTransform {
  constructor(mob, target, o) { super(mob.copy(), target, o); this._orig = mob; }
  label() { return `TransformFromCopy(${this._orig._label()} → ${this.target._label()})`; }
  begin() { this.noAdd = true; super.begin(); for (const m of this.mob.drawables()) SC.overlay.add(m); }
  finish() { for (const m of this.mob.drawables()) SC.overlay.delete(m); super.finish(); }
}
class ClockwiseTransform extends Transform { defRunTime() { return 1; } constructor(m, t, o) { super(m, t, Object.assign({ pathArc: -PI }, o)); } }
class CounterclockwiseTransform extends Transform { constructor(m, t, o) { super(m, t, Object.assign({ pathArc: PI }, o)); } }
class MoveToTarget extends Transform {
  constructor(mob, o) {
    if (!(mob instanceof Mobject) || !mob.target) throw new Error("MoveToTarget(m): call m.generateTarget() and modify m.target first");
    super(mob, mob.target, o);
  }
}
class Restore extends Transform {
  constructor(mob, o) {
    if (!(mob instanceof Mobject) || !mob.savedState) throw new Error("Restore(m): call m.saveState() first");
    super(mob, mob.savedState, o);
  }
  finish() { super.finish(); this.mob.saveState(); }
}
class ApplyFunction extends Transform {
  constructor(fn, mob, o) { super(mob, null, o); this.fn = fn; }
  begin() { const t = this.fn(this.mob.copy()); if (!(t instanceof Mobject)) throw new Error("ApplyFunction(fn, m): fn must return a mobject"); this.target = t; super.begin(); }
}
class ApplyPointwiseFunction extends Transform {
  constructor(fn, mob, o) { super(mob, null, o); this.fn = fn; }
  begin() { this.target = this.mob.copy().prepareForNonlinearTransform().applyFunction(this.fn); super.begin(); }
}
class ApplyMatrix extends Transform {
  static K = ["aboutPoint"];
  constructor(matrix, mob, o) { super(mob, null, o); this.matrix = matrix; }
  begin() { this.target = this.mob.copy().applyMatrix(this.matrix, this.o.aboutPoint ? { aboutPoint: this.o.aboutPoint } : undefined); super.begin(); }
}
class MethodAnimation extends Transform {
  constructor(spec) {
    super(spec.mob, null, spec.opts);
    this.calls = spec.calls;
    if (!this.calls.length) warn(`${spec.mob._label()}.animate with no method call does nothing`, this._line, this._via);
    const fam = spec.mob.family();
    this._tracker = fam.some((m) => m instanceof ValueTracker);
    this._decimal = spec.mob instanceof DecimalNumber && this.calls.every(([n]) => /^(setValue|set_value|incrementValue|increment_value)$/.test(n));
    if (this._tracker || this._decimal) this.stepped = true;
  }
  label() { return `${this.mob._label()}.animate.${this.calls.map(([n, a]) => `${n}(${a.map((x) => (typeof x === "function" ? "fn" : describe(x))).join(", ")})`).join(".")}`; }
  begin() {
    const t = this.mob.copy();
    for (const [name, args] of this.calls) t[name](...args);
    this.target = t;
    this.nums = [];
    const F = this.mob.family(), TF = t.family();
    if (F.length === TF.length) F.forEach((m, i) => { if ((m instanceof ValueTracker || m instanceof DecimalNumber) && m.value !== TF[i].value) this.nums.push([m, m.value, TF[i].value]); });
    if (this._decimal) { Animation.prototype.begin.call(this); this.ghosts = []; this.P = []; return; }
    super.begin();
  }
  interpolate(alpha) {
    const a = this.rateFunc(alpha);
    for (const [m, v0, v1] of this.nums) { if (m instanceof DecimalNumber) m.setValue(v0 + (v1 - v0) * a); else m.setValue(v0 + (v1 - v0) * a); }
    super.interpolate(alpha);
  }
  finish() {
    if (this._decimal) { for (const [m, , v1] of this.nums) m.setValue(v1); Animation.prototype.finish.call(this); return; }
    super.finish();
  }
}
class FadeIn extends MorphAnim {
  static K = ["shift", "targetPosition", "scale"];
  constructor(...a) {
    let mob = a[0], o = a[1];
    if (a.length > 2 || (a[1] instanceof Mobject)) { mob = multiMob(a.flat().filter((x) => x instanceof Mobject)); o = a.find(isPlain); }
    super(mob, o);
  }
  _moved(c) {
    const o = this.o;
    if (o.scale !== undefined) c.scale(o.scale);
    if (o.targetPosition) c.moveTo(o.targetPosition);
    if (o.shift) c.shift(this._out ? V(o.shift) : V(o.shift).neg());
    return c;
  }
  pairs() {
    const L = this.mob.drawables(), C = this._moved(internal(() => this.mob.copy())).drawables();
    return L.map((m, i) => { const f = grab(m), g = withF(grab(C[i]), { opacity: 0 }); return this._out ? [m, f, g] : [m, g, f]; });
  }
}
class FadeOut extends FadeIn {
  constructor(...a) { super(...a); this._out = true; this.keepStart = true; }
  defRemover() { return true; }
}
class FadeTransform extends MorphAnim {
  static K = ["stretch", "dimToMatch"];
  constructor(mob, target, o) { super(mob, o); this.target = target; this.keepStart = true; }
  label() { return `FadeTransform(${this.mob._label()} → ${this.target._label()})`; }
  pairs() {
    const fit = (m, ref) => { const c = internal(() => m.copy()); if (this.o.stretch !== false) { if (ref.getWidth() > 1e-6) c.stretchToFitWidth(ref.getWidth()); if (ref.getHeight() > 1e-6) c.stretchToFitHeight(ref.getHeight()); } else c.setHeight(ref.getHeight()); c.moveTo(ref); return c; };
    const A = this.mob.drawables(), A2 = fit(this.mob, this.target).drawables();
    const B = this.target.drawables(), B2 = fit(this.target, this.mob).drawables();
    const out = A.map((m, i) => [m, grab(m), withF(grab(A2[i]), { opacity: 0 })]);
    B.forEach((m, i) => { const g = this.ghost(m); out.push([g, withF(grab(B2[i]), { opacity: 0 }), grab(m)]); });
    return out;
  }
  finish() { super.finish(); removeRoot(this.mob); addRoot(this.target); }
  touched() { return this.target.drawables(); }
}
class FadeTransformPieces extends FadeTransform {}
function shapeKey(m) {
  const b = pathsBBox(m.paths, null);
  if (!b) return "";
  const s = Math.max(b[2] - b[0], b[3] - b[1], 1e-9);
  return m.paths.map((p) => p.map((v, i) => Math.round(((v - (i % 2 ? b[1] : b[0])) / s) * 50)).join(",")).join("|") + "@" + Math.round(s * 20);
}
class TransformMatchingShapes extends MorphAnim {
  static K = ["transformMismatches", "fadeTransformMismatches", "keyMap"];
  constructor(mob, target, o) { super(mob, o); if (!(target instanceof Mobject)) throw new Error(`${this.constructor.name}(): target must be a mobject`); this.target = target; this.keepStart = false; }
  label() { return `${this.constructor.name}(${this.mob._label()} → ${this.target._label()})`; }
  _matchGroups() { return []; }
  pairs() {
    const out = [];
    const usedS = new Set(), usedT = new Set();
    for (const [GS, GT] of this._matchGroups()) {
      for (const p of pairLeaves(this, GS.filter((m) => !usedS.has(m)), GT.filter((m) => !usedT.has(m)), this.mob.getCenter())) out.push(p);
      GS.forEach((m) => usedS.add(m)); GT.forEach((m) => usedT.add(m));
    }
    const S = this.mob.drawables().filter((m) => !usedS.has(m)), T = this.target.drawables().filter((m) => !usedT.has(m));
    const byKey = new Map();
    for (const m of S) { const k = shapeKey(m); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(m); }
    const restT = [];
    for (const t of T) { const lst = byKey.get(shapeKey(t)); if (lst && lst.length) { const s = lst.shift(); usedS.add(s); out.push([s, grab(s), grab(t)]); } else restT.push(t); }
    const restS = S.filter((m) => !usedS.has(m));
    if (this.o.transformMismatches) { for (const p of pairLeaves(this, restS, restT, this.mob.getCenter())) out.push(p); return out; }
    for (const s of restS) { const f = grab(s); out.push([s, f, withF(f, { opacity: 0 })]); }
    for (const t of restT) { const g = this.ghost(t), f = grab(t); out.push([g, withF(f, { opacity: 0 }), f]); }
    return out;
  }
  finish() {
    // restore the source's look (it leaves the scene), then swap in the target
    for (const [m, a] of this.P) if (!this.ghosts.includes(m)) put(m, a);
    for (const g of this.ghosts) SC.overlay.delete(g);
    Animation.prototype.finish.call(this);
    removeRoot(this.mob);
    addRoot(this.target);
  }
  touched() { return this.target.drawables(); }
}
class TransformMatchingTex extends TransformMatchingShapes {
  _matchGroups() {
    const a = this.mob, b = this.target;
    if (!a.texStrings || !b.texStrings) return [];
    const used = new Set(), out = [];
    b.texStrings.forEach((s, j) => {
      const i = a.texStrings.findIndex((x, k) => x === s && !used.has(k));
      if (i >= 0 && a.children[i] && b.children[j]) { used.add(i); out.push([a.children[i].drawables(), b.children[j].drawables()]); }
    });
    return out;
  }
}
class _PointMorph extends MorphAnim {
  // grow/shrink to/from a point
  pairs() {
    const p = this.point();
    const L = this.mob.drawables(), C = internal(() => this.mob.copy());
    C.scale(0, { aboutPoint: p });
    const CL = C.drawables();
    return L.map((m, i) => { const f = grab(m), g = withF(grab(CL[i]), this.fade ? { opacity: 0 } : {}); return this.shrink ? [m, f, g] : [m, g, f]; });
  }
}
class GrowFromPoint extends _PointMorph { static K = ["pointColor"]; constructor(mob, point, o) { super(mob, o); this._p = point; } point() { return V(this._p); } }
class GrowFromCenter extends _PointMorph { point() { return this.mob.getCenter(); } }
class GrowFromEdge extends _PointMorph { constructor(mob, edge, o) { super(mob, o); this._e = V(edge, "GrowFromEdge edge"); } point() { return this.mob.getCriticalPoint(this._e); } }
class GrowArrow extends _PointMorph { point() { return this.mob.getStart(); } }
class SpinInFromNothing extends GrowFromCenter { constructor(mob, o) { super(mob, Object.assign({ pathArc: PI }, o)); } }
class ShrinkToCenter extends _PointMorph { constructor(mob, o) { super(mob, o); this.shrink = true; this.keepStart = true; } defRemover() { return true; } point() { return this.mob.getCenter(); } }
class _StyleMorph extends MorphAnim {
  pairs() {
    const L = this.mob.drawables(), C = internal(() => this.mob.copy());
    this.change(C);
    const CL = C.drawables();
    return L.map((m, i) => [m, grab(m), grab(CL[i])]);
  }
}
class FadeToColor extends _StyleMorph { constructor(mob, color, o) { super(mob, o); this.color = color; parseColor(color, "FadeToColor"); } change(c) { c.setColor(this.color); } }
class ScaleInPlace extends _StyleMorph { constructor(mob, k, o) { super(mob, o); this.k = k; } change(c) { c.scale(this.k); } }
class Indicate extends _StyleMorph {
  static K = ["scaleFactor"];
  constructor(mob, o) { super(mob, o); this.keepStart = true; }
  defRate() { return thereAndBack; }
  change(c) { c.scale(this.o.scaleFactor ?? 1.2); c.setColor(this.o.color ?? "YELLOW"); }
}
class Swap extends MorphAnim {
  constructor(...mobs) {
    let o = {};
    if (mobs.length && isPlain(mobs[mobs.length - 1])) o = mobs.pop();
    mobs = mobs.flat();
    super(viewGroup(mobs), Object.assign({ pathArc: PI / 2 }, o));
    this.mobs = mobs;
    this.noAdd = true;
  }
  begin() { for (const m of this.mobs) addRoot(m); super.begin(); }
  pairs() {
    const n = this.mobs.length, out = [];
    const centers = this.mobs.map((m) => m.getCenter());
    this.mobs.forEach((m, i) => {
      const c = internal(() => m.copy()).moveTo(centers[(i + 1) % n]);
      const L = m.drawables(), CL = c.drawables();
      L.forEach((leaf, k) => out.push([leaf, grab(leaf), grab(CL[k])]));
    });
    return out;
  }
  touched() { return this.mobs.flatMap((m) => m.drawables()); }
}
class CyclicReplace extends Swap {}
class FocusOn extends MorphAnim {
  constructor(point, o) {
    const d = internal(() => new Dot(V(point), { radius: FW + FH, color: (o && o.color) || "GRAY" }));
    d.strokeWidth = 0;
    super(d, o);
    this._p = V(point);
    this._op = (o && o.opacity) ?? 0.2;
    this.keepStart = true;
  }
  defRunTime() { return 2; }
  defRemover() { return true; }
  label() { return "FocusOn"; }
  pairs() { const f = withF(grab(this.mob), { fillOpacity: 0 }); const g = withF(f, { paths: f.paths.map((s) => mapFlat(s, () => this._p)), fillOpacity: this._op }); return [[this.mob, f, g]]; }
}

// ---- partial drawing
class Create extends Animation {
  defLag() { return 1; }
  mode() { return 0; }
  begin() { super.begin(); this.L = this.mob.drawables(); }
  emit() {
    const W = this.windows(this.L.length), r = lut(this.rateFunc), md = this.mode(), wd = this.wd || 0;
    this.L.forEach((m, i) => { const [ls, le] = this.abs(W[i]); closeStatic(m, this.t0); pushSeg(track(m), { k: "p", t0: this.t0, t1: this.t1, s: snap(m), ls, le, r, m: md, wd }); });
  }
  interpolate(alpha) {
    const W = this._W || (this._W = this.windows(this.L.length)), md = this.mode(), wd = this.wd || 0;
    this.L.forEach((m, i) => {
      const al = this.rateFunc(this.local(alpha, W[i]));
      if (md === 0) m._op = [1, 0, al];
      else if (md === 1) m._op = [1, 0, 1 - al];
      else { const up = al * (1 + wd); m._op = [1, Math.max(0, up - wd), Math.min(1, up)]; }
    });
  }
  finish() { for (const m of this.L) m._op = null; super.finish(); }
}
class Uncreate extends Create { mode() { return 1; } defRemover() { return true; } }
class ShowCreation extends Create {}
class ShowPassingFlash extends Create {
  static K = ["timeWidth"];
  constructor(mob, o) { super(mob, o); this.wd = this.o.timeWidth ?? 0.1; }
  defLag() { return 0; }
  mode() { return 2; }
  defRemover() { return true; }
}
class ShowPassingFlashWithThinningStrokeWidth extends ShowPassingFlash {}
function Flash(point, o) {
  o = opts(o, "Flash", ["lineLength", "numLines", "flashRadius", "lineStrokeWidth", "timeWidth", "runTime", "duration", "rateFunc"]);
  const p = point instanceof Mobject ? point.getCenter() : V(point, "Flash point");
  // around a mobject, the rays start just outside it (not over its middle)
  const around = point instanceof Mobject ? Math.max(point.getWidth(), point.getHeight()) / 2 + 0.1 : 0.1;
  const n = o.numLines ?? 12, len = o.lineLength ?? 0.2, r0 = o.flashRadius ?? around;
  const g = internal(() => new VGroup());
  INTERNAL++;
  try { for (let i = 0; i < n; i++) { const d = polar(1, (TAU * i) / n); const l = new Line(add(p, mul(d, r0)), add(p, mul(d, r0 + len)), { color: o.color ?? "YELLOW", strokeWidth: o.lineStrokeWidth ?? 3 }); l._unit = false; g.add(l); } }
  finally { INTERNAL--; }
  g._unit = true; g._desc = "Flash";
  const a = new ShowPassingFlash(g, { timeWidth: o.timeWidth ?? 1, runTime: o.runTime ?? o.duration ?? 1, rateFunc: o.rateFunc ?? smooth });
  a.label = () => "Flash";
  return a;
}
function Circumscribe(mob, o) {
  o = opts(o, "Circumscribe", ["shape", "fadeIn", "fadeOut", "timeWidth", "buff", "runTime", "duration"]);
  const S = o.shape === "circle" || o.shape === Circle ? "circle" : "rect";
  const frame = internal(() => (S === "circle" ? Circle.surround(mob, { buff: o.buff ?? SMALL_BUFF, color: o.color ?? "YELLOW" }) : new SurroundingRectangle(mob, { buff: o.buff ?? SMALL_BUFF, color: o.color ?? "YELLOW" })));
  frame.strokeWidth = o.strokeWidth ?? 4;
  frame._desc = "Circumscribe";
  const rt = o.runTime ?? o.duration ?? 1;
  let a;
  if (o.fadeIn || o.fadeOut) a = new Succession(o.fadeIn ? new FadeIn(frame, { runTime: rt / 2 }) : new Create(frame, { runTime: rt / 2 }), o.fadeOut ? new FadeOut(frame, { runTime: rt / 2 }) : new Uncreate(frame, { runTime: rt / 2 }));
  else a = new ShowPassingFlash(frame, { timeWidth: o.timeWidth ?? 0.3, runTime: rt });
  a.label = () => `Circumscribe(${mob._label()})`;
  return a;
}
function ShowCreationThenDestruction(mob, o) { return new ShowPassingFlash(mob, Object.assign({ timeWidth: 2, runTime: 1 }, o)); }
function ShowCreationThenFadeOut(mob, o) { return new Succession(new Create(mob, o), new FadeOut(mob, o)); }
function ApplyWave(mob, o) {
  o = Object.assign({ amplitude: 0.2, direction: UP }, o);
  return new UpdateFromAlphaFunc(mob, (() => { let base = null; return (m, a) => { if (!base) base = m.copy(); m.become(base); const b = base._bbox(), w = b[2] - b[0] || 1; m.applyFunction((p) => { const u = (p[0] - b[0]) / w, wave = Math.sin(PI * clamp(a * 2 - u, 0, 1)) * thereAndBack(a); return add(p, mul(V(o.direction), o.amplitude * wave)); }); }; })(), { runTime: o.runTime ?? 1 });
}
class Write extends Animation {
  static K = ["reverse"];
  constructor(mob, o) {
    super(mob, o);
    const n = mob.drawables().length;
    if (this.o.runTime === undefined && this.o.duration === undefined) this.runTime = n < 15 ? 1 : 2;
    if (this.o.lagRatio === undefined) this.lagRatio = Math.min(4 / Math.max(1, n), 0.2);
  }
  defRate() { return linear; }
  rev() { return false; }
  begin() { super.begin(); this.L = this.mob.drawables(); }
  _win() { const W = this.windows(this.L.length); return this.rev() ? W.reverse() : W; }
  emit() {
    const W = this._win(), r = lut(this.rateFunc), rev = this.rev();
    this.L.forEach((m, i) => { const [ls, le] = this.abs(W[i]); closeStatic(m, this.t0); pushSeg(track(m), { k: "w", t0: this.t0, t1: this.t1, s: snap(m), ls, le, r, rev }); });
  }
  interpolate(alpha) {
    const W = this._W || (this._W = this._win()), rev = this.rev();
    this.L.forEach((m, i) => { const al = this.rateFunc(this.local(alpha, W[i])); m._op = [rev ? 3 : 2, al, 0]; });
  }
  finish() { for (const m of this.L) m._op = null; super.finish(); }
}
class Unwrite extends Write { rev() { return true; } defRemover() { return true; } }
class DrawBorderThenFill extends Write {
  constructor(mob, o) { super(mob, o); if (this.o.runTime === undefined && this.o.duration === undefined) this.runTime = 2; if (this.o.lagRatio === undefined) this.lagRatio = 0; }
  defRate() { return doubleSmooth; }
}
const stepRate = (t) => (t > 0 ? 1 : 0);
class AddTextLetterByLetter extends Create {
  static K = ["timePerChar"];
  constructor(mob, o) { super(mob, o); if (this.o.runTime === undefined && this.o.duration === undefined) this.runTime = Math.max(0.05, mob.drawables().length * (this.o.timePerChar ?? 0.06)); this.rateFunc = stepRate; }
  defLag() { return 1; }
}
class AddTextWordByWord extends AddTextLetterByLetter {}
class RemoveTextLetterByLetter extends AddTextLetterByLetter { mode() { return 1; } defRemover() { return true; } }
class TypeWithCursor extends AddTextLetterByLetter {}

// ---- rigid motions sampled per frame (exact rotation / paths)
class XformAnim extends Animation {
  begin() { super.begin(); this.L = this.mob.drawables(); this.S = this.L.map(grab); this.prep && this.prep(); }
  emit() {
    const f0 = Math.ceil(this.t0 * FPS - 1e-9), f1 = Math.ceil(this.t1 * FPS - 1e-9), D = this.t1 - this.t0;
    const ms = [];
    for (let f = f0; f < f1; f++) ms.push(this.matrix(this.rateFunc(D > 0 ? clamp((f / FPS - this.t0) / D, 0, 1) : 1)).map((v) => Math.round(v * 1e6) / 1e6));
    XFS.push({ f0, m: ms });
    const xi = XFS.length - 1;
    this.L.forEach((m, i) => { closeStatic(m, this.t0); pushSeg(track(m), { k: "x", t0: this.t0, t1: this.t1, s: snapF(this.S[i]), x: xi }); });
  }
  interpolate(alpha) { const M = this.matrix(this.rateFunc(alpha)); this.L.forEach((m, i) => { m.paths = this.S[i].paths.map((s) => mapM(s, M)); m._touch(); }); }
  finish() {
    const M = this.matrix(this.rateFunc(1));
    this.L.forEach((m, i) => { put(m, this.S[i]); m.paths = this.S[i].paths.map((s) => mapM(s, M)); m._touch(); });
    // reference points (axes mapping etc.) follow the final transform
    for (const m of this.mob.family()) if (m._refs) m._refs = m._refs.map((p) => { const q = mapM(p, M); return [q[0], q[1], 0]; });
    super.finish();
  }
}
class Rotate extends XformAnim {
  static K = ["aboutPoint", "aboutEdge", "angle", "axis", "radians"];
  constructor(mob, angle, o) { if (isPlain(angle)) { o = angle; angle = undefined; } super(mob, o); this.angle = angle ?? this.o.angle ?? this.o.radians ?? PI; if (this.o.axis && V(this.o.axis)[2] < 0) this.angle = -this.angle; }
  prep() { this.c = this.o.aboutPoint ? V(this.o.aboutPoint) : this.o.aboutEdge ? this.mob.getCriticalPoint(this.o.aboutEdge) : this.mob.getCenter(); }
  matrix(t) { return rotM(this.angle * t, this.c); }
}
class Rotating extends Rotate {
  constructor(mob, o) { o = Object.assign({}, o); const a = o.angle ?? o.radians ?? TAU; super(mob, a, o); }
  defRunTime() { return 5; }
  defRate() { return linear; }
}
class Wiggle extends XformAnim {
  static K = ["scaleValue", "rotationAngle", "nWiggles", "scaleAboutPoint", "rotateAboutPoint"];
  defRunTime() { return 2; }
  defRate() { return linear; }
  prep() { this.c = this.mob.getCenter(); }
  matrix(t) {
    const o = this.o, s = 1 + ((o.scaleValue ?? 1.1) - 1) * thereAndBack(t), r = wiggle(t, o.nWiggles ?? 6) * (o.rotationAngle ?? 0.01 * TAU);
    return matMul(rotM(r, o.rotateAboutPoint ? V(o.rotateAboutPoint) : this.c), scaleM(s, o.scaleAboutPoint ? V(o.scaleAboutPoint) : this.c));
  }
}
class MoveAlongPath extends XformAnim {
  constructor(mob, path, o) { super(mob, o); if (!(path instanceof Mobject)) throw new Error("MoveAlongPath(mob, path): path must be a mobject (e.g. a Circle, Arc or graph)"); this.path = path; }
  defRate() { return linear; }
  prep() { this.c = this.mob.getCenter(); this._pts = new Map(); }
  matrix(t) { const k = Math.round(t * 4096); let p = this._pts.get(k); if (!p) { p = this.path.pointFromProportion(clamp(t, 0, 1)); this._pts.set(k, p); } return transM(sub(p, this.c)); }
}
class Homotopy extends Animation {
  constructor(fn, mob, o) { super(mob, o); this.fn = fn; this.stepped = true; }
  begin() { super.begin(); this.base = this.mob.copy(); }
  interpolate(alpha) { const t = this.rateFunc(alpha); this.mob.become(this.base); this.mob.applyFunction((p) => { const q = this.fn(p[0], p[1], 0, t); return [q[0], q[1], 0]; }); }
  finish() { this.interpolate(1); super.finish(); }
}

// ---- stepped animations (need the JS stepper)
class UpdateFromAlphaFunc extends Animation {
  constructor(mob, fn, o) { super(mob, o); if (typeof fn !== "function") throw new Error("UpdateFromAlphaFunc(mob, fn): fn must be (mob, alpha) => ..."); this.fn = fn; this.stepped = true; }
  interpolate(alpha) { this.fn(this.mob, this.rateFunc(alpha)); }
  finish() { this.fn(this.mob, this.rateFunc(1)); super.finish(); }
}
class UpdateFromFunc extends Animation {
  constructor(mob, fn, o) { super(mob, o); this.fn = fn; this.stepped = true; }
  interpolate() { this.fn(this.mob); }
  finish() { this.fn(this.mob); super.finish(); }
}
class ChangeDecimalToValue extends Animation {
  constructor(dec, value, o) { super(dec, o); if (!(dec instanceof DecimalNumber)) throw new Error("ChangeDecimalToValue(decimal, value): first argument must be a DecimalNumber/Integer"); this.v1 = value; this.stepped = true; }
  begin() { super.begin(); this.v0 = this.mob.getValue(); }
  interpolate(alpha) { this.mob.setValue(this.v0 + (this.v1 - this.v0) * this.rateFunc(alpha)); }
  finish() { this.mob.setValue(this.v1); super.finish(); }
}
class ChangingDecimal extends Animation {
  constructor(dec, fn, o) { super(dec, o); this.fn = fn; this.stepped = true; }
  interpolate(alpha) { this.mob.setValue(this.fn(this.rateFunc(alpha))); }
  finish() { this.mob.setValue(this.fn(this.rateFunc(1))); super.finish(); }
}

// ------------------------------------------------------------------ play / wait
function runUpdaters(dt) {
  const seen = new Set();
  for (const r of SC.roots.slice()) for (const m of r.family()) {
    if (seen.has(m)) continue;
    seen.add(m);
    if (m.updaters.length && !m._suspended) for (const u of m.updaters.slice()) u(m, dt);
  }
}
function hasUpdaters(extra) {
  for (const r of SC.roots) for (const m of r.family()) if (m.updaters.length) return true;
  for (const a of extra || []) if (a.mob) for (const m of a.mob.family()) if (m.updaters.length) return true;
  return false;
}
function presentNow() {
  const s = computePresent();
  // (overlay = temporary leaves shown during an animation)
  for (const g of SC.overlay) s.add(g);
  return s;
}
function runStepped(order, t0, t1) {
  SC.stepping = true;
  try { runSteppedInner(order, t0, t1); } finally { SC.stepping = false; SC.now = undefined; }
}
function runSteppedInner(order, t0, t1) {
  const f0 = Math.ceil(t0 * FPS - 1e-9), f1 = Math.ceil(t1 * FPS - 1e-9);
  const dyn = new Map(), baseV = new Map();
  for (const m of presentNow()) baseV.set(m, m._v);
  const pending = order.slice(), running = [];
  const dt = 1 / FPS;
  for (let f = f0; f < f1; f++) {
    const t = f / FPS;
    SC.now = t;
    while (pending.length && pending[0].t0 <= t + 1e-9) { const a = pending.shift(); a.begin(); running.push(a); }
    for (const a of running) a.interpolate(a.t1 > a.t0 ? clamp((t - a.t0) / (a.t1 - a.t0), 0, 1) : 1);
    for (const a of running.slice()) if (t >= a.t1 - 1e-9) { a.finish(); running.splice(running.indexOf(a), 1); }
    runUpdaters(dt);
    const now = presentNow();
    for (const m of now) {
      if (dyn.has(m)) continue;
      if (!m._op && baseV.has(m) && baseV.get(m) === m._v) continue;
      closeStatic(m, t);
      dyn.set(m, { f, items: [] });
    }
    for (const [m, d] of dyn) {
      if (!now.has(m)) { d.items.push(null); continue; }
      const s = snap(m);
      d.items.push(m._op ? [s, m._op[0], +m._op[1].toFixed(5), +m._op[2].toFixed(5)] : [s]);
    }
  }
  for (const a of pending) { a.begin(); running.push(a); }
  for (const a of running) { a.interpolate(1); a.finish(); }
  SC.now = undefined;
  runUpdaters(0);
  for (const [m, d] of dyn) { const tr = track(m); tr.open = null; pushSeg(tr, { k: "f", t0: d.f / FPS, t1, f0: d.f, it: d.items }); }
}
let PLAY_COUNT = 0;
function play(...args) {
  const line = userLine(), via = LAST_VIA;
  if (SC.stepping) throw new Error("play() can't be called inside an updater or UpdateFromAlphaFunc");
  let o = {};
  if (args.length && isPlain(args[args.length - 1])) o = opts(args.pop(), "play", ["runTime", "duration", "rateFunc", "lagRatio", "pathArc"]);
  const anims = args.flat(Infinity).filter((a) => a !== null && a !== false).map((a) => toAnim(a, "play()"));
  if (!anims.length) { warn("play() with no animations does nothing", line, via); return; }
  for (const a of anims) {
    const rt = o.runTime ?? o.duration;
    if (rt !== undefined) { if (a instanceof AnimationGroup) { a.o.runTime = rt; a.runTime = rt; } else a.runTime = rt; }
    if (o.rateFunc !== undefined) { const r = rateFn(o.rateFunc, "play rateFunc"); for (const x of a.flatten()) x.rateFunc = r; }
    if (o.lagRatio !== undefined) a.lagRatio = o.lagRatio;
    if (o.pathArc !== undefined) for (const x of a.flatten()) x.pathArc = o.pathArc;
  }
  SC.started = true;
  sync();
  const t0 = SC.t;
  const group = new AnimationGroup(...anims);
  group.schedule(t0, 1);
  const D = group.t1 - t0;
  const order = group.flatten().map((a, i) => [a, i]).sort((x, y) => x[0].t0 - y[0].t0 || x[1] - y[1]).map((x) => x[0]);
  const stepped = order.some((a) => a.stepped) || hasUpdaters(order);
  if (!stepped) {
    for (const a of order) {
      a.begin();
      a.emit();
      a.finish();
      for (const m of a.touched()) if (isPresent(m)) openStatic(m, a.t1);
    }
  } else runStepped(order, t0, t0 + D);
  SC.t = t0 + D;
  sync();
  PLAY_COUNT++;
  MARKS.push({ t0, t1: SC.t, label: anims.map((a) => a.label()).join(", "), line, via, kind: "play" });
}
function wait(t = 1, o) {
  const line = userLine(), via = LAST_VIA;
  if (SC.stepping) throw new Error("wait() can't be called inside an updater");
  if (isPlain(t)) { o = t; t = o.duration ?? o.runTime ?? 1; }
  if (typeof t !== "number" || !(t >= 0) || !isFinite(t)) throw new Error(`wait(): expected seconds >= 0, got ${describe(t)}`);
  if (t === 0) return;
  SC.started = true;
  sync();
  const t0 = SC.t;
  if (hasUpdaters()) runStepped([], t0, t0 + t);
  SC.t = t0 + t;
  sync();
  MARKS.push({ t0, t1: SC.t, label: `wait(${+t.toFixed(3)})`, line, via, kind: "wait" });
}
function sceneAdd(...ms) {
  for (const m of ms.flat(Infinity)) {
    if (!(m instanceof Mobject)) throw new Error(`add(): expected mobjects, got ${describe(m)}${m instanceof Animation ? " (that's an animation: use play(...))" : ""}`);
    addRoot(m);
  }
  sync();
  return ms[0];
}
function sceneRemove(...ms) { for (const m of ms.flat(Infinity)) removeRoot(m); sync(); }
function sceneClear() { SC.roots.length = 0; SC.hidden.clear(); sync(); }
