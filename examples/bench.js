// Benchmark scene: the same ~10.5 s scene as manim-web's flick_bench.ts.
// Time it with:  flick examples/bench.js --no-sheet

const title = Text("Pythagorean Theorem").toEdge(UP);
play(Write(title, { runTime: 1 }));

const tri = Polygon([-2, -1], [2, -1], [2, 2], { color: BLUE });
play(Create(tri));

const a = MathTex("a").nextTo([0, -1], DOWN);
const b = MathTex("b").nextTo([2, 0.5], RIGHT);
const c = MathTex("c").nextTo([0, 0.5], [-0.6, 0.8]);
play(FadeIn(a), FadeIn(b), FadeIn(c), { runTime: 0.5 });

const eq = MathTex("a^2 + b^2 = c^2").toEdge(DOWN);
play(Write(eq, { runTime: 1.5 }));
wait(0.5);

play(...scene.mobjects.map((m) => FadeOut(m)), { runTime: 0.5 });

const square = Square({ sideLength: 2 });
play(Create(square));
play(Transform(square, Circle({ radius: 1 })));
play(FadeOut(square), { runTime: 0.5 });

const axes = Axes({ xRange: [-4, 4, 1], yRange: [-1.5, 1.5, 1] });
const graph = axes.plot(Math.sin, { color: BLUE });
play(Create(axes), Create(graph), { runTime: 2 });
wait(1);
