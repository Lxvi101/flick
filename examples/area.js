// Dynamic scene: a ValueTracker drives a dot, a live number and a growing area.
// Render: `flick examples/area.js`

const ax = Axes({ xRange: [0, 4.5, 1], yRange: [0, 5.5, 1], xLength: 7, yLength: 5, includeNumbers: true }).shift(LEFT.times(2.2).plus(DOWN.times(0.4)));
const f = (x) => 0.25 * x * x + 0.5;
const graph = ax.plot(f, { color: BLUE, name: "f" });
const fLabel = ax.getGraphLabel(graph, String.raw`f(x) = \tfrac{x^2}{4} + \tfrac12`, { xVal: 2.6, direction: UL });

const x = ValueTracker(0.0001);
const area = alwaysRedraw(() => ax.getArea(graph, { xRange: [0, x.getValue()], color: BLUE, opacity: 0.35 }));
const dot = Dot({ color: YELLOW }).addUpdater((d) => d.moveTo(ax.i2gp(x.getValue(), graph)));
const vline = alwaysRedraw(() => ax.getVerticalLine(ax.i2gp(x.getValue(), graph), { color: YELLOW }));

// Integral of f from 0 to x = x^3/12 + x/2
const readout = VGroup(MathTex(String.raw`\int_0^x f\,dx =`), DecimalNumber(0, { numDecimalPlaces: 2 })).arrange(RIGHT);
readout.toCorner(UR, 0.6);
readout[1].addUpdater((d) => d.setValue(x.getValue() ** 3 / 12 + x.getValue() / 2));

voiceover("Here is a curve.", () => {
  play(Create(ax), { runTime: 1.2 });
  play(Create(graph), Write(fLabel));
});

voiceover("As x slides to the right, the shaded area under the curve keeps growing.", (vo) => {
  add(area, vline, dot);
  play(FadeIn(readout));
  play(x.animate.setValue(4), { runTime: vo.remaining, rateFunc: linear });
});

voiceover("And it grows faster where the curve is higher.", () => {
  play(x.animate.setValue(2), { runTime: 1.5 });
  play(x.animate.setValue(4), { runTime: 1.5, rateFunc: rushInto });
});
wait(1);
