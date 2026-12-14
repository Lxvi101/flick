# flick — API reference (read this once, then write scenes)

flick turns a small **synchronous JavaScript** scene file into an mp4 (+ a storyboard PNG).
The API is Manim Community's, in JS. No imports, no `async`, no build step.

```js
// explainer.js        →  flick explainer.js   (mp4 + explainer.sheet.png in ~1-3 s)
const title = Title("Pythagorean theorem");
const tri = Polygon([-2, -1.5], [2, -1.5], [2, 1.5], { color: BLUE, fillOpacity: 0.3, name: "triangle" });
const eq = MathTex("a^2", "+", "b^2", "=", "c^2").toEdge(DOWN);

// animations inside a voiceover play while the sentence is spoken
voiceover("In a right triangle, the squares on the two legs add up to the square on the hypotenuse.", (vo) => {
  play(Write(title));
  play(Create(tri), { runTime: vo.remaining * 0.5 });
});
voiceover("In symbols: a squared plus b squared equals c squared.", () => {
  play(Write(eq));
  play(Circumscribe(eq.getPartByTex("c^2")));
});
wait(1);
```

## Workflow (fast feedback loop)

| command | what you get | typical time |
|---|---|---|
| `flick check scene.js` | runs the script: timeline, warnings (off-screen, overlapping text, typos), no pixels | ~0.1 s |
| `flick sheet scene.js` | `scene.sheet.png`: one frame per animation end, labelled with time + animation | ~0.2 s |
| `flick frame scene.js -t 2.5` | one exact frame, full resolution: `scene_2.50s.png` (`-t 1,2,3` → grid `scene.frames.png`) | ~0.2 s |
| `flick scene.js --draft` | 480p 15 fps preview mp4 | ~0.3 s |
| `flick scene.js` | 1080p30 mp4 + storyboard (+ speech for new sentences) | ~1 s per 6 s of video |

Options: `-o out.mp4|.webm|.gif|.mov|.png`, `-r 720p|1080p|4k|square|vertical|WxH`, `--fps N`,
`--from T --to T`, `--frames DIR` (PNG sequence), `--voice NAME`, `--no-tts`, `--captions`, `-q`.
**Look at the storyboard PNG** after every change; it is the cheapest way to catch layout bugs.
Every error points at your line with a code frame. Warnings report lines too; fix them.
The storyboard shows each step's *end* state (up to 16 tiles; `--tiles N` for more). To check how a transform looks *mid-way*, `flick frame -t` a time inside it.

## Coordinates

- The frame is **8 units tall** and 14.22 wide (16:9), origin at the center, y up. Edges: x ∈ [-7.1, 7.1], y ∈ [-4, 4].
- Points are arrays `[x, y]` (a 3rd `z` is ignored). Directions: `UP DOWN LEFT RIGHT UL UR DL DR ORIGIN`.
- JS has no vector operators: `2*UP` is NaN. Use `UP.times(2)`, `UP.plus(LEFT)`, `p.minus(q)`, `v.div(2)`, `v.neg()`, `v.rotate(a)`, `v.norm()`, `v.unit()`
  (or `vadd(a, b)`, `vsub`, `vmul`, `midpoint`, `distance`, `normalize`, `rotateVector`, `angleOf`, `polar(r, θ)`, `interpolate(a, b, t)`).
- Angles are radians: `PI`, `TAU`, `90 * DEGREES`. Buffers: `SMALL_BUFF` .1, `MED_SMALL_BUFF` .25, `MED_LARGE_BUFF` .5, `LARGE_BUFF` 1.

## Scene functions

- `play(...animations, {runTime, rateFunc, lagRatio})`: run animations together. Options apply to each one. Arrays are flattened.
- `wait(seconds = 1)`
- `add(...mobs)` / `remove(...mobs)` / `clear()`: show or hide instantly. Removing hides the mobject even if a group on screen contains it.
- `bringToFront(m)` / `bringToBack(m)`; `scene.mobjects` (top-level objects on screen); `time()` (current scene time).
- `config({width, height, resolution: "720p"|"vertical"|…, fps, background: "#1e1e2e", voice, captions})`: call it first. CLI flags win.
- `self.play`, `scene.play` and snake_case (`self.wait`, `run_time`, `rate_func`, `next_to`, `set_color`, …) all work, so Manim code ports by syntax only.
- Constructors work with or without `new`. Options are one object: `Circle({ radius: 2, color: RED })`.
- `Math.random()` is seeded (deterministic renders). Use `randomSeed(n)` or `random(a, b)`.
- `print(...)` / `console.log(...)` write to stderr.

## Mobjects

Style options (every mobject): `color`, `fillColor`, `fillOpacity`, `strokeColor`, `strokeWidth` (4 = default line), `strokeOpacity`, `opacity`, `zIndex`, `dash: true | [dash, gap]`, `name` (label used in the timeline and warnings).
Groups take them as a last argument: `VGroup(a, b, {name: "pointer", color: YELLOW})`. You can also set `m.name = "pointer"`.

**Shapes**:
- `Circle({radius=1})`, red. `Dot(point?, {radius=.08})`, white.
- `Ellipse({width, height})`. `Arc({radius, startAngle, angle, arcCenter})`. `ArcBetweenPoints(a, b, {angle})`.
- `Sector({radius|outerRadius, innerRadius, startAngle, angle})`. `Annulus({innerRadius, outerRadius})`.
- `Square({sideLength=2})`, `Rectangle({width=4, height=2})`, `RoundedRectangle({cornerRadius=.5, …})`.
- `Triangle()`, `RegularPolygon(n)`, `Polygon(p1, p2, …, {cornerRadius})` (blue), `Star(n=5, {outerRadius, innerRadius})`.
- `VMobject().setPointsAsCorners(pts)` / `.setPointsSmoothly(pts)` for custom paths.

**Lines and arrows**:
- `Line(a, b, {buff, pathArc})`. `DashedLine(a, b)`. `Arrow(a, b, {buff=.25, strokeWidth=6, tipLength=.35})`. `DoubleArrow`. `Vector([x, y])`.
- `CurvedArrow(a, b, {angle})`. The ends (`a`, `b`) may be mobjects: the line goes edge to edge.
- `Line` methods: `getStart() getEnd() getAngle() getLength() getUnitVector() putStartAndEndOn(a, b)`.
- `TangentLine(curve, alpha, {length})`, `Angle(line1, line2, {radius, otherAngle})`, `RightAngle(l1, l2)`.

**Annotations**:
- `SurroundingRectangle(m, {buff=.1, color=YELLOW, cornerRadius})`, `BackgroundRectangle(m)`, `Underline(m)`, `Cross(m)`.
- `Brace(m, DOWN)` with `.getText("label")`, `.getTex("x")` and `.getTip()`. `BraceLabel(m, "x^2", {direction})`. `BraceBetweenPoints(a, b)`.

**Text** (Inter font, `fontSize` 48 by default; `font: "mono"`, a system font family or a .ttf/.otf path):
- `Text(str, {fontSize, weight: BOLD|400…900, align: "center"|"left"|"right", lineSpacing, italic, wrap: maxWidth, t2c: {"word": RED, "[0:5]": BLUE}, t2w: {"word": BOLD}, gradient: [BLUE, GREEN]})`.
  Multi-line with `\n`. `text.getPart("word")` returns that substring's glyphs, and `text[i]` is the i-th glyph (spaces have no glyph).
- `MarkupText("<b>bold</b> <i>it</i> <span color='red'>red</span>")`, `Paragraph("line 1", "line 2")`.
- `Title("…", {underline: true})` sits at the top edge. `BulletedList("a", "b", {fontSize: 36})`: items are rows, `list[1]`.

**Math** (LaTeX via bundled MathJax; packages: ams, physics, mhchem, braket, cancel, color, mathtools, boldsymbol):
- `MathTex("a^2", "+", "b^2", "=", "c^2", {fontSize, t2c: {"a": RED}})`: each argument is a part, so `eq[0]` is the part "a^2" and `eq[0][1]` is the glyph "2".
  `"{{a^2}} + {{b^2}}"` splits into parts too. Use `eq.getPartByTex("c^2")` and `eq.setColorByTex("a", RED)`.
- `Tex("Text with $x^2$ math")`. **In JS strings, escape backslashes**: `"\\frac{1}{2}"`, or use `String.raw\`\frac{1}{2}\``.
- Math uses the LaTeX serif font. For sans-serif to match `Text`, write `\\mathsf{...}`, or use `Text` for words.
- `Matrix([[1, 2], [3, 4]], {bracket: "[" | "(" | "|"})` with `.getEntries()`, `.entry(r, c)`, `.getRows()`, `.getColumns()` and `.getBrackets()`.

**Numbers**:
- `DecimalNumber(3.14, {numDecimalPlaces=2, includeSign, unit: "\\%", edgeToFix: LEFT})` with `.setValue(v)` / `.getValue()`. `Integer(5)`.
- `Variable(2.5, "x")` shows `x = 2.50`; animate it with `v.tracker`.

**Code**: `Code(src, {language: "python"|"js"|"rust"|"c"|"go", lineNumbers, fontSize=24, background})`.
`code.line(3)` returns line 3 (1-based) for highlighting.

**Tables**: `Table([["a", "b"], ["1", "2"]], {colLabels, rowLabels, includeOuterLines, fontSize})` with `.cell(r, c)` (0-based, labels included), `.getRows()` and `.getColumns()`.

**Graphs**:
- `NumberLine({xRange: [min, max, step], length, includeNumbers, includeTip, numbersToExclude})` with `.n2p(x)` and `.p2n(p)`.
- `Axes({xRange: [-7, 7, 1], yRange: [-4, 4, 1], xLength: 12, yLength: 6, tips: true, includeNumbers, axisConfig, xAxisConfig, yAxisConfig})`:
  - `.c2p(x, y)` → point, `.p2c(point)`, `.getOrigin()`.
  - `.plot(x => y, {xRange: [a, b], color, discontinuities: [..]})` returns a graph. Values outside the y-range are dropped.
  - `.plotParametricCurve(t => [x, y], {tRange})`, `.plotPolarGraph(θ => r)`, `.plotLineGraph(xs, ys, {addVertexDots})`.
  - `.i2gp(x, graph)` → the point on the graph. `.getGraphLabel(graph, "f(x)", {xVal, direction})`. `.getAxisLabels("x", "y")`.
  - `.getArea(graph, {xRange, color, opacity, boundedGraph})`, `.getRiemannRectangles(graph, {xRange, dx, colors})`.
  - `.getVerticalLine(point)`, `.getHorizontalLine(point)`, `.slopeOfTangent(x, graph)`.
- `NumberPlane({xRange, yRange, backgroundLineStyle, fadedLineRatio})` fills the frame by default.
- `BarChart([3, 5, 2], {barNames, yRange, barColors})` with `.changeBarValues(vals)` (animate it) and `.getBarLabels()`.
- `FunctionGraph(x => y, {xRange})` and `ParametricFunction(t => [x, y], {tRange})` work in raw frame coordinates.

**Groups and misc**: `VGroup(a, b, c)` / `Group(...)` with `.arrange(DOWN, {buff})` and `.arrangeInGrid({rows, cols, buff})`. Group objects support indexing, `.length`, `for…of`, `.add()` and `.remove()`.
`SVGMobject("file.svg" | "<svg…>", {height})`. `ValueTracker(v)`. `alwaysRedraw(() => mobject)`. `TracedPath(() => point)`.

### Mobject methods (all chainable unless they return a value)

- **Position**: `shift(vec)`, `moveTo(point|mob, alignedEdge?)`, `nextTo(mob|point, dir=RIGHT, buff=.25, alignedEdge?)`, `toEdge(UP, buff=.5)`, `toCorner(UL)`, `center()`,
  `alignTo(mob, LEFT)`, `setX/setY`, `arrange(...)`, `shiftOntoScreen()`.
- **Size**: `scale(k, {aboutPoint|aboutEdge})`, `rotate(angle, {aboutPoint})`, `flip(axis)`, `stretch(k, dim)`, `setWidth(w)` / `setHeight(h)`, `matchWidth(m)`, `replace(m)`, `surround(m)`.
- **Query**: `getCenter() getX() getY() getLeft() getRight() getTop() getBottom() getCorner(UL) getWidth() getHeight()` (also `.width`, `.height`), `getStart() getEnd() pointFromProportion(t)`, `getColor()`.
- **Style**: `setColor(c)`, `setFill(c, opacity)`, `setStroke(c, width, opacity)`, `setOpacity(o)`, `fade(0.5)`, `setZIndex(z)`, `setDash()`, `setColorByGradient(BLUE, GREEN)`.
- **State**: `copy()`, `become(m)`, `saveState()` + `Restore(m)`, `generateTarget()` (then edit `m.target` and play `MoveToTarget(m)`).
- **Updaters**: `addUpdater((m, dt) => …)`, `removeUpdater(f)`, `clearUpdaters()`.
- **Animate**: `m.animate.shift(RIGHT).setColor(RED)` is an animation. Pass options with `m.animate({runTime: 2, rateFunc: linear}).scale(2)` or to `play`.

## Animations

All animations take `{runTime (or duration), rateFunc, lagRatio}` plus their own options.
An animation's target can be one mobject, several (`FadeOut(a, b, c)`), or an array (`Create([a, b])`); the targets keep their own groups.

- **Create / show**:
  - `Create(m)` draws strokes. `Uncreate(m)`.
  - `Write(m)` draws the outline, then fills it (text/math). `Unwrite(m)`. `DrawBorderThenFill(m)`.
  - `FadeIn(m, {shift: UP, scale: 0.5, targetPosition})` and `FadeOut(m, {shift})`.
  - `GrowFromCenter(m)`, `GrowFromPoint(m, p)`, `GrowFromEdge(m, DOWN)`, `GrowArrow(arrow)`, `SpinInFromNothing(m)`, `ShrinkToCenter(m)`.
  - `AddTextLetterByLetter(text, {timePerChar})`.
- **Transform**:
  - `Transform(a, b)`: `a` morphs into `b`'s shape; keep using `a` afterwards.
  - `ReplacementTransform(a, b)`: `a` is replaced by `b`; use `b` afterwards.
  - `TransformFromCopy(a, b)`, `FadeTransform(a, b)`.
  - `TransformMatchingTex(eqA, eqB)`: moves parts with equal TeX strings and fades the rest. This is the right tool for rearranging equations.
  - `TransformMatchingShapes(a, b)`, `MoveToTarget(m)`, `Restore(m)`, `ApplyMatrix([[a, b], [c, d]], m)`, `ApplyFunction(fn, m)`, `ApplyPointwiseFunction(p => p2, m)`.
  - `Swap(a, b)` / `CyclicReplace(a, b, c)`, `ClockwiseTransform` / `CounterclockwiseTransform`.
- **Emphasis**:
  - `Indicate(m, {scaleFactor: 1.2, color: YELLOW})`, `Circumscribe(m, {shape: "circle", color})`.
  - `Flash(pointOrMob, {color, flashRadius, numLines: 12, lineLength: 0.2})`: rays burst outward. Given a mobject, they start just outside it.
  - `FocusOn(point)`, `Wiggle(m)`, `ShowPassingFlash(m, {timeWidth})`, `ApplyWave(m)`.
  - `FadeToColor(m, RED)`, `ScaleInPlace(m, 1.5)`.
- **Motion**: `Rotate(m, angle, {aboutPoint})`, `Rotating(m, {angle: TAU, runTime: 5})`, `MoveAlongPath(m, path)`.
- **Numbers / custom**:
  - `ChangeDecimalToValue(decimal, 10)` or `tracker.animate.setValue(5)`.
  - `UpdateFromAlphaFunc(m, (m, a) => …)`, `UpdateFromFunc(m, m => …)`.
- **Composition**: `AnimationGroup(a, b, {lagRatio})`, `LaggedStart(a, b, c, {lagRatio: 0.1})`, `Succession(a, b)` (one after another, each with its own runTime), `LaggedStartMap(FadeIn, group, {shift: UP})`, `Wait(1)`.
  `play(..., {runTime})` stretches the whole group to that length. `runTime: 0` applies the change instantly.

Default run time is 1 s, except `Write` (1-2 s, depending on glyph count), `DrawBorderThenFill` (2 s), `Wiggle` (2 s) and `Rotating` (5 s).

Rate functions: `smooth` (default), `linear`, `rushInto`, `rushFrom`, `thereAndBack`, `thereAndBackWithPause`, `doubleSmooth`, `runningStart`, `wiggle`,
`easeIn/Out/InOut` + `Sine Quad Cubic Quart Expo Circ Back Elastic Bounce` (e.g. `easeOutBack`). Strings work too: `rateFunc: "ease_out_cubic"`.

### Updaters, trackers (dynamic scenes)

```js
const t = ValueTracker(0);
const dot = Dot().addUpdater((m) => m.moveTo(axes.i2gp(t.getValue(), graph)));
const label = DecimalNumber(0).addUpdater((m) => m.setValue(t.getValue()).nextTo(dot, UP));
const area = alwaysRedraw(() => axes.getArea(graph, { xRange: [0, t.getValue()] }));
add(area, dot, label);
play(t.animate.setValue(3), { runTime: 2 });
```

While updaters are on screen, plays are stepped frame by frame in JS (still fast, but slower than static scenes).
Remove updaters when you are done (`m.clearUpdaters()`).

## Narration (Kyutai Pocket TTS, runs locally)

- `voiceover(text, (vo) => { …animations… })`: speech starts now. Animations inside the callback run during it, and the scene waits for the speech (+0.15 s) after the block.
  - `vo.duration`, `vo.remaining` (never negative), `vo.elapsed`: use `play(X, {runTime: vo.remaining})` to fill the speech.
  - Bookmarks: put `[[name]]` (or `<bookmark mark="name"/>`) in the text, then `vo.waitUntil("name")` waits until that word, estimated from character position. `vo.waitUntil(0.5)` waits until halfway.
- `say(text)` speaks and waits until it is done. `narrate(text)` starts speech and returns `vo` without waiting (call `vo.wait()` later).
- Options: `{voice, gain, pad, caption}`. Voices (`flick voices`): `peter_yearsley` (default; warm male narrator), `eve`, `mary`, `bill_boerst`, `george`, `michael`, `caro_davy`, `alba`, `anna`, `jane`, `jean`, `stuart_bell`.
- Captions: `config({captions: true})` or `--captions` burns subtitles in. `caption(text, {duration})` shows one manually.
- `sound("click.wav", {at: 0.2, gain: 0.5})` mixes in an audio file.
- Write numbers and symbols as words ("x squared", not "x^2"). `--no-tts` renders silent with estimated timings.
- Only a full render synthesizes speech: `check`/`sheet`/`frame` use cached clips or estimated durations, so they stay instant. The first synthesis downloads the model through `uv` (one time, about 280 MB). Clips are cached, so only changed sentences are re-synthesized (about 10 s per render that has new ones).

## Colors

Manim palette: `WHITE BLACK GRAY(_A…_E) BLUE(_A…_E) TEAL GREEN YELLOW GOLD RED MAROON PURPLE` (each also has `_A`…`_E`) plus `PINK ORANGE LIGHT_PINK DARK_BROWN PURE_RED PURE_GREEN PURE_BLUE`.
Also `"#ff8800"`, `"red"` and `[r, g, b]`. Helpers: `interpolateColor(a, b, t)`, `colorGradient([a, b], n)`, `lighten(c, .3)`, `darken(c, .3)`.

## Gotchas

- `Transform(a, b)` keeps `a` on screen, not `b`. If you'll use `b` later, use `ReplacementTransform(a, b)`. flick warns if you animate `b` anyway.
- To turn one text into a *different* text, use `FadeTransform`, `TransformMatchingShapes` or (for equations) `TransformMatchingTex`. A plain Transform/ReplacementTransform morphs glyph outlines into each other and looks like scraps mid-way.
- To swap a label in place, `play(FadeOut(old), FadeIn(new))` cross-fades. Use `Succession(FadeOut(old), FadeIn(new))` to fade out first.
- Objects are created centered at the origin. Position them **before** adding (`Text("x").toEdge(UP)`) or animate the move.
- `play(m.animate.…)` must be the last call in the chain. To animate several objects together, pass several `.animate` builders to one `play`.
- Overlapping or touching text and off-screen objects are reported as warnings with line numbers. Resolve them (`nextTo`, `arrange`, `scale`, `wrap`).
- A sub-part you animate (`text.getPart("x")`, `eq[2]`, `table.getRows()[0]`) stays part of its parent. `FadeOut(part)` hides just that part, even when the parent moves later.
- Keep scenes deterministic: no `Date.now()`, and the script must not depend on wall-clock time.
- Speech timing drives pacing: let `voiceover` blocks own the timing instead of hard-coding `wait()`s.
