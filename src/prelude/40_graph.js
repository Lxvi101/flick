// ------------------------------------------------------------------ number lines, axes, plots
function rangeOf(r, who, def) {
  if (r === undefined || r === null) return def.slice();
  if (!Array.isArray(r) || r.length < 2 || r.some((x) => typeof x !== "number" || !isFinite(x))) throw new Error(`${who}: expected [min, max, step], got ${describe(r)}`);
  const out = [r[0], r[1], r[2] ?? 1];
  if (out[1] <= out[0]) throw new Error(`${who}: max must be greater than min, got ${describe(r)}`);
  if (out[2] <= 0) throw new Error(`${who}: step must be positive, got ${describe(r)}`);
  return out;
}
function placesFor(step) { let s = String(+step.toPrecision(10)); return s.includes(".") ? s.split(".")[1].length : 0; }
class NumberLine extends VMobject {
  constructor(o) {
    super();
    o = opts(o, "NumberLine", ["xRange", "length", "unitSize", "includeTicks", "tickSize", "includeNumbers", "numbersToInclude", "numbersToExclude", "decimalNumberConfig", "numDecimalPlaces", "fontSize", "labelDirection", "lineToNumberBuff", "includeTip", "tipLength", "tipWidth", "rotation", "numbersWithElongatedTicks", "longerTickMultiple", "excludeOriginTick", "tipAtStart", "labelConstructor"]);
    const xr = rangeOf(o.xRange, "NumberLine xRange", [-8, 8, 1]);
    this.xRange = xr;
    const len = o.length ?? (xr[1] - xr[0]) * (o.unitSize ?? 1);
    this._style(o, { color: "WHITE", strokeWidth: 2 });
    const a = [-len / 2, 0, 0], b = [len / 2, 0, 0];
    this._refs = [a, b];
    this.paths = [lineSub(a, b)];
    this._o = o;
    INTERNAL++;
    try {
      if (o.includeTicks !== false) {
        const ts = o.tickSize ?? 0.1;
        const ticks = new VMobject();
        ticks._unit = false;
        ticks.strokeRGB = this.strokeRGB; ticks.strokeWidth = this.strokeWidth;
        const subs = [];
        for (const x of this.getTickRange()) {
          if (o.excludeOriginTick && Math.abs(x) < 1e-9) continue;
          const elong = (o.numbersWithElongatedTicks || []).some((v) => Math.abs(v - x) < 1e-9);
          const h = ts * (elong ? o.longerTickMultiple ?? 2 : 1);
          const p = this.n2p(x);
          subs.push(lineSub([p[0], p[1] - h], [p[0], p[1] + h]));
        }
        ticks.paths = subs;
        this.ticks = ticks;
        this.add(ticks);
      }
      if (o.includeTip) {
        const tl = o.tipLength ?? 0.25, tw = o.tipWidth ?? 0.25;
        this.paths = [lineSub(a, [b[0] - tl * 0.9, 0])];
        const tip = new VMobject();
        tip._unit = false;
        tip.paths = [tipPaths(b, RIGHT, tl, tw)];
        tip.fillRGB = this.strokeRGB; tip.fillOpacity = 1; tip.strokeWidth = 0;
        this.tip = tip;
        this.add(tip);
        if (o.tipAtStart) {
          const t2 = new VMobject(); t2._unit = false; t2.paths = [tipPaths(a, LEFT, tl, tw)]; t2.fillRGB = this.strokeRGB; t2.fillOpacity = 1; t2.strokeWidth = 0;
          this.paths = [lineSub([a[0] + tl * 0.9, 0], [b[0] - tl * 0.9, 0])];
          this.add(t2);
        }
      }
    } finally { INTERNAL--; }
    if (o.rotation) this.rotate(o.rotation, { aboutPoint: ORIGIN });
    if (o.includeNumbers || o.numbersToInclude) this.addNumbers(o.numbersToInclude);
  }
  getTickRange() {
    // like Manim: anchored at 0 when the range spans it
    const [x0, x1, st] = this.xRange;
    const tip = this._o.includeTip, top = tip ? x1 - 1e-6 : x1 + 1e-6;
    const out = [];
    if ((x0 < x1 && x1 < 0) || x0 > 0) { for (let x = x0; x < top; x += st) out.push(+x.toFixed(10)); }
    else {
      for (let x = 0; x < top; x += st) out.push(+x.toFixed(10));
      for (let x = -st; x > x0 - 1e-6; x -= st) out.unshift(+x.toFixed(10));
    }
    return out;
  }
  n2p(x) {
    if (typeof x !== "number" || !isFinite(x)) throw new Error(`n2p(): expected a number, got ${describe(x)}`);
    const [a, b] = this._refs, [x0, x1] = this.xRange, t = (x - x0) / (x1 - x0);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 0];
  }
  numberToPoint(x) { return this.n2p(x); }
  p2n(p) {
    p = V(p);
    const [a, b] = this._refs, d = sub(b, a), t = dot(sub(p, a), d) / dot(d, d);
    return this.xRange[0] + t * (this.xRange[1] - this.xRange[0]);
  }
  pointToNumber(p) { return this.p2n(p); }
  getUnitSize() { return distance(this._refs[0], this._refs[1]) / (this.xRange[1] - this.xRange[0]); }
  getUnitVector() { return normalize(sub(this._refs[1], this._refs[0])); }
  getLength() { return distance(this._refs[0], this._refs[1]); }
  getNumberMobject(x, o) {
    o = Object.assign({}, this._o.decimalNumberConfig, o);
    const places = o.numDecimalPlaces ?? this._o.numDecimalPlaces ?? placesFor(this.xRange[2]);
    const m = this._o.labelConstructor ? this._o.labelConstructor(x) : new DecimalNumber(x, { numDecimalPlaces: places, fontSize: o.fontSize ?? this._o.fontSize ?? 36, color: o.color, groupWithCommas: false });
    const dir = V(o.direction ?? this._o.labelDirection ?? DOWN);
    m.nextTo(this.n2p(x), dir, o.buff ?? this._o.lineToNumberBuff ?? MED_SMALL_BUFF);
    if (x < 0 && dir[1] !== 0 && m instanceof DecimalNumber) m.shift(LEFT.times(m.getWidth() * 0.12));
    m._unit = false;
    return m;
  }
  addNumbers(xs, o) {
    o = o || {};
    const ex = (o.exclude ?? this._o.numbersToExclude ?? []).map(Number);
    xs = xs || this.getTickRange();
    const nums = new VGroup();
    nums._unit = false;
    INTERNAL++;
    try { for (const x of xs) if (!ex.some((e) => Math.abs(e - x) < 1e-9)) nums.add(this.getNumberMobject(x, o)); }
    finally { INTERNAL--; }
    if (this.numbers) this.remove(this.numbers);
    this.numbers = nums;
    this.add(nums);
    return nums;
  }
  addLabels(dict, o) {
    o = o || {};
    const g = new VGroup();
    for (const k of Object.keys(dict)) { const m = textish(dict[k], { fontSize: o.fontSize ?? 36 }); m.nextTo(this.n2p(+k), o.direction ?? this._o.labelDirection ?? DOWN, o.buff ?? MED_SMALL_BUFF); g.add(m); }
    this.labels = g;
    this.add(g);
    return g;
  }
}
class UnitInterval extends NumberLine { constructor(o) { super(Object.assign({ xRange: [0, 1, 0.1], unitSize: 10, numbersWithElongatedTicks: [0, 1], numDecimalPlaces: 1 }, o)); } }

function catmull(pts) { return smoothSub(pts); }
class Axes extends VGroup {
  constructor(o) {
    super();
    o = opts(o, this.constructor.name, ["xRange", "yRange", "xLength", "yLength", "axisConfig", "xAxisConfig", "yAxisConfig", "tips", "includeNumbers", "includeTicks", "numbersToExclude", "fontSize", "axisColor", "strokeWidth"]);
    this._o = o;
    const xr = rangeOf(o.xRange, `${this.constructor.name} xRange`, [-7, 7, 1]);
    const yr = rangeOf(o.yRange, `${this.constructor.name} yRange`, [-4, 4, 1]);
    const base = Object.assign({ includeTip: o.tips ?? true, numbersToExclude: o.numbersToExclude ?? [0], color: o.axisColor ?? o.color ?? "WHITE", strokeWidth: o.strokeWidth ?? 2 }, o.includeNumbers !== undefined ? { includeNumbers: o.includeNumbers } : {}, o.includeTicks !== undefined ? { includeTicks: o.includeTicks } : {}, o.fontSize ? { fontSize: o.fontSize } : {}, o.axisConfig);
    const xo = Object.assign({}, base, { xRange: xr, length: o.xLength ?? 12, labelDirection: DOWN }, o.xAxisConfig);
    const yo = Object.assign({}, base, { xRange: yr, length: o.yLength ?? 6, labelDirection: LEFT }, o.yAxisConfig);
    INTERNAL++;
    try {
      const shiftFor = (r) => (r[0] <= 0 && r[1] >= 0 ? 0 : Math.abs(r[0]) < Math.abs(r[1]) ? r[0] : r[1]);
      this.xAxis = new NumberLine(Object.assign({}, xo, { includeNumbers: false, numbersToInclude: undefined }));
      this.xAxis.shift(this.xAxis.n2p(shiftFor(xr)).neg());
      this.yAxis = new NumberLine(Object.assign({}, yo, { includeNumbers: false, numbersToInclude: undefined }));
      this.yAxis.shift(this.yAxis.n2p(shiftFor(yr)).neg());
      this.yAxis.rotate(PI / 2, { aboutPoint: ORIGIN });
      this._origin = [shiftFor(xr), shiftFor(yr)];
      this.xAxis._unit = false; this.yAxis._unit = false;
      this.add(this.xAxis, this.yAxis);
      // center the box spanned by the ranges
      const c = this.c2p((xr[0] + xr[1]) / 2, (yr[0] + yr[1]) / 2);
      this.shift(c.neg());
      if (xo.includeNumbers || xo.numbersToInclude) this.xAxis.addNumbers(xo.numbersToInclude, { exclude: xo.numbersToExclude, direction: DOWN });
      if (yo.includeNumbers || yo.numbersToInclude) this.yAxis.addNumbers(yo.numbersToInclude, { exclude: yo.numbersToExclude, direction: LEFT });
      for (const ax of [this.xAxis, this.yAxis]) if (ax.numbers) for (const n of ax.numbers.children) { n._unit = true; }
    } finally { INTERNAL--; }
    this.axes = viewGroup([this.xAxis, this.yAxis]);
    this._unit = false;
    this._desc = this.constructor.name;
  }
  get xRange() { return this.xAxis.xRange; }
  get yRange() { return this.yAxis.xRange; }
  getOrigin() { return this.c2p(0, 0); }
  c2p(x, y) {
    if (Array.isArray(x)) { y = x[1]; x = x[0]; }
    if (typeof x !== "number" || typeof y !== "number" || !isFinite(x) || !isFinite(y)) throw new Error(`c2p(x, y): expected two numbers, got ${describe(x)}, ${describe(y)}`);
    const xa = this.xAxis._refs, ya = this.yAxis._refs, xr = this.xAxis.xRange, yr = this.yAxis.xRange;
    const tx = (x - xr[0]) / (xr[1] - xr[0]), ty = (y - yr[0]) / (yr[1] - yr[0]) - (this._origin[1] - yr[0]) / (yr[1] - yr[0]);
    return [xa[0][0] + (xa[1][0] - xa[0][0]) * tx + (ya[1][0] - ya[0][0]) * ty, xa[0][1] + (xa[1][1] - xa[0][1]) * tx + (ya[1][1] - ya[0][1]) * ty, 0];
  }
  coordsToPoint(x, y) { return this.c2p(x, y); }
  p2c(p) { p = V(p); return [this.xAxis.p2n(p), this.yAxis.p2n(p)]; }
  pointToCoords(p) { return this.p2c(p); }
  getXAxis() { return this.xAxis; }
  getYAxis() { return this.yAxis; }
  getAxes() { return this.axes; }
  _samples(xr, n) { const out = []; for (let i = 0; i <= n; i++) out.push(xr[0] + ((xr[1] - xr[0]) * i) / n); return out; }
  plot(fn, o) {
    if (typeof fn !== "function") throw new Error(`plot(): expected a function x => y, got ${describe(fn)}`);
    o = opts(o, "plot", ["xRange", "discontinuities", "useSmoothing", "dt", "samples"]);
    const xr = o.xRange ? [o.xRange[0], o.xRange[1]] : [this.xRange[0], this.xRange[1]];
    const span = this.c2p(xr[1], 0)[0] - this.c2p(xr[0], 0)[0];
    const n = o.samples ?? clamp(Math.round(Math.abs(span) * 20), 64, 600);
    const yr = this.yRange, ypad = (yr[1] - yr[0]) * 0.25;
    const disc = (o.discontinuities || []).slice().sort((a, b) => a - b);
    const runs = [];
    let cur = [];
    const xs = this._samples(xr, n);
    for (const d of disc) if (d > xr[0] && d < xr[1]) { xs.push(d - 1e-6, d + 1e-6); }
    xs.sort((a, b) => a - b);
    let prevX = null;
    for (const x of xs) {
      let y;
      try { y = fn(x); } catch (e) { y = NaN; }
      const crossed = prevX !== null && disc.some((d) => prevX < d && x > d);
      prevX = x;
      if (crossed && cur.length) { runs.push(cur); cur = []; }
      if (typeof y !== "number" || !isFinite(y) || y < yr[0] - ypad || y > yr[1] + ypad) { if (cur.length) { runs.push(cur); cur = []; } continue; }
      cur.push(this.c2p(x, y));
    }
    if (cur.length) runs.push(cur);
    const g = internal(() => new VMobject());
    g.paths = runs.filter((r) => r.length > 1).map((r) => (o.useSmoothing === false ? polySub(r, false) : catmull(r)));
    g._line = INTERNAL ? 0 : userLine();
    g._style(o, { color: "YELLOW" });
    g._unit = true;
    g._desc = "graph";
    g.underlyingFunction = fn;
    g._axes = this;
    g._xr = xr;
    return g;
  }
  plotParametricCurve(fn, o) {
    o = opts(o, "plotParametricCurve", ["tRange", "useSmoothing", "samples"]);
    const tr = o.tRange || [0, 1];
    const n = o.samples ?? 200;
    const pts = [];
    for (let i = 0; i <= n; i++) { const t = tr[0] + ((tr[1] - tr[0]) * i) / n; const p = fn(t); if (Array.isArray(p) && isFinite(p[0]) && isFinite(p[1])) pts.push(this.c2p(p[0], p[1])); }
    const g = internal(() => new VMobject());
    g.paths = pts.length > 1 ? [o.useSmoothing === false ? polySub(pts, false) : catmull(pts)] : [];
    g._style(o, { color: "YELLOW" });
    g._desc = "curve";
    return g;
  }
  plotPolarGraph(fn, o) { o = Object.assign({ tRange: [0, TAU] }, o); return this.plotParametricCurve((t) => [fn(t) * Math.cos(t), fn(t) * Math.sin(t)], o); }
  plotImplicitCurve() { throw new Error("plotImplicitCurve is not supported; use plotParametricCurve"); }
  plotLineGraph(xs, ys, o) {
    o = opts(o, "plotLineGraph", ["lineColor", "addVertexDots", "vertexDotRadius", "vertexDotStyle"]);
    const pts = xs.map((x, i) => this.c2p(x, ys[i]));
    const g = new VGroup();
    INTERNAL++;
    try {
      const line = new VMobject({ color: o.lineColor ?? o.color ?? "YELLOW", strokeWidth: o.strokeWidth ?? 4 });
      line.setPointsAsCorners(pts);
      line._unit = false;
      g.add(line);
      g.line = line;
      if (o.addVertexDots !== false) { g.dots = new VGroup(...pts.map((p) => new Dot(p, { radius: o.vertexDotRadius ?? 0.08, color: o.lineColor ?? o.color ?? "YELLOW" }))); g.dots._unit = false; for (const d of g.dots) d._unit = false; g.add(g.dots); }
    } finally { INTERNAL--; }
    g._unit = true;
    g._desc = "lineGraph";
    return g;
  }
  i2gp(x, graph) {
    const fn = graph && graph.underlyingFunction;
    if (!fn) throw new Error("i2gp(x, graph): graph must come from axes.plot()");
    return this.c2p(x, fn(x));
  }
  inputToGraphPoint(x, g) { return this.i2gp(x, g); }
  inputToGraphCoords(x, g) { return [x, g.underlyingFunction(x)]; }
  slopeOfTangent(x, g, dx = 1e-5) { const f = g.underlyingFunction; return (f(x + dx) - f(x - dx)) / (2 * dx); }
  angleOfTangent(x, g, dx = 1e-5) { const p0 = this.i2gp(x - dx, g), p1 = this.i2gp(x + dx, g); return angleOf(sub(p1, p0)); }
  getGraphLabel(graph, label = "f(x)", o) {
    o = opts(o, "getGraphLabel", ["xVal", "direction", "buff", "dot", "fontSize"]);
    const m = label instanceof Mobject ? label : new MathTex(String(label), { fontSize: o.fontSize, color: o.color ?? graph.getColor() });
    const x = o.xVal ?? graph._xr[1];
    const p = this.i2gp(x, graph);
    m.nextTo(p, o.direction ?? UR, o.buff ?? MED_SMALL_BUFF);
    return m;
  }
  getAxisLabels(xLabel = "x", yLabel = "y", o) {
    return new VGroup(this.getXAxisLabel(xLabel, o), this.getYAxisLabel(yLabel, o));
  }
  _axisLabel(axis, label, o) {
    o = o || {};
    const m = label instanceof Mobject ? label : new MathTex(String(label), { fontSize: o.fontSize ?? 40 });
    m.nextTo(axis.getCorner(o.edge ?? UR), o.direction ?? UR, o.buff ?? SMALL_BUFF);
    return m.shiftOntoScreen(MED_SMALL_BUFF);
  }
  getXAxisLabel(label = "x", o) { return this._axisLabel(this.xAxis, label, o); }
  getYAxisLabel(label = "y", o) { return this._axisLabel(this.yAxis, label, o); }
  getVerticalLine(p, o) {
    o = opts(o, "getVerticalLine", ["lineFunc", "dashed"]);
    p = V(p);
    const base = [p[0], this.c2p(0, this._origin[1])[1]];
    const L = o.lineFunc || (o.dashed === false ? Line : DashedLine);
    return new L(base, p, { color: o.color ?? "WHITE", strokeWidth: o.strokeWidth ?? 2 });
  }
  getHorizontalLine(p, o) {
    o = opts(o, "getHorizontalLine", ["lineFunc", "dashed"]);
    p = V(p);
    const base = [this.c2p(this._origin[0], 0)[0], p[1]];
    const L = o.lineFunc || (o.dashed === false ? Line : DashedLine);
    return new L(base, p, { color: o.color ?? "WHITE", strokeWidth: o.strokeWidth ?? 2 });
  }
  getLinesToPoint(p, o) { return new VGroup(this.getVerticalLine(p, o), this.getHorizontalLine(p, o)); }
  // keep areas/rectangles finite and near the visible range (1/x at 0, etc.)
  _clampY(y) {
    const yr = this.yRange, pad = (yr[1] - yr[0]) * 0.25;
    if (typeof y !== "number" || Number.isNaN(y)) return 0;
    return Math.max(yr[0] - pad, Math.min(yr[1] + pad, y));
  }
  getArea(graph, o) {
    o = opts(o, "getArea", ["xRange", "boundedGraph", "samples"]);
    const f = graph.underlyingFunction;
    if (!f) throw new Error("getArea(graph): graph must come from axes.plot()");
    const xr = o.xRange || graph._xr;
    const g2 = o.boundedGraph && o.boundedGraph.underlyingFunction;
    const n = o.samples ?? 120;
    const top = [], bot = [];
    const cy = (fn, x) => this._clampY(fn ? fn(x) : 0);
    for (let i = 0; i <= n; i++) { const x = xr[0] + ((xr[1] - xr[0]) * i) / n; top.push(this.c2p(x, cy(f, x))); bot.push(this.c2p(x, cy(g2, x))); }
    const m = new VMobject();
    m.paths = [polySub(top.concat(bot.reverse()), true)];
    m._style(o, { color: o.color ?? "BLUE", fillOpacity: o.fillOpacity ?? o.opacity ?? 0.5, strokeWidth: 0 });
    if (o.color) m.fillRGB = parseColor(o.color);
    m.opacity = 1;
    m._desc = "area";
    return m;
  }
  getRiemannRectangles(graph, o) {
    o = opts(o, "getRiemannRectangles", ["xRange", "dx", "inputSampleType", "colors", "fillOpacity", "blend", "showSignedArea", "boundedGraph"]);
    const f = graph.underlyingFunction;
    const xr = o.xRange || graph._xr;
    const dx = o.dx ?? 0.1;
    const n = Math.max(1, Math.round((xr[1] - xr[0]) / dx));
    const cols = colorGradient((o.colors || (o.color ? [o.color] : ["BLUE", "GREEN"])), n);
    const g = new VGroup();
    INTERNAL++;
    try {
      for (let i = 0; i < n; i++) {
        const x0 = xr[0] + i * dx, x1 = x0 + dx;
        const xs = o.inputSampleType === "right" ? x1 : o.inputSampleType === "center" ? (x0 + x1) / 2 : x0;
        const y = this._clampY(f(xs)), yb = this._clampY(o.boundedGraph ? o.boundedGraph.underlyingFunction(xs) : 0);
        const p0 = this.c2p(x0, yb), p1 = this.c2p(x1, y);
        const r = new VMobject();
        r.paths = [rectSub(Math.min(p0[0], p1[0]), Math.min(p0[1], p1[1]), Math.max(p0[0], p1[0]), Math.max(p0[1], p1[1]))];
        r.fillRGB = parseColor(cols[i]); r.fillOpacity = o.fillOpacity ?? 0.7; r.strokeRGB = parseColor("BLACK"); r.strokeWidth = o.strokeWidth ?? 1;
        r._unit = false;
        g.add(r);
      }
    } finally { INTERNAL--; }
    g._unit = true;
    g._desc = "riemannRectangles";
    return g;
  }
  getT_label() { throw new Error("use getGraphLabel"); }
  addCoordinates(...a) { this.xAxis.addNumbers(); this.yAxis.addNumbers(); return this; }
}
class NumberPlane extends Axes {
  constructor(o) {
    o = Object.assign({}, o);
    const bl = o.backgroundLineStyle || o.background_line_style || {};
    const fr = o.fadedLineRatio ?? o.faded_line_ratio ?? 1;
    for (const k of ["backgroundLineStyle", "background_line_style", "fadedLineRatio", "faded_line_ratio"]) delete o[k];
    const xr = o.xRange || o.x_range || [-FW / 2, FW / 2, 1], yr = o.yRange || o.y_range || [-FH / 2, FH / 2, 1];
    const ac = Object.assign({ includeTicks: false, strokeWidth: 2 }, o.axisConfig || o.axis_config);
    delete o.axisConfig; delete o.axis_config;
    super(Object.assign({ xRange: xr, yRange: yr, xLength: (xr[1] - xr[0]), yLength: (yr[1] - yr[0]), tips: false, axisConfig: ac }, o));
    const X = this.xRange, Y = this.yRange;
    const lines = (step, sty) => {
      const m = internal(() => new VMobject());
      const subs = [];
      const xs = [], ys = [];
      for (let x = Math.ceil(X[0] / step - 1e-9) * step; x <= X[1] + 1e-9; x += step) if (Math.abs(x - this._origin[0]) > 1e-9) xs.push(x);
      for (let y = Math.ceil(Y[0] / step - 1e-9) * step; y <= Y[1] + 1e-9; y += step) if (Math.abs(y - this._origin[1]) > 1e-9) ys.push(y);
      for (const x of xs) subs.push(lineSub(this.c2p(x, Y[0]), this.c2p(x, Y[1])));
      for (const y of ys) subs.push(lineSub(this.c2p(X[0], y), this.c2p(X[1], y)));
      m.paths = subs;
      m.strokeRGB = parseColor(sty.strokeColor ?? sty.stroke_color ?? sty.color ?? "BLUE_D");
      m.strokeWidth = sty.strokeWidth ?? sty.stroke_width ?? 2;
      m.strokeOpacity = sty.strokeOpacity ?? sty.stroke_opacity ?? 1;
      m._unit = false;
      return m;
    };
    this.backgroundLines = lines(X[2], bl);
    this._noLint = true;
    const groupBg = [this.backgroundLines];
    if (fr > 1) { this.fadedLines = lines(X[2] / fr, Object.assign({}, bl, { strokeWidth: (bl.strokeWidth ?? 2) / 2, strokeOpacity: 0.4 })); groupBg.unshift(this.fadedLines); }
    for (const m of this.family()) m._noLint = true;
    for (const m of groupBg) m._noLint = true;
    // background lines go underneath the axes
    this.children = groupBg.concat(this.children);
    for (const m of groupBg) m._parent = this;
    this._reindex();
    this._touch();
  }
}
class ComplexPlane extends NumberPlane {
  n2p(z) { return Array.isArray(z) ? this.c2p(z[0], z[1]) : this.c2p(z, 0); }
}
class PolarPlane extends Axes {}
class BarChart extends Axes {
  constructor(values, o) {
    o = Object.assign({}, o);
    const names = o.barNames || o.bar_names || null;
    const cols = o.barColors || o.bar_colors || ["#003f5c", "#58508d", "#bc5090", "#ff6361", "#ffa600"];
    const bw = o.barWidth ?? o.bar_width ?? 0.6, bfo = o.barFillOpacity ?? o.bar_fill_opacity ?? 0.7, bsw = o.barStrokeWidth ?? o.bar_stroke_width ?? 3;
    for (const k of ["barNames", "bar_names", "barColors", "bar_colors", "barWidth", "bar_width", "barFillOpacity", "bar_fill_opacity", "barStrokeWidth", "bar_stroke_width"]) delete o[k];
    const n = values.length;
    const ymax = Math.max(...values, 0), ymin = Math.min(...values, 0);
    const yr = o.yRange || o.y_range || [ymin, ymax > 0 ? ymax * 1.1 : 1, Math.max(1, Math.round((ymax - ymin) / 5))];
    delete o.yRange; delete o.y_range;
    super(Object.assign({ xRange: [0, n, 1], yRange: yr, xLength: o.xLength ?? Math.min(n, 10), yLength: o.yLength ?? 6, tips: false, xAxisConfig: { includeTicks: false }, yAxisConfig: { includeNumbers: true, numbersToExclude: [] } }, o));
    this._bw = bw; this._cols = colorGradient(cols, n); this._bfo = bfo; this._bsw = bsw;
    this.values = values.slice();
    this.bars = new VGroup();
    this.bars._unit = false;
    INTERNAL++;
    try { for (let i = 0; i < n; i++) this.bars.add(this._bar(i, values[i])); }
    finally { INTERNAL--; }
    this.add(this.bars);
    if (names) {
      this.barNames = new VGroup();
      INTERNAL++;
      try { names.forEach((s, i) => { const t = textish(s, { fontSize: 28 }); t.nextTo(this.c2p(i + 0.5, this._origin[1]), DOWN, MED_SMALL_BUFF); this.barNames.add(t); }); }
      finally { INTERNAL--; }
      this.add(this.barNames);
    }
  }
  _bar(i, v) {
    const p0 = this.c2p(i + 0.5 - this._bw / 2, 0), p1 = this.c2p(i + 0.5 + this._bw / 2, v);
    const r = new VMobject();
    r.paths = [rectSub(Math.min(p0[0], p1[0]), Math.min(p0[1], p1[1]), Math.max(p0[0], p1[0]), Math.max(p0[1], p1[1]) + (Math.abs(v) < 1e-9 ? 1e-4 : 0))];
    r.fillRGB = parseColor(this._cols[i]); r.fillOpacity = this._bfo; r.strokeRGB = r.fillRGB; r.strokeWidth = this._bsw;
    r._unit = true; r._desc = `bar ${i}`;
    return r;
  }
  changeBarValues(values) {
    values.forEach((v, i) => { const b = this.bars.children[i]; if (b) { const nb = internal(() => this._bar(i, v)); b.paths = nb.paths; b._touch(); } });
    this.values = values.slice();
    return this;
  }
  getBarLabels(o) {
    o = o || {};
    const g = new VGroup();
    this.bars.children.forEach((b, i) => { const t = new DecimalNumber(this.values[i], { numDecimalPlaces: o.numDecimalPlaces ?? 0, fontSize: o.fontSize ?? 28, color: o.color }); t.nextTo(b, this.values[i] >= 0 ? UP : DOWN, o.buff ?? MED_SMALL_BUFF); g.add(t); });
    return g;
  }
}
