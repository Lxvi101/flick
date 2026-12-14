// ------------------------------------------------------------------ path helpers (flat cubic subpaths)
function mapFlat(s, fn) {
  const out = new Array(s.length);
  for (let i = 0; i < s.length; i += 2) { const q = fn([s[i], s[i + 1], 0]); out[i] = q[0]; out[i + 1] = q[1]; }
  return out;
}
function lineSub(a, b) {
  return [a[0], a[1], a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3, a[0] + ((b[0] - a[0]) * 2) / 3, a[1] + ((b[1] - a[1]) * 2) / 3, b[0], b[1]];
}
function polySub(pts, closed) {
  const n = pts.length + (closed ? 1 : 0), s = new Array(2 + (n - 1) * 6);
  s[0] = pts[0][0]; s[1] = pts[0][1];
  let k = 2;
  for (let i = 1; i < n; i++) {
    const a = pts[i - 1], b = pts[i % pts.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    s[k++] = a[0] + dx / 3; s[k++] = a[1] + dy / 3; s[k++] = a[0] + (dx * 2) / 3; s[k++] = a[1] + (dy * 2) / 3; s[k++] = b[0]; s[k++] = b[1];
  }
  return s;
}
function arcSub(c, r, start, angle, ry) {
  ry = ry === undefined ? r : ry;
  const n = Math.max(1, Math.ceil(Math.abs(angle) / (Math.PI / 4) - 1e-9));
  const d = angle / n, k = (4 / 3) * Math.tan(d / 4);
  const P = (a) => [c[0] + r * Math.cos(a), c[1] + ry * Math.sin(a)];
  const T = (a) => [-r * Math.sin(a), ry * Math.cos(a)];
  const s = [...P(start)];
  for (let i = 0; i < n; i++) {
    const a0 = start + i * d, a1 = a0 + d, p0 = P(a0), p1 = P(a1), t0 = T(a0), t1 = T(a1);
    s.push(p0[0] + k * t0[0], p0[1] + k * t0[1], p1[0] - k * t1[0], p1[1] - k * t1[1], p1[0], p1[1]);
  }
  return s;
}
function smoothSub(pts) {
  if (pts.length < 2) return pts.length ? [pts[0][0], pts[0][1]] : [];
  const n = pts.length, s = [pts[0][0], pts[0][1]];
  const P = (i) => (i < 0 ? [2 * pts[0][0] - pts[1][0], 2 * pts[0][1] - pts[1][1]] : i >= n ? [2 * pts[n - 1][0] - pts[n - 2][0], 2 * pts[n - 1][1] - pts[n - 2][1]] : pts[i]);
  for (let i = 0; i < n - 1; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    s.push(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
  }
  return s;
}
function cubicAt(s, i, t) {
  const mt = 1 - t, a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
  return [a * s[i] + b * s[i + 2] + c * s[i + 4] + d * s[i + 6], a * s[i + 1] + b * s[i + 3] + c * s[i + 5] + d * s[i + 7]];
}
function splitCubicFlat(s, i, t0, t1) {
  // sub-curve of curve starting at flat index i, as 8 numbers
  const p = [[s[i], s[i + 1]], [s[i + 2], s[i + 3]], [s[i + 4], s[i + 5]], [s[i + 6], s[i + 7]]];
  const L = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const split = (q, t) => { const a = L(q[0], q[1], t), b = L(q[1], q[2], t), c = L(q[2], q[3], t), d = L(a, b, t), e = L(b, c, t), f = L(d, e, t); return [[q[0], a, d, f], [f, e, c, q[3]]]; };
  let q = p;
  if (t1 < 1) q = split(q, t1)[0];
  if (t0 > 0) q = split(q, t1 > 0 ? t0 / t1 : 0)[1];
  return [q[0][0], q[0][1], q[1][0], q[1][1], q[2][0], q[2][1], q[3][0], q[3][1]];
}
function subdivideSub(s, k) {
  if (k <= 1 || s.length < 8) return s;
  const out = [s[0], s[1]];
  for (let i = 0; i + 7 < s.length; i += 6) for (let j = 0; j < k; j++) out.push(...splitCubicFlat(s, i, j / k, (j + 1) / k).slice(2));
  return out;
}
function curveLen(s, i) {
  let len = 0, prev = [s[i], s[i + 1]];
  for (let k = 1; k <= 8; k++) { const q = cubicAt(s, i, k / 8); len += Math.hypot(q[0] - prev[0], q[1] - prev[1]); prev = q; }
  return len;
}
const BB_CACHE = new WeakMap();
function subBBox(s) {
  let b = BB_CACHE.get(s);
  if (b) return b;
  let x0 = s[0], y0 = s[1], x1 = s[0], y1 = s[1];
  for (let i = 0; i + 7 < s.length; i += 6) {
    const ex = s[i + 6], ey = s[i + 7];
    if (ex < x0) x0 = ex; if (ex > x1) x1 = ex; if (ey < y0) y0 = ey; if (ey > y1) y1 = ey;
    for (let ax = 0; ax < 2; ax++) {
      const p0 = s[i + ax], p1 = s[i + 2 + ax], p2 = s[i + 4 + ax], p3 = s[i + 6 + ax];
      const lo = p0 < p3 ? p0 : p3, hi = p0 < p3 ? p3 : p0;
      if (p1 >= lo && p1 <= hi && p2 >= lo && p2 <= hi) continue;
      const a = -p0 + 3 * p1 - 3 * p2 + p3, bb = 2 * (p0 - 2 * p1 + p2), c = p1 - p0;
      let r0 = NaN, r1 = NaN;
      if (Math.abs(a) < 1e-12) { if (Math.abs(bb) > 1e-12) r0 = -c / bb; }
      else { const disc = bb * bb - 4 * a * c; if (disc >= 0) { const sq = Math.sqrt(disc); r0 = (-bb + sq) / (2 * a); r1 = (-bb - sq) / (2 * a); } }
      for (const t of [r0, r1]) if (t > 0 && t < 1) {
        const mt = 1 - t, v = mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
        if (ax === 0) { if (v < x0) x0 = v; if (v > x1) x1 = v; } else { if (v < y0) y0 = v; if (v > y1) y1 = v; }
      }
    }
  }
  b = [x0, y0, x1, y1];
  BB_CACHE.set(s, b);
  return b;
}
function pathsBBox(paths, b) {
  for (const s of paths) {
    if (s.length < 2) continue;
    const q = subBBox(s);
    if (!b) b = q.slice();
    else { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[2]); b[3] = Math.max(b[3], q[3]); }
  }
  return b;
}
function rectSub(x0, y0, x1, y1) { return polySub([[x0, y1], [x0, y0], [x1, y0], [x1, y1]], true); }

// ------------------------------------------------------------------ Mobject
let NEXT_ID = 1;
class Mobject {
  constructor() {
    this._id = NEXT_ID++;
    this._v = 0;
    this.paths = [];
    this.children = [];
    this._parent = null;
    this._len = 0;
    this.fillRGB = [1, 1, 1];
    this.fillOpacity = 0;
    this.strokeRGB = [1, 1, 1];
    this.strokeOpacity = 1;
    this.strokeWidth = 4;
    this.opacity = 1;
    this.dash = null;
    this.z = 0;
    this.updaters = [];
    this._unit = true;
    this._isText = false;
    this._refs = null;
    this._line = INTERNAL ? 0 : userLine();
    this._via = INTERNAL ? 0 : LAST_VIA;
    this._desc = null;
  }
  _label() { return this._name || this._desc || this.constructor.name; }
  // m.name = "x" labels it in the timeline and warnings (same as {name: "x"})
  get name() { return this._label(); }
  set name(v) { this._name = v == null ? null : String(v); }
  toString() { return this._label(); }
  _touch() { this._v++; return this; }
  _style(o, d) {
    d = d || {};
    const color = o.color !== undefined ? o.color : d.color;
    if (color !== undefined && color !== null) { const c = parseColor(color, this.constructor.name); this.strokeRGB = c; this.fillRGB = c; }
    const fc = o.fillColor !== undefined ? o.fillColor : d.fillColor;
    if (fc !== undefined && fc !== null) this.fillRGB = parseColor(fc, this.constructor.name);
    const sc = o.strokeColor !== undefined ? o.strokeColor : d.strokeColor;
    if (sc !== undefined && sc !== null) this.strokeRGB = parseColor(sc, this.constructor.name);
    let fo = o.fillOpacity !== undefined ? o.fillOpacity : d.fillOpacity;
    if (fo === undefined && o.fillColor !== undefined) fo = 1;
    if (fo !== undefined) this.fillOpacity = +fo;
    const sw = o.strokeWidth !== undefined ? o.strokeWidth : d.strokeWidth;
    if (sw !== undefined) this.strokeWidth = +sw;
    const so = o.strokeOpacity !== undefined ? o.strokeOpacity : d.strokeOpacity;
    if (so !== undefined) this.strokeOpacity = +so;
    if (o.opacity !== undefined) this.opacity = +o.opacity;
    if (o.zIndex !== undefined) this.z = +o.zIndex;
    if (o.dash) this.dash = Array.isArray(o.dash) ? [o.dash[0], o.dash[1]] : [0.1, 0.08];
    if (o.name) this._name = String(o.name);
    return this;
  }
  // ---- structure
  family() { const out = [this]; for (const c of this.children) out.push(...c.family()); return out; }
  drawables() { return this.family().filter((m) => m.paths.length > 0); }
  get submobjects() { return this.children; }
  get length() { return this.children.length; }
  [Symbol.iterator]() { return this.children[Symbol.iterator](); }
  forEach(fn) { this.children.forEach(fn); return this; }
  map(fn) { return this.children.map(fn); }
  at(i) { return this.children[i < 0 ? this.children.length + i : i]; }
  _reindex() {
    for (let i = 0; i < this._len; i++) delete this[i];
    this.children.forEach((c, i) => (this[i] = c));
    this._len = this.children.length;
  }
  add(...ms) {
    for (const m of ms.flat(Infinity)) {
      if (m === undefined || m === null) continue;
      if (!(m instanceof Mobject)) throw new Error(`${this._label()}.add(): expected mobjects, got ${describe(m)}`);
      if (m === this) continue;
      if (!this.children.includes(m)) this.children.push(m);
      if (!this._view) m._parent = this;
    }
    this._reindex();
    return this._touch();
  }
  remove(...ms) {
    const rm = new Set(ms.flat(Infinity));
    this.children = this.children.filter((c) => !rm.has(c));
    this._reindex();
    return this._touch();
  }
  // ---- geometry core
  _mapAll(fn) {
    for (const m of this.family()) {
      if (m.paths.length) m.paths = m.paths.map((s) => mapFlat(s, fn));
      if (m._refs) m._refs = m._refs.map((p) => { const q = fn(p); return [q[0], q[1], 0]; });
      m._touch();
    }
    return this;
  }
  _affine(M) {
    for (const m of this.family()) {
      if (m.paths.length) m.paths = m.paths.map((s) => mapM(s, M));
      if (m._refs) m._refs = m._refs.map((p) => [M[0] * p[0] + M[2] * p[1] + M[4], M[1] * p[0] + M[3] * p[1] + M[5], 0]);
      m._touch();
    }
    return this;
  }
  _bbox() {
    let b = null;
    for (const m of this.family()) b = pathsBBox(m.paths, b);
    if (!b) {
      for (const m of this.family()) if (m._refs) for (const p of m._refs) {
        if (!b) b = [p[0], p[1], p[0], p[1]];
        else { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); }
      }
    }
    return b || [0, 0, 0, 0];
  }
  getCriticalPoint(dir) {
    dir = V(dir, "direction");
    const b = this._bbox();
    const pick = (d, lo, hi) => (d > 1e-9 ? hi : d < -1e-9 ? lo : (lo + hi) / 2);
    return [pick(dir[0], b[0], b[2]), pick(dir[1], b[1], b[3]), 0];
  }
  getCorner(dir) { return this.getCriticalPoint(dir); }
  getEdgeCenter(dir) { return this.getCriticalPoint(dir); }
  getBoundaryPoint(dir) { return this.getCriticalPoint(dir); }
  getCenter() { return this.getCriticalPoint(ORIGIN); }
  getLeft() { return this.getCriticalPoint(LEFT); }
  getRight() { return this.getCriticalPoint(RIGHT); }
  getTop() { return this.getCriticalPoint(UP); }
  getBottom() { return this.getCriticalPoint(DOWN); }
  getX() { return this.getCenter()[0]; }
  getY() { return this.getCenter()[1]; }
  getWidth() { const b = this._bbox(); return b[2] - b[0]; }
  getHeight() { const b = this._bbox(); return b[3] - b[1]; }
  get width() { return this.getWidth(); }
  set width(w) { this.setWidth(w); }
  get height() { return this.getHeight(); }
  set height(h) { this.setHeight(h); }
  _allPaths() { const out = []; for (const m of this.drawables()) out.push(...m.paths); return out; }
  getStart() { const p = this._allPaths(); if (!p.length) return this.getCenter(); return [p[0][0], p[0][1], 0]; }
  getEnd() { const p = this._allPaths(); if (!p.length) return this.getCenter(); const s = p[p.length - 1]; return [s[s.length - 2], s[s.length - 1], 0]; }
  getStartAndEnd() { return [this.getStart(), this.getEnd()]; }
  pointFromProportion(a) {
    const paths = this._allPaths();
    const segs = [];
    let total = 0;
    for (const s of paths) for (let i = 0; i + 7 < s.length; i += 6) { const l = curveLen(s, i); segs.push([s, i, l]); total += l; }
    if (!segs.length) return this.getCenter();
    let target = clamp(a, 0, 1) * total;
    for (const [s, i, l] of segs) { if (target <= l || l === segs[segs.length - 1][2]) { const q = cubicAt(s, i, l > 0 ? clamp(target / l, 0, 1) : 0); return [q[0], q[1], 0]; } target -= l; }
    return this.getEnd();
  }
  getArcLength() { let t = 0; for (const s of this._allPaths()) for (let i = 0; i + 7 < s.length; i += 6) t += curveLen(s, i); return t; }
  // ---- transforms
  shift(...vs) {
    if (!vs.length) return this;
    let dx = 0, dy = 0;
    for (const v of vs) { const q = V(v, "shift"); dx += q[0]; dy += q[1]; }
    if (dx === 0 && dy === 0) return this;
    return this._affine([1, 0, 0, 1, dx, dy]);
  }
  moveTo(target, alignedEdge = ORIGIN) {
    if (isPlain(alignedEdge)) alignedEdge = alignedEdge.alignedEdge || ORIGIN;
    const ae = V(alignedEdge, "moveTo alignedEdge");
    const tp = target instanceof Mobject ? target.getCriticalPoint(ae) : V(target, "moveTo target");
    return this.shift(sub(tp, this.getCriticalPoint(ae)));
  }
  center() { return this.moveTo(ORIGIN); }
  nextTo(target, ...rest) {
    let o = {};
    if (rest.length && isPlain(rest[rest.length - 1])) o = opts(rest.pop(), "nextTo", ["direction", "buff", "alignedEdge"]);
    const dir = V(rest[0] !== undefined ? rest[0] : o.direction || RIGHT, "nextTo direction");
    const buff = rest[1] !== undefined ? rest[1] : o.buff !== undefined ? o.buff : MED_SMALL_BUFF;
    const ae = V(rest[2] !== undefined ? rest[2] : o.alignedEdge || ORIGIN, "nextTo alignedEdge");
    const tp = target instanceof Mobject ? target.getCriticalPoint(add(ae, dir)) : V(target, "nextTo target");
    const sp = this.getCriticalPoint(sub(ae, dir));
    return this.shift(add(sub(tp, sp), mul(dir, buff)));
  }
  _alignOnBorder(dir, buff) {
    dir = V(dir, "direction");
    const sg = (x) => (x > 1e-9 ? 1 : x < -1e-9 ? -1 : 0);
    const tp = [sg(dir[0]) * FW / 2, sg(dir[1]) * FH / 2, 0];
    const pa = this.getCriticalPoint(dir);
    const sv = [(tp[0] - pa[0] - buff * dir[0]) * Math.abs(sg(dir[0])), (tp[1] - pa[1] - buff * dir[1]) * Math.abs(sg(dir[1])), 0];
    return this.shift(sv);
  }
  toEdge(edge = LEFT, buff = MED_LARGE_BUFF) { if (isPlain(buff)) buff = buff.buff ?? MED_LARGE_BUFF; return this._alignOnBorder(edge, buff); }
  toCorner(corner = DL, buff = MED_LARGE_BUFF) { if (isPlain(buff)) buff = buff.buff ?? MED_LARGE_BUFF; return this._alignOnBorder(corner, buff); }
  alignTo(target, dir = ORIGIN) {
    dir = V(dir, "alignTo direction");
    const tp = target instanceof Mobject ? target.getCriticalPoint(dir) : V(target);
    const sp = this.getCriticalPoint(dir);
    return this.shift([dir[0] !== 0 ? tp[0] - sp[0] : 0, dir[1] !== 0 ? tp[1] - sp[1] : 0, 0]);
  }
  shiftOntoScreen(buff = MED_SMALL_BUFF) {
    const b = this._bbox();
    let dx = 0, dy = 0;
    if (b[0] < -FW / 2 + buff) dx = -FW / 2 + buff - b[0]; else if (b[2] > FW / 2 - buff) dx = FW / 2 - buff - b[2];
    if (b[1] < -FH / 2 + buff) dy = -FH / 2 + buff - b[1]; else if (b[3] > FH / 2 - buff) dy = FH / 2 - buff - b[3];
    return dx || dy ? this.shift([dx, dy]) : this;
  }
  setX(x) { return this.shift([x - this.getX(), 0]); }
  setY(y) { return this.shift([0, y - this.getY()]); }
  _about(o) {
    if (Array.isArray(o)) return V(o, "aboutPoint");
    o = o ? opts(o, "aboutPoint", ["aboutPoint", "aboutEdge"]) : {};
    if (o.aboutPoint) return V(o.aboutPoint, "aboutPoint");
    if (o.aboutEdge) return this.getCriticalPoint(o.aboutEdge);
    return this.getCenter();
  }
  scale(f, o) {
    const c = this._about(o);
    const fx = Array.isArray(f) ? f[0] : f, fy = Array.isArray(f) ? f[1] : f;
    if (typeof fx !== "number" || !isFinite(fx) || typeof fy !== "number" || !isFinite(fy)) throw new Error(`scale(): expected a number, got ${describe(f)}`);
    return this._affine([fx, 0, 0, fy, c[0] * (1 - fx), c[1] * (1 - fy)]);
  }
  stretch(f, dim = 0) { return this.scale(dim === 0 ? [f, 1] : [1, f]); }
  rotate(angle, o) {
    if (typeof angle !== "number" || !isFinite(angle)) throw new Error(`rotate(): expected an angle in radians (e.g. PI/2 or 90*DEGREES), got ${describe(angle)}`);
    const c = this._about(o);
    return this._affine(rotM(angle, c));
  }
  flip(axis = UP, o) { const c = this._about(o); axis = V(axis); return Math.abs(axis[0]) > Math.abs(axis[1]) ? this._mapAll((p) => [p[0], 2 * c[1] - p[1], 0]) : this._mapAll((p) => [2 * c[0] - p[0], p[1], 0]); }
  applyFunction(fn, o) {
    const k = o && o.subdivide !== undefined ? o.subdivide : 1;
    if (k > 1) for (const m of this.family()) m.paths = m.paths.map((s) => subdivideSub(s, k));
    return this._mapAll((p) => { const q = fn([p[0], p[1], 0]); return V(q, "applyFunction result"); });
  }
  prepareForNonlinearTransform(k = 8) { for (const m of this.family()) { m.paths = m.paths.map((s) => subdivideSub(s, s.length < 50 * 6 ? k : 1)); m._touch(); } return this; }
  applyPointwiseFunction(fn) { return this.applyFunction(fn); }
  applyMatrix(mat, o) {
    const a = mat[0][0], b = mat[0][1], c = mat[1][0], d = mat[1][1];
    const ab = o ? this._about(o) : ORIGIN;
    return this._affine([a, c, b, d, ab[0] - a * ab[0] - b * ab[1], ab[1] - c * ab[0] - d * ab[1]]);
  }
  setWidth(w, stretch = false) { const cw = this.getWidth(); if (cw < 1e-9) return this; return stretch ? this.stretch(w / cw, 0) : this.scale(w / cw); }
  setHeight(h, stretch = false) { const ch = this.getHeight(); if (ch < 1e-9) return this; return stretch ? this.stretch(h / ch, 1) : this.scale(h / ch); }
  scaleToFitWidth(w) { return this.setWidth(w); }
  scaleToFitHeight(h) { return this.setHeight(h); }
  stretchToFitWidth(w) { return this.setWidth(w, true); }
  stretchToFitHeight(h) { return this.setHeight(h, true); }
  matchWidth(m) { return this.setWidth(m.getWidth()); }
  matchHeight(m) { return this.setHeight(m.getHeight()); }
  matchX(m) { return this.setX(m.getX()); }
  matchY(m) { return this.setY(m.getY()); }
  replace(m, stretch = false) {
    if (stretch) { this.stretchToFitWidth(m.getWidth()); this.stretchToFitHeight(m.getHeight()); }
    else this.setWidth(m.getWidth());
    return this.moveTo(m);
  }
  surround(m, buff = MED_SMALL_BUFF) { this.replace(m, true); return this.stretchToFitWidth(m.getWidth() + 2 * buff).stretchToFitHeight(m.getHeight() + 2 * buff).moveTo(m); }
  arrange(...args) {
    let o = {};
    if (args.length && isPlain(args[args.length - 1])) o = opts(args.pop(), "arrange", ["direction", "buff", "center", "alignedEdge"]);
    const dir = V(args[0] !== undefined ? args[0] : o.direction || RIGHT, "arrange direction");
    const buff = args[1] !== undefined ? args[1] : o.buff !== undefined ? o.buff : MED_SMALL_BUFF;
    const ae = o.alignedEdge ? V(o.alignedEdge) : ORIGIN;
    for (let i = 1; i < this.children.length; i++) this.children[i].nextTo(this.children[i - 1], dir, buff, ae);
    if (o.center !== false) this.center();
    return this;
  }
  arrangeInGrid(...args) {
    let o = {};
    if (args.length && isPlain(args[args.length - 1])) o = opts(args.pop(), "arrangeInGrid", ["rows", "cols", "buff", "cellAlignment", "colAlignments", "rowAlignments"]);
    const n = this.children.length;
    let rows = args[0] ?? o.rows, cols = args[1] ?? o.cols;
    if (!rows && !cols) { cols = Math.ceil(Math.sqrt(n)); rows = Math.ceil(n / cols); }
    else if (!rows) rows = Math.ceil(n / cols);
    else if (!cols) cols = Math.ceil(n / rows);
    const buff = o.buff ?? MED_SMALL_BUFF, bx = Array.isArray(buff) ? buff[0] : buff, by = Array.isArray(buff) ? buff[1] : buff;
    const al = o.cellAlignment ? V(o.cellAlignment) : ORIGIN;
    const cw = new Array(cols).fill(0), rh = new Array(rows).fill(0);
    this.children.forEach((c, i) => { const r = Math.floor(i / cols), k = i % cols; cw[k] = Math.max(cw[k], c.getWidth()); rh[r] = Math.max(rh[r], c.getHeight()); });
    let y = 0;
    for (let r = 0; r < rows; r++) {
      let x = 0;
      for (let k = 0; k < cols; k++) {
        const c = this.children[r * cols + k];
        if (c) c.moveTo([x + cw[k] / 2 + (al[0] * cw[k]) / 2, y - rh[r] / 2 + (al[1] * rh[r]) / 2], al);
        x += cw[k] + bx;
      }
      y -= rh[r] + by;
    }
    return this.center();
  }
  // ---- style
  _groupStyle(o) {
    if (o.color !== undefined && o.color !== null) this.setColor(o.color);
    if (o.fillColor !== undefined) this.setFill(o.fillColor, o.fillOpacity);
    else if (o.fillOpacity !== undefined) this.setFillOpacity(o.fillOpacity);
    if (o.strokeColor !== undefined || o.strokeWidth !== undefined) this._fam((m) => { if (o.strokeColor !== undefined) m.strokeRGB = parseColor(o.strokeColor); else if (m.strokeWidth === 0) m.strokeRGB = m.fillRGB; if (o.strokeWidth !== undefined) m.strokeWidth = o.strokeWidth; });
    if (o.strokeOpacity !== undefined) this.setStrokeOpacity(o.strokeOpacity);
    if (o.opacity !== undefined) this.setOpacity(o.opacity);
    if (o.zIndex !== undefined) this.setZIndex(o.zIndex);
    if (o.dash) this._fam((m) => { m.dash = Array.isArray(o.dash) ? o.dash : [0.1, 0.08]; });
    if (o.name) this._name = String(o.name);
    return this;
  }
  _fam(fn) { for (const m of this.family()) { fn(m); m._touch(); } return this; }
  setColor(c) { const rgb = parseColor(c, "setColor"); return this._fam((m) => { m.fillRGB = rgb; m.strokeRGB = rgb; }); }
  setFill(color, opacity) {
    if (isPlain(color)) { const o = opts(color, "setFill", ["color", "opacity"]); color = o.color; opacity = o.opacity; }
    const rgb = color !== undefined && color !== null ? parseColor(color, "setFill") : null;
    return this._fam((m) => { if (rgb) m.fillRGB = rgb; if (opacity !== undefined) m.fillOpacity = opacity; else if (rgb && m.fillOpacity === 0 && m.paths.length) m.fillOpacity = 1; });
  }
  setStroke(color, width, opacity) {
    if (isPlain(color)) { const o = opts(color, "setStroke", ["color", "width", "opacity"]); color = o.color; width = o.width; opacity = o.opacity; }
    const rgb = color !== undefined && color !== null ? parseColor(color, "setStroke") : null;
    return this._fam((m) => { if (rgb) m.strokeRGB = rgb; if (width !== undefined) m.strokeWidth = width; if (opacity !== undefined) m.strokeOpacity = opacity; });
  }
  setStrokeWidth(w) { return this._fam((m) => { m.strokeWidth = w; }); }
  setFillOpacity(o) { return this._fam((m) => { m.fillOpacity = o; }); }
  setStrokeOpacity(o) { return this._fam((m) => { m.strokeOpacity = o; }); }
  setOpacity(o) { return this._fam((m) => { m.opacity = o; }); }
  fade(darkness = 0.5) { return this._fam((m) => { m.opacity = m.opacity * (1 - darkness); }); }
  setZIndex(z) { return this._fam((m) => { m.z = z; }); }
  setDash(dash = 0.1, gap = 0.08) { return this._fam((m) => { m.dash = [dash, gap]; }); }
  setColorByGradient(...colors) {
    colors = colors.flat();
    const ds = this.drawables(), cs = colorGradient(colors, ds.length);
    ds.forEach((m, i) => { const c = parseColor(cs[i]); m.fillRGB = c; m.strokeRGB = c; m._touch(); });
    return this;
  }
  _color() { const d = this.drawables()[0] || this; return d.fillOpacity > 0 ? d.fillRGB : d.strokeRGB; }
  getColor() { return rgb2hex(this._color()); }
  matchColor(m) { return this.setColor(m.getColor()); }
  // ---- copying
  _copyNode(map) {
    const c = Object.create(Object.getPrototypeOf(this));
    for (const k of Object.keys(this)) c[k] = this[k];
    c._id = NEXT_ID++;
    c._v = 0;
    c._snapIdx = this._snapV === this._v ? this._snapIdx : undefined;
    c._snapV = c._snapIdx !== undefined ? 0 : undefined;
    c._parent = null;
    c.updaters = [];
    c._len = 0;
    if (this._refs) c._refs = this._refs.map((p) => p.slice());
    map.set(this, c);
    c.children = this.children.map((ch) => { const cc = ch._copyNode(map); if (!c._view) cc._parent = c; return cc; });
    c._reindex();
    return c;
  }
  copy() {
    const map = new Map();
    const c = this._copyNode(map);
    for (const n of map.values()) for (const k of Object.keys(n)) {
      if (k === "children" || k === "_parent" || k === "savedState" || k === "target") continue;
      const v = n[k];
      if (v instanceof Mobject && map.has(v)) n[k] = map.get(v);
      else if (Array.isArray(v) && v.length && v[0] instanceof Mobject) n[k] = v.map((x) => (map.has(x) ? map.get(x) : x));
    }
    return c;
  }
  _copyLeafState(o) {
    this.paths = o.paths;
    this.fillRGB = o.fillRGB; this.fillOpacity = o.fillOpacity;
    this.strokeRGB = o.strokeRGB; this.strokeOpacity = o.strokeOpacity; this.strokeWidth = o.strokeWidth;
    this.opacity = o.opacity; this.dash = o.dash; this.z = o.z;
    if (o._refs) this._refs = o._refs.map((p) => p.slice());
    return this._touch();
  }
  become(o) {
    if (!(o instanceof Mobject)) throw new Error(`become(): expected a mobject, got ${describe(o)}`);
    this._copyLeafState(o);
    const oc = o.children;
    for (let i = 0; i < Math.min(oc.length, this.children.length); i++) this.children[i].become(oc[i]);
    if (oc.length > this.children.length) for (let i = this.children.length; i < oc.length; i++) { const c = oc[i].copy(); this.children.push(c); c._parent = this; }
    else if (oc.length < this.children.length) this.children.length = oc.length;
    this._reindex();
    return this._touch();
  }
  saveState() { this.savedState = this.copy(); return this; }
  restore() { if (!this.savedState) throw new Error("restore(): call saveState() first"); return this.become(this.savedState); }
  generateTarget() { this.target = this.copy(); return this.target; }
  // ---- updaters
  addUpdater(fn, callNow = false) {
    if (typeof fn !== "function") throw new Error(`addUpdater(): expected a function (mob, dt) => ..., got ${describe(fn)}`);
    this.updaters.push(fn);
    if (callNow) fn(this, 0);
    return this;
  }
  removeUpdater(fn) { this.updaters = this.updaters.filter((f) => f !== fn); return this; }
  clearUpdaters() { this.updaters = []; return this; }
  // ---- animate proxy
  get animate() {
    const mob = this, calls = [], o = {};
    const proxy = new Proxy(function () {}, {
      get(_, prop) {
        if (prop === "__animate") return { mob, calls, opts: o };
        if (typeof prop === "symbol" || prop === "then") return undefined;
        if (typeof mob[prop] !== "function") {
          const s = suggest(String(prop), methodNames(mob));
          throw new Error(`.animate.${String(prop)}(): ${mob._label()} has no method "${String(prop)}"${s ? ` (did you mean ${s}?)` : ""}`);
        }
        return (...args) => { calls.push([prop, args]); return proxy; };
      },
      apply(_, __, args) { Object.assign(o, opts(args[0] || {}, ".animate()", ["runTime", "rateFunc", "lagRatio", "pathArc"])); return proxy; },
    });
    return proxy;
  }
}
function methodNames(o) {
  const out = new Set();
  for (let p = Object.getPrototypeOf(o); p && p !== Object.prototype; p = Object.getPrototypeOf(p))
    for (const k of Object.getOwnPropertyNames(p)) if (!k.startsWith("_") && k !== "constructor") out.add(k);
  return [...out];
}

// A group that only *refers* to mobjects (getRows(), axes.axes, ...): adding
// to it must not steal them from their real parent.
// The scene adds/removes a view's members individually (see addRoot): a view
// itself never becomes a scene root.
function viewGroup(items) { const g = new VGroup(); g._view = true; g.add(...items); return g; }
// FadeIn(a, b, c) / Create([a, b]): several mobjects animated as one.
const multiMob = viewGroup;
class VGroup extends Mobject {
  _label() {
    if (this._name || this._desc) return this._name || this._desc;
    const parts = this.children.slice(0, 3).map((c) => c._label());
    let s = `${this.constructor.name}(${parts.join(", ")}${this.children.length > 3 ? `, +${this.children.length - 3}` : ""})`;
    return s.length > 60 ? `${this.constructor.name}(${this.children.length} items)` : s;
  }
  constructor(...ms) {
    super();
    this._unit = false;
    const list = ms.flat(Infinity);
    const o = list.length && isPlain(list[list.length - 1]) ? list.pop() : null;
    this.add(...list);
    if (o) this._groupStyle(opts(o, this.constructor.name, []));
  }
}
class Group extends VGroup {}
class VMobject extends Mobject {
  constructor(o) { super(); o = opts(o, "VMobject", []); this._style(o, { color: "WHITE" }); }
  setPointsAsCorners(pts) { this.paths = [polySub(pts.map((p) => V(p)), false)]; return this._touch(); }
  setPointsSmoothly(pts) { this.paths = [smoothSub(pts.map((p) => V(p)))]; return this._touch(); }
  addSubpath(pts, closed = false) { this.paths = this.paths.concat([polySub(pts.map((p) => V(p)), closed)]); return this._touch(); }
  setPaths(paths) { this.paths = paths; return this._touch(); }
}
class ValueTracker extends Mobject {
  constructor(value = 0) { super(); this.value = +value; this._unit = false; }
  getValue() { return this.value; }
  setValue(v) { this.value = +v; return this._touch(); }
  incrementValue(d) { this.value += +d; return this._touch(); }
  get v() { return this.value; }
  _copyLeafState(o) { super._copyLeafState(o); if (o.value !== undefined) this.value = o.value; return this; }
}
function alwaysRedraw(fn) {
  if (typeof fn !== "function") throw new Error("alwaysRedraw(): expected a function returning a mobject");
  const first = fn();
  if (!(first instanceof Mobject)) throw new Error(`alwaysRedraw(): the function must return a mobject, got ${describe(first)}`);
  const c = new VGroup();
  c._desc = "alwaysRedraw(" + first._label() + ")";
  c.become(first);
  c._unit = true;
  c._isText = first._isText;
  c.addUpdater((m) => m.become(fn()));
  return c;
}
