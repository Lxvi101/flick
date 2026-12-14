// flick starter scene. Render: `flick scene.js`  (storyboard only: `flick sheet scene.js`)
// API reference: `flick docs`. Frame is 8 units tall, origin at the center, y up.

const title = Title("The Pythagorean theorem");

// A right triangle with a square on each side (name: labels it in the timeline/warnings).
const A = [-1.5, -1.5], B = [1.5, -1.5], C = [1.5, 0.75];
const tri = Polygon(A, B, C, { color: WHITE, fillColor: BLUE_E, fillOpacity: 0.6, name: "triangle" });
const sqA = Polygon(B, C, [3.75, 0.75], [3.75, -1.5], { color: GREEN, fillOpacity: 0.35, name: "square a" });
const sqB = Polygon(A, B, [1.5, -4.5], [-1.5, -4.5], { color: YELLOW, fillOpacity: 0.35, name: "square b" });
const sqC = Polygon(C, A, [-3.75, 1.5], [-0.75, 3.75], { color: RED, fillOpacity: 0.35, name: "square c" });
const fig = VGroup(tri, sqA, sqB, sqC).scale(0.62).shift(LEFT.times(3.2).plus(DOWN.times(0.35)));

const labels = VGroup(
  MathTex("a").moveTo(sqA.getCenter()),
  MathTex("b").moveTo(sqB.getCenter()),
  MathTex("c").moveTo(sqC.getCenter()),
);

const eq = MathTex("a^2", "+", "b^2", "=", "c^2", { fontSize: 72 }).shift(RIGHT.times(3.2));
eq.setColorByTex("a^2", GREEN).setColorByTex("b^2", YELLOW).setColorByTex("c^2", RED);

voiceover("Take any right triangle.", () => {
  play(Write(title));
  play(DrawBorderThenFill(tri), { runTime: 1 });
});

voiceover("Build a square on each of its three sides.", (vo) => {
  play(LaggedStart(GrowFromCenter(sqA), GrowFromCenter(sqB), GrowFromCenter(sqC), { lagRatio: 0.3 }), { runTime: vo.remaining * 0.7 });
  play(FadeIn(labels));
});

voiceover("The two smaller squares [[sum]] always add up to the [[big]] biggest one.", (vo) => {
  vo.waitUntil("sum");
  play(Indicate(sqA, { color: GREEN }), Indicate(sqB, { color: YELLOW }));
  vo.waitUntil("big");
  play(Indicate(sqC, { color: RED }));
});

voiceover("In symbols: a squared plus b squared equals c squared.", () => {
  play(TransformFromCopy(VGroup(sqA, sqB, sqC), eq), { runTime: 1.5 });
  play(Circumscribe(eq));
});
wait(1);
