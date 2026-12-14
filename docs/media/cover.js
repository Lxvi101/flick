// flick README cover (2:1), made with flick. Render:
//   flick docs/media/cover.js -r 2560x1280 -o docs/media/cover.png
setBackground("#000000");

// A flip-book motion study: a square easing into a circle while it turns.
// Superellipse |x|^n + |y|^n = 1 goes from a square (large n) to a circle (n = 2).
function shape(n, r) {
  const pts = [];
  for (let i = 0; i < 160; i++) {
    const t = (i / 160) * TAU, c = Math.cos(t), s = Math.sin(t);
    pts.push([Math.sign(c) * Math.abs(c) ** (2 / n) * r, Math.sign(s) * Math.abs(s) ** (2 / n) * r]);
  }
  return Polygon(...pts);
}
const pathX = (e) => -5.3 + 10.7 * e, pathY = (e) => -2.45 + 1.55 * Math.sin(e * PI) - 0.1 * e;
const path = ParametricFunction((e) => [pathX(e), pathY(e)], { tRange: [0, 1], color: "#FFFFFF", strokeWidth: 1.5, strokeOpacity: 0.22, dash: [0.04, 0.1] });
const N = 9;
const frames = [];
for (let k = 0; k < N; k++) {
  const a = k / (N - 1);                        // time, 0 → 1
  const e = 0.55 * a + 0.45 * smooth(a);       // eased spacing: tighter at both ends
  const n = 2 + 40 * (1 - a) ** 3;             // square → circle
  const m = shape(n, 0.72).rotate(a * PI / 2);
  const x = pathX(e), y = pathY(e);
  m.moveTo([x, y]);
  const last = k === N - 1;
  m.setStroke(last ? "#58C4DD" : "#FFFFFF", last ? 6 : 2, last ? 1 : 0.12 + 0.45 * a);
  m.setFill("#58C4DD", last ? 0.3 : 0);
  frames.push(m);
}
const word = Text("flick", { fontSize: 132, weight: 600, color: "#FFFFFF" });
const line = Text("Manim-style explainer videos for AI agents, rendered in about a second.", { fontSize: 30, color: "#9AA0A6" });
const cmd = Text("$ flick scene.js", { font: "mono", fontSize: 24, color: "#5F6672" });
const head = VGroup(word, line, cmd).arrange(DOWN, { buff: 0.3, alignedEdge: LEFT }).toCorner(UL, 0.85);
cmd.shift(DOWN.times(0.15));
add(path, ...frames, head);
