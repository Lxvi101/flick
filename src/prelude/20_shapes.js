// ------------------------------------------------------------------ geometry primitives
const SHAPE_KEYS = ["radius", "width", "height", "sideLength", "cornerRadius", "startAngle", "angle", "arcCenter", "innerRadius", "outerRadius", "n", "buff", "numComponents"];
class Circle extends VMobject {
  constructor(o) {
    super();
    if (typeof o === "number") o = { radius: o };
    o = opts(o, "Circle", ["radius", "arcCenter"]);
    const r = o.radius ?? 1;
    this.paths = [arcSub([0, 0], r, 0, TAU)];
    this._style(o, { color: "RED" });
    if (o.arcCenter) this.shift(o.arcCenter);
  }
  pointAtAngle(a) { const c = this.getCenter(), r = this.getWidth() / 2; return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), 0]; }
  get radius() { return this.getWidth() / 2; }
  static surround(m, o) { o = opts(o, "Circle.surround", ["buff", "color"]); const c = new Circle({ color: o.color || "YELLOW" }); const r = Math.hypot(m.getWidth(), m.getHeight()) / 2 + (o.buff ?? MED_SMALL_BUFF); return c.scale(r).moveTo(m); }
}
class Dot extends VMobject {
  constructor(point, o) {
    super();
    if (isPlain(point)) { o = point; point = undefined; }
    o = opts(o, "Dot", ["point", "radius"]);
    point = point ?? o.point ?? ORIGIN;
    this.paths = [arcSub([0, 0], o.radius ?? 0.08, 0, TAU)];
    this._style(o, { color: "WHITE", fillOpacity: 1, strokeWidth: 0 });
    this.shift(V(point, "Dot point"));
  }
}
class Ellipse extends VMobject {
  constructor(o) {
    super();
    o = opts(o, "Ellipse", ["width", "height"]);
    this.paths = [arcSub([0, 0], (o.width ?? 2) / 2, 0, TAU, (o.height ?? 1) / 2)];
    this._style(o, { color: "WHITE" });
  }
}
class Arc extends VMobject {
  constructor(o) {
    super();
    o = opts(o, "Arc", ["radius", "startAngle", "angle", "arcCenter"]);
    this.paths = [arcSub(V(o.arcCenter || ORIGIN), o.radius ?? 1, o.startAngle ?? 0, o.angle ?? TAU / 4)];
    this._style(o, { color: "WHITE" });
  }
}
class ArcBetweenPoints extends VMobject {
  constructor(a, b, o) {
    super();
    o = opts(o, "ArcBetweenPoints", ["angle", "radius"]);
    a = V(a); b = V(b);
    const ang = o.angle ?? TAU / 4;
    if (Math.abs(ang) < 1e-6) this.paths = [lineSub(a, b)];
    else {
      const d = distance(a, b), r = d / 2 / Math.sin(ang / 2);
      const mid = midpoint(a, b), n = rotateVector(normalize(sub(b, a)), PI / 2);
      const c = add(mid, mul(n, r * Math.cos(ang / 2)));
      const st = angleOf(sub(a, c));
      this.paths = [arcSub(c, Math.abs(r), st, ang)];
    }
    this._style(o, { color: "WHITE" });
  }
}
class Sector extends VMobject {
  constructor(o) {
    super();
    o = opts(o, "Sector", ["radius", "outerRadius", "innerRadius", "startAngle", "angle", "arcCenter"]);
    const R = o.outerRadius ?? o.radius ?? 1, r = o.innerRadius ?? 0, a0 = o.startAngle ?? 0, ang = o.angle ?? TAU / 4;
    const c = V(o.arcCenter || ORIGIN);
    const outer = arcSub(c, R, a0, ang);
    let s;
    if (r > 0) { const inner = arcSub(c, r, a0 + ang, -ang); s = outer.concat(lineSub([outer[outer.length - 2], outer[outer.length - 1]], [inner[0], inner[1]]).slice(2), inner.slice(2), lineSub([inner[inner.length - 2], inner[inner.length - 1]], [outer[0], outer[1]]).slice(2)); }
    else s = outer.concat(lineSub([outer[outer.length - 2], outer[outer.length - 1]], c).slice(2), lineSub(c, [outer[0], outer[1]]).slice(2));
    this.paths = [s];
    this._style(o, { color: "WHITE", fillOpacity: 1, strokeWidth: 0 });
  }
}
class AnnularSector extends Sector {}
class Annulus extends VMobject {
  constructor(o) {
    super();
    o = opts(o, "Annulus", ["innerRadius", "outerRadius", "arcCenter"]);
    const c = V(o.arcCenter || ORIGIN);
    this.paths = [arcSub(c, o.outerRadius ?? 2, 0, TAU), arcSub(c, o.innerRadius ?? 1, 0, -TAU)];
    this._style(o, { color: "WHITE", fillOpacity: 1, strokeWidth: 0 });
  }
}
class Polygon extends VMobject {
  constructor(...pts) {
    super();
    let o = {};
    if (pts.length && isPlain(pts[pts.length - 1])) o = pts.pop();
    if (pts.length === 1 && Array.isArray(pts[0]) && Array.isArray(pts[0][0])) pts = pts[0];
    o = opts(o, this.constructor.name, ["cornerRadius"]);
    this._verts = pts.map((p) => V(p, "Polygon vertex"));
    this.paths = [polySub(this._verts, true)];
    this._style(o, { color: "BLUE" });
    if (o.cornerRadius) this.roundCorners(o.cornerRadius);
  }
  getVertices() { const s = this.paths[0] || []; const out = []; for (let i = 0; i + 1 < s.length - 2; i += 6) out.push([s[i], s[i + 1], 0]); return out; }
  roundCorners(r) {
    const v = this.getVertices(), n = v.length;
    if (n < 3 || r <= 0) return this;
    const s = [];
    for (let i = 0; i < n; i++) {
      const p = v[i], a = v[(i - 1 + n) % n], b = v[(i + 1) % n];
      const da = normalize(sub(a, p)), db = normalize(sub(b, p));
      const ang = Math.acos(clamp(dot(da, db), -1, 1)), cut = Math.min(r / Math.tan(ang / 2), distance(a, p) / 2, distance(b, p) / 2);
      const p1 = add(p, mul(da, cut)), p2 = add(p, mul(db, cut)), k = 0.5523;
      if (!s.length) s.push(p1[0], p1[1]); else s.push(...lineSub([s[s.length - 2], s[s.length - 1]], p1).slice(2));
      s.push(p1[0] + (p[0] - p1[0]) * k, p1[1] + (p[1] - p1[1]) * k, p2[0] + (p[0] - p2[0]) * k, p2[1] + (p[1] - p2[1]) * k, p2[0], p2[1]);
    }
    s.push(...lineSub([s[s.length - 2], s[s.length - 1]], [s[0], s[1]]).slice(2));
    this.paths = [s];
    return this._touch();
  }
}
class RegularPolygon extends Polygon {
  constructor(n = 6, o) {
    if (isPlain(n)) { o = n; n = n.n ?? 6; }
    o = Object.assign({}, o); delete o.n;
    const r = o.radius ?? 1, sa = o.startAngle ?? (n % 2 === 0 ? 0 : PI / 2); delete o.radius; delete o.startAngle;
    super(...Array.from({ length: n }, (_, i) => polar(r, sa + (TAU * i) / n)), Object.assign({ color: "WHITE" }, o));
  }
}
class Triangle extends RegularPolygon { constructor(o) { super(3, o); } }
class Square extends Polygon {
  constructor(o) {
    if (typeof o === "number") o = { sideLength: o };
    o = Object.assign({}, o);
    const s = (o.sideLength ?? o.side_length ?? 2) / 2; delete o.sideLength; delete o.side_length;
    super([s, s], [-s, s], [-s, -s], [s, -s], Object.assign({ color: "WHITE" }, o));
  }
  get sideLength() { return this.getWidth(); }
}
class Rectangle extends Polygon {
  constructor(o) {
    o = Object.assign({}, o);
    const w = (o.width ?? 4) / 2, h = (o.height ?? 2) / 2; delete o.width; delete o.height;
    super([w, h], [-w, h], [-w, -h], [w, -h], Object.assign({ color: "WHITE" }, o));
  }
}
class RoundedRectangle extends Rectangle {
  constructor(o) { o = Object.assign({ cornerRadius: 0.5 }, o); if (o.corner_radius !== undefined) { o.cornerRadius = o.corner_radius; delete o.corner_radius; } super(o); }
}
class Star extends Polygon {
  constructor(n = 5, o) {
    if (isPlain(n)) { o = n; n = n.n ?? 5; }
    o = Object.assign({}, o); delete o.n;
    const R = o.outerRadius ?? o.outer_radius ?? 1, r = o.innerRadius ?? o.inner_radius ?? R * 0.382, sa = o.startAngle ?? PI / 2;
    for (const k of ["outerRadius", "outer_radius", "innerRadius", "inner_radius", "startAngle"]) delete o[k];
    const pts = [];
    for (let i = 0; i < 2 * n; i++) pts.push(polar(i % 2 ? r : R, sa + (PI * i) / n));
    super(...pts, Object.assign({ color: "WHITE" }, o));
  }
}

// ---- lines and arrows
function tipPaths(end, dir, len, width) {
  const d = normalize(dir), n = [-d[1], d[0], 0];
  const base = sub(end, mul(d, len));
  return polySub([end, add(base, mul(n, width / 2)), add(base, mul(n, -width / 2))], true);
}
class Line extends VMobject {
  constructor(start = LEFT, end = RIGHT, o) {
    super();
    if (isPlain(start)) { o = start; start = o.start ?? LEFT; end = o.end ?? RIGHT; }
    else if (isPlain(end)) { o = end; end = RIGHT; }
    o = opts(o, this.constructor.name, ["start", "end", "buff", "pathArc", "tipLength", "tipWidth", "maxTipLengthToLengthRatio", "maxStrokeWidthToLengthRatio", "tipShape"]);
    this._o = o;
    this._setEnds(start, end);
    this._style(o, { color: "WHITE" });
  }
  _ends(start, end) {
    let a = start instanceof Mobject ? start.getCenter() : V(start, "Line start"), b = end instanceof Mobject ? end.getCenter() : V(end, "Line end");
    if (start instanceof Mobject) a = start.getCriticalPoint(normalize(sub(b, a)));
    if (end instanceof Mobject) b = end.getCriticalPoint(normalize(sub(a, b)));
    const buff = this._o.buff ?? 0;
    if (buff > 0) { const d = normalize(sub(b, a)); const L = distance(a, b); const bb = Math.min(buff, L / 2 - 1e-3); a = add(a, mul(d, bb)); b = sub(b, mul(d, bb)); }
    return [a, b];
  }
  _setEnds(start, end) {
    const [a, b] = this._ends(start, end);
    const arc = this._o.pathArc || 0;
    if (Math.abs(arc) > 1e-6) { const tmp = internal(() => new ArcBetweenPoints(a, b, { angle: arc })); this.paths = tmp.paths; }
    else this.paths = [lineSub(a, b)];
    return this._touch();
  }
  putStartAndEndOn(a, b) { return this._setEnds(a, b); }
  setPoints(a, b) { return this._setEnds(a, b); }
  getVector() { return sub(this.getEnd(), this.getStart()); }
  getUnitVector() { return normalize(this.getVector()); }
  getAngle() { return angleOf(this.getVector()); }
  getLength() { return distance(this.getStart(), this.getEnd()); }
  getSlope() { const v = this.getVector(); return v[1] / v[0]; }
  getProjection(p) { const a = this.getStart(), u = this.getUnitVector(); return add(a, mul(u, dot(sub(V(p), a), u))); }
}
class DashedLine extends Line {
  constructor(...a) { super(...a); const o = this._o; this.dash = [o.dashLength ?? 0.1, o.gap ?? 0.08]; }
}
class TangentLine extends Line {
  constructor(curve, alpha, o) {
    o = Object.assign({ length: 2 }, o); const L = o.length; delete o.length;
    const p = curve.pointFromProportion(alpha), q = curve.pointFromProportion(clamp(alpha + 1e-3, 0, 1)), q0 = curve.pointFromProportion(clamp(alpha - 1e-3, 0, 1));
    const d = normalize(sub(q, q0));
    super(sub(p, mul(d, L / 2)), add(p, mul(d, L / 2)), o);
  }
}
class Arrow extends Line {
  constructor(start = LEFT, end = RIGHT, o) {
    if (isPlain(start)) { o = start; start = o.start ?? LEFT; end = o.end ?? RIGHT; }
    else if (isPlain(end)) { o = end; end = RIGHT; }
    o = Object.assign({ buff: MED_SMALL_BUFF, strokeWidth: 6 }, o);
    super(start, end, o);
    this._unit = true;
  }
  _tipCount() { return 1; }
  _setEnds(start, end) {
    let [a, b] = this._ends(start, end);
    const o = this._o, L = distance(a, b);
    const tl = Math.min(o.tipLength ?? 0.35, L * (o.maxTipLengthToLengthRatio ?? 0.25));
    const tw = (o.tipWidth ?? 0.35 * 0.9) * (tl / (o.tipLength ?? 0.35));
    const d = L > 1e-9 ? normalize(sub(b, a)) : RIGHT;
    const n = this._tipCount();
    const arc = o.pathArc || 0;
    let shaftA = a, shaftB = sub(b, mul(d, tl * 0.9));
    if (n === 2) shaftA = add(a, mul(d, tl * 0.9));
    if (Math.abs(arc) > 1e-6) {
      const tmp = internal(() => new ArcBetweenPoints(a, b, { angle: arc }));
      const tot = tmp.getArcLength();
      const cut = tot > 0 ? (tl * 0.9) / tot : 0;
      const ends = n === 2 ? [cut, 1 - cut] : [0, 1 - cut];
      const s = tmp.paths[0];
      const pts = [];
      for (let k = 0; k <= 24; k++) pts.push(tmp.pointFromProportion(ends[0] + ((ends[1] - ends[0]) * k) / 24));
      this.paths = [smoothSub(pts)];
      const endDir = sub(tmp.pointFromProportion(1), tmp.pointFromProportion(1 - 0.02));
      this._tipPaths = [tipPaths(b, endDir, tl, tw)];
      if (n === 2) this._tipPaths.push(tipPaths(a, sub(tmp.pointFromProportion(0), tmp.pointFromProportion(0.02)), tl, tw));
      void s;
    } else {
      this.paths = [lineSub(shaftA, shaftB)];
      this._tipPaths = [tipPaths(b, d, tl, tw)];
      if (n === 2) this._tipPaths.push(tipPaths(a, mul(d, -1), tl, tw));
    }
    const sw = this.strokeWidth;
    if (o.maxStrokeWidthToLengthRatio !== 0 && L > 0) this.strokeWidth = Math.min(this._o.strokeWidth ?? 6, (o.maxStrokeWidthToLengthRatio ?? 5) * L * 1);
    if (!this.tip) {
      this.tip = internal(() => new VMobject());
      this.tip._unit = false;
      this.add(this.tip);
    }
    this.tip.paths = this._tipPaths.length === 1 ? this._tipPaths : [this._tipPaths[0], this._tipPaths[1]];
    this.tip.fillOpacity = 1; this.tip.strokeWidth = 0;
    this.tip._touch();
    void sw;
    return this._touch();
  }
  _style(o, d) { super._style(o, d); if (this.tip) { this.tip.fillRGB = this.strokeRGB; this.tip.strokeRGB = this.strokeRGB; this.tip._touch(); } return this; }
  getStart() { const s = this.paths[0]; return s ? [s[0], s[1], 0] : this.getCenter(); }
  getEnd() { const t = this._tipPaths && this._tipPaths[0]; return t ? [t[0], t[1], 0] : super.getEnd(); }
  getTipPoint() { return this.getEnd(); }
}
class DoubleArrow extends Arrow { _tipCount() { return 2; } getStart() { const t = this._tipPaths && this._tipPaths[1]; return t ? [t[0], t[1], 0] : super.getStart(); } }
class Vector extends Arrow {
  constructor(dir = RIGHT, o) { o = Object.assign({ buff: 0 }, o); super(ORIGIN, V(dir, "Vector direction"), o); }
}
class CurvedArrow extends Arrow {
  constructor(a, b, o) { o = Object.assign({ pathArc: o && (o.angle ?? o.pathArc) !== undefined ? o.angle ?? o.pathArc : -PI / 4 }, o); delete o.angle; super(a, b, o); }
}
class CurvedDoubleArrow extends CurvedArrow { _tipCount() { return 2; } }
class Cross extends VGroup {
  constructor(m, o) {
    super();
    o = opts(o, "Cross", ["scaleFactor"]);
    const b = m instanceof Mobject ? m._bbox() : [-0.5, -0.5, 0.5, 0.5];
    INTERNAL++;
    try {
      const l1 = new Line([b[0], b[3]], [b[2], b[1]]), l2 = new Line([b[0], b[1]], [b[2], b[3]]);
      this.add(l1, l2);
    } finally { INTERNAL--; }
    this._unit = true;
    this.setStroke(o.color ?? o.strokeColor ?? "RED", o.strokeWidth ?? 6);
    if (o.scaleFactor) this.scale(o.scaleFactor);
  }
}
class Underline extends Line {
  constructor(m, o) {
    o = Object.assign({ buff: SMALL_BUFF }, o); const buff = o.buff; delete o.buff;
    super([m.getLeft()[0], m.getBottom()[1] - buff], [m.getRight()[0], m.getBottom()[1] - buff], o);
  }
}
class SurroundingRectangle extends RoundedRectangle {
  constructor(m, o) {
    if (Array.isArray(m)) m = viewGroup(m.flat());
    if (!(m instanceof Mobject)) throw new Error(`SurroundingRectangle(): expected a mobject to surround, got ${describe(m)}`);
    o = Object.assign({ color: "YELLOW", buff: SMALL_BUFF, cornerRadius: 0 }, o);
    const buff = o.buff; delete o.buff;
    const b = m._bbox();
    o.width = b[2] - b[0] + 2 * buff; o.height = b[3] - b[1] + 2 * buff;
    super(o);
    this.moveTo([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]);
  }
}
class BackgroundRectangle extends SurroundingRectangle {
  constructor(m, o) { o = Object.assign({ color: "BLACK", fillOpacity: 0.75, strokeWidth: 0, buff: 0 }, o); super(m, o); if (o.fillColor === undefined) this.fillRGB = parseColor(o.color); }
}
class Angle extends VMobject {
  constructor(l1, l2, o) {
    super();
    o = opts(o, "Angle", ["radius", "quadrant", "otherAngle", "dotRadius", "elbow"]);
    const inter = lineIntersection(l1, l2);
    const q = o.quadrant || [1, 1];
    const d1 = mul(l1.getUnitVector(), q[0]), d2 = mul(l2.getUnitVector(), q[1]);
    let a1 = angleOf(d1), a2 = angleOf(d2);
    let ang = a2 - a1;
    while (ang < 0) ang += TAU;
    while (ang >= TAU) ang -= TAU;
    if (o.otherAngle) ang = ang - TAU;
    const r = o.radius ?? 0.4;
    if (o.elbow) {
      const p1 = add(inter, mul(d1, r)), p2 = add(inter, mul(d2, r)), c = add(p1, mul(d2, r));
      this.paths = [polySub([p1, c, p2], false)];
    } else this.paths = [arcSub(inter, r, a1, ang)];
    this._angle = ang;
    this._style(o, { color: "WHITE" });
  }
  getValue(degrees = false) { return degrees ? this._angle / DEGREES : this._angle; }
}
class RightAngle extends Angle { constructor(l1, l2, o) { super(l1, l2, Object.assign({ elbow: true, radius: (o && (o.length ?? o.radius)) ?? 0.3 }, o, { length: undefined })); } }
function lineIntersection(l1, l2) {
  const p = l1.getStart(), r = sub(l1.getEnd(), p), q = l2.getStart(), s = sub(l2.getEnd(), q);
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-12) return p;
  const t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / den;
  return add(p, mul(r, t));
}
// ---- Brace
class Brace extends VMobject {
  constructor(m, dir = DOWN, o) {
    super();
    if (isPlain(dir)) { o = dir; dir = o.direction ?? DOWN; }
    o = opts(o, "Brace", ["direction", "buff", "sharpness"]);
    dir = normalize(V(dir, "Brace direction"));
    const ang = angleOf(dir) + PI / 2; // rotate so that dir points DOWN
    const tmp = m instanceof Mobject ? m.copy() : new VGroup();
    if (m instanceof Mobject) tmp.rotate(-ang, { aboutPoint: ORIGIN });
    const b = m instanceof Mobject ? tmp._bbox() : [-1, 0, 1, 0];
    const buff = o.buff ?? 0.2;
    const w = Math.max(b[2] - b[0], 0.2), x0 = b[0], y0 = b[1] - buff;
    const h = 0.18 + Math.min(w, 4) * 0.02, t = 0.055, tip = 0.07;
    // tapered brace outline: top curve then back along the bottom
    const mid = x0 + w / 2;
    const top = [], bot = [];
    const N = 40;
    for (let i = 0; i <= N; i++) {
      const u = i / N, x = x0 + u * w;
      const d = Math.min(u, 1 - u) * w; // distance from nearest end
      const dm = Math.abs(x - mid);
      const rise = Math.min(1, d / Math.min(h * 1.2, w / 4)); // ends curl up
      const yEnd = (1 - Math.pow(1 - Math.min(1, d / Math.min(h * 0.9, w / 4)), 2)) * h * 0.5;
      const yTip = dm < h ? (1 - dm / h) * (1 - dm / h) * h * 0.5 : 0;
      const yc = y0 - yEnd - yTip;
      const th = t * (0.25 + 0.75 * rise) * (1 - 0.5 * Math.max(0, 1 - dm / tip));
      top.push([x, yc + th / 2]);
      bot.push([x, yc - th / 2 - (dm < tip ? (1 - dm / tip) * tip * 0.4 : 0)]);
    }
    const pts = top.concat(bot.reverse());
    this.paths = [smoothSub(pts.concat([pts[0]]))];
    this._style(o, { color: "WHITE", fillOpacity: 1, strokeWidth: 0 });
    this._tipLocal = [mid, y0 - h - tip * 0.4];
    if (m instanceof Mobject) this.rotate(ang, { aboutPoint: ORIGIN });
    this._dir = dir;
    this._refs = [V(this._tipLocal).rotate(ang)];
  }
  getTip() { return this._refs[0].slice(); }
  getDirection() { return this._dir; }
  putAtTip(m, o) { o = o || {}; const buff = o.buff ?? MED_SMALL_BUFF; m.moveTo(this.getTip(), mul(this._dir, -1)); return m.shift(mul(this._dir, buff)); }
  getText(...args) { const t = new Text(...args); this.putAtTip(t); return t; }
  getTex(...args) { const t = new MathTex(...args); this.putAtTip(t); return t; }
}
class BraceLabel extends VGroup {
  constructor(m, label, o) {
    super();
    o = opts(o, "BraceLabel", ["direction", "buff", "fontSize", "labelConstructor"]);
    this.brace = new Brace(m, o.direction ?? DOWN, { buff: o.buff ?? 0.2 });
    this.label = label instanceof Mobject ? label : (o.labelConstructor === "Text" ? new Text(label, { fontSize: o.fontSize ?? 36 }) : new MathTex(label, { fontSize: o.fontSize ?? 36 }));
    this.brace.putAtTip(this.label);
    this.add(this.brace, this.label);
    if (o.color) this.setColor(o.color);
  }
}
class BraceBetweenPoints extends Brace {
  constructor(a, b, dir, o) {
    a = V(a); b = V(b);
    const line = internal(() => new Line(a, b));
    if (!dir || isPlain(dir)) { o = dir; dir = rotateVector(normalize(sub(b, a)), -PI / 2); }
    super(line, dir, o);
  }
}
// ---- functions and curves
class ParametricFunction extends VMobject {
  constructor(fn, o) {
    super();
    if (typeof fn !== "function") throw new Error(`ParametricFunction(): expected a function t => [x, y], got ${describe(fn)}`);
    o = opts(o, "ParametricFunction", ["tRange", "useSmoothing", "discontinuities"]);
    const tr = o.tRange || [0, 1];
    const n = Math.max(2, Math.ceil(Math.abs(tr[1] - tr[0]) / (tr[2] || (tr[1] - tr[0]) / 100)));
    const pts = [];
    for (let i = 0; i <= n; i++) { const t = tr[0] + ((tr[1] - tr[0]) * i) / n; const p = fn(t); if (Array.isArray(p) && isFinite(p[0]) && isFinite(p[1])) pts.push([p[0], p[1], 0]); }
    this.paths = pts.length > 1 ? [o.useSmoothing === false ? polySub(pts, false) : smoothSub(pts)] : [];
    this._style(o, { color: "YELLOW" });
  }
}
class FunctionGraph extends ParametricFunction {
  constructor(fn, o) { o = Object.assign({}, o); const xr = o.xRange || o.x_range || [-FW / 2, FW / 2]; delete o.xRange; delete o.x_range; o.tRange = xr; super((x) => [x, fn(x)], o); }
}
class TracedPath extends VMobject {
  constructor(fn, o) {
    super();
    o = opts(o, "TracedPath", ["dissipatingTime", "minDistance"]);
    this._style(o, { color: "WHITE", strokeWidth: 2 });
    const pts = [];
    const md = o.minDistance ?? 0.02;
    this.addUpdater((m) => {
      const p = V(typeof fn === "function" ? fn() : fn.getCenter());
      if (!pts.length || distance(pts[pts.length - 1], p) > md) pts.push(p);
      m.paths = pts.length > 1 ? [polySub(pts, false)] : [];
      m._touch();
    });
  }
}
// ---- SVG import
class SVGMobject extends VGroup {
  constructor(src, o) {
    super();
    o = opts(o, "SVGMobject", ["height", "width", "fillColor", "strokeColor"]);
    const raw = /<svg[\s>]/i.test(src) ? src : src;
    const data = JSON.parse(__host_svg(raw));
    INTERNAL++;
    try {
      for (const g of data.g) {
        const m = new VMobject();
        m.paths = g.p;
        if (g.fill) { m.fillRGB = g.fill.slice(0, 3); m.fillOpacity = g.fill[3]; } else m.fillOpacity = 0;
        if (g.stroke) { m.strokeRGB = g.stroke.slice(0, 3); m.strokeOpacity = g.stroke[3]; m.strokeWidth = (g.sw || 1) * 0; m._svgSW = g.sw || 1; } else m.strokeWidth = 0;
        m._unit = false;
        this.add(m);
      }
    } finally { INTERNAL--; }
    this._desc = "SVGMobject(" + short(src, 30) + ")";
    const h = o.height ?? (o.width ? null : 2);
    if (h) this.setHeight(h); else this.setWidth(o.width);
    // stroke widths scale with the import
    const k = this.getHeight() / Math.max(1e-9, data.h);
    for (const m of this.children) if (m._svgSW) m.strokeWidth = (m._svgSW * k) / 0.01;
    this.center();
    if (o.color) this.setColor(o.color);
    if (o.fillColor) this.setFill(o.fillColor);
    if (o.strokeColor) this.setStroke(o.strokeColor);
  }
}
