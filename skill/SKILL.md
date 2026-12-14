---
name: flick
description: Make animated explainer videos (math, algorithms, concepts, product walkthroughs) with optional narration. Write a manim-style JS scene and render it to mp4 in seconds with the `flick` CLI. Use when the user asks for an explainer, an animation, a manim-style video, or a narrated diagram.
---

# flick: explainer videos from a JS scene

`flick` renders a small synchronous JavaScript scene (the Manim Community API in JS) to an mp4 plus a storyboard PNG in seconds (about 1 s per 6 s of 1080p video; checks and storyboards ~0.1–0.3 s). Narration comes from local Kyutai Pocket TTS.

## Setup (once)

If `flick --version` fails, install it:

- macOS/Linux: `curl -fsSL https://raw.githubusercontent.com/Lxvi101/flick/main/install.sh | sh`
- Windows (PowerShell): `irm https://raw.githubusercontent.com/Lxvi101/flick/main/install.ps1 | iex`

Then run `flick doctor`. Videos need ffmpeg and narration needs uv; doctor prints the install command for whichever is missing. Without them you can still use `check`, `sheet` and `frame`.

## Workflow

1. Run `flick docs` once to read the full API reference. It is short; read all of it before writing the first scene.
2. Write `scene.js`. Plan the beats first: one idea per `voiceover(...)` block, and animations timed inside it.
3. Run `flick check scene.js` (~0.1 s) and fix every error and warning. Each one has a line number (plus the call site, when it happened inside a helper function) and usually a suggested fix. `note:` lines are informational.
4. Run `flick sheet scene.js` (~0.2 s), then **open `scene.sheet.png` and look at it**. Check layout, overlaps, things off-screen, and anything left on screen that should be gone.
   The storyboard shows each step's end state. Use `flick frame scene.js -t 3.2` (or `-t 3,3.5,4` for a grid) to inspect a moment, especially the middle of transforms between different shapes or texts.
5. Repeat steps 3–4 until the storyboard looks right, then run `flick scene.js` for the final mp4. This synthesizes narration, which takes about 10 s extra the first time each sentence is used.
6. Report the mp4 path to the user (and the storyboard if useful).

## Rules of thumb

- The frame is 8 units tall and ~14.2 wide, with the origin at the center. Keep content within x ∈ [-6.5, 6.5] and y ∈ [-3.5, 3.5].
- JS has no vector math: write `UP.times(2)`, not `2*UP`, and `p.plus(q)`, not `p+q`.
- Escape LaTeX backslashes in JS strings (`"\\frac{1}{2}"`), or use ``String.raw`\frac{1}{2}` ``.
- Lay things out relative to each other (`nextTo`, `arrange`, `toEdge`, `alignTo`) rather than by guessing coordinates.
- `Transform(a, b)` leaves `a` on screen (looking like `b`). Use `ReplacementTransform` if you'll use `b` afterwards.
- Pass `name: "..."` to important objects so the timeline and warnings are readable.
- Let narration drive pacing: put animations inside `voiceover(text, (vo) => {...})` and use `{runTime: vo.remaining}` to fill the speech. Write numbers and symbols as words in the narration text.
- Remove or fade out what you're done with, so frames don't get cluttered.
- If narration isn't wanted (or TTS isn't installed), use `--no-tts`, or write the scene without `voiceover`.

Start from the template: `flick new scene.js` writes a narrated example.
