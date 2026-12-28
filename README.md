<p align="center">
  <img src="docs/media/cover.png" alt="flick: a square easing into a circle, drawn as a row of animation frames" width="100%">
</p>

# flick

Manim-style explainer videos for AI agents. You (or your agent) write a short JavaScript scene; flick renders a 1080p mp4 and a storyboard in about a second. Narration is spoken by **Kyutai Pocket TTS**, which runs locally.

<p align="center">
  <img src="docs/media/pythagoras.gif" alt="Narrated Pythagorean theorem explainer rendered by flick" width="49%">
  <img src="docs/media/area.gif" alt="Area under a curve explainer rendered by flick" width="49%">
</p>
<p align="center"><sub><a href="examples/hello.js"><code>examples/hello.js</code></a> and <a href="examples/area.js"><code>examples/area.js</code></a>, shown as GIFs. The real output is an mp4 with narration.</sub></p>

```js
const eq = MathTex("a^2", "+", "b^2", "=", "c^2");
voiceover("In a right triangle, a squared plus b squared equals c squared.", () => {
  play(Write(eq));
  play(Circumscribe(eq.getPartByTex("c^2")));
});
```

```console
$ flick scene.js
flick: scene.js — 4.39s, 2 animation step(s), 1920x1080 @ 30fps
timeline:
    0.00–4.24   🔊 "In a right triangle, a squared plus b squared equals c squa…"  [line 2]
    0.00–1.00   Write(MathTex("a^2 + b^2 = c^2"))  [line 3]
    1.00–2.00   Circumscribe(MathTex part "c^2")  [line 4]
    2.00–4.39   wait(2.39)  [line 2]
wrote scene.mp4, 1 audio clip(s)
wrote scene.sheet.png (storyboard: 2 frames, one per animation end)
132 frames (4.4s @ 1920x1080 30fps) rendered+encoded in 0.77s = 171 fps
```

## Install

**macOS / Linux**

```sh
curl -fsSL https://raw.githubusercontent.com/Lxvi101/flick/main/install.sh | sh
```

**Windows** (PowerShell)

```powershell
irm https://raw.githubusercontent.com/Lxvi101/flick/main/install.ps1 | iex
```

**From source** (any platform, Rust 1.85+)

```sh
cargo install --git https://github.com/Lxvi101/flick
```

The installer downloads a single prebuilt binary and puts it on your PATH. If Claude Code is installed, it also adds the flick skill. At the end it runs `flick doctor`, which checks the two runtime tools and tells you how to install whichever is missing:

- **[ffmpeg](https://ffmpeg.org/download.html)** encodes the video. Storyboards, still frames and `check` work without it.
- **[uv](https://docs.astral.sh/uv/)** provides narration: flick uses it to fetch `pocket-tts` on first use. If you'd rather not install uv, `pip install pocket-tts "tokenizers<1"` also works, or render silent videos with `--no-tts`.

The first narrated render downloads the Pocket TTS model (about 280 MB, one time).

### Installing for an agent

Paste this to your coding agent (Claude Code, Codex, Cursor, …):

```text
Install flick, a CLI that renders explainer videos from JS scenes: https://github.com/Lxvi101/flick
- macOS/Linux: curl -fsSL https://raw.githubusercontent.com/Lxvi101/flick/main/install.sh | sh
- Windows:     irm https://raw.githubusercontent.com/Lxvi101/flick/main/install.ps1 | iex
Then run `flick doctor` and install anything it reports missing.
Run `flick skill` and follow that workflow whenever I ask for an explainer video.
```

- **Claude Code:** `flick skill install` adds the skill to `~/.claude/skills/flick` (the installer does this for you). Use `flick skill install --project` to add it to the current repo's `.claude/skills` instead. After that, Claude uses flick whenever you ask for an explainer, an animation or a narrated diagram.
- **Other agents:** `flick skill` prints the same workflow. You can paste it into `AGENTS.md` or a system prompt. `flick docs` prints the full API reference, which the agent reads before writing its first scene.

## Quick start

```sh
flick new scene.js         # starter scene (narrated Pythagoras)
flick check scene.js       # timeline + warnings, no pixels (~0.1 s)
flick sheet scene.js       # storyboard PNG, one frame per animation (~0.2 s)
flick frame scene.js -t 3  # one exact frame (-t 3,3.5,4 for a grid)
flick scene.js --draft     # 480p15 preview
flick scene.js             # 1080p30 mp4 + storyboard
flick docs                 # API reference
flick voices               # narration voices
```

Options include `-o out.mp4|.webm|.gif|.mov`, `-r 720p|4k|square|vertical|WxH`, `--fps`, `--from/--to`, `--frames DIR`, `--voice NAME`, `--captions` and `--no-tts`. See `flick --help` for the rest.

## Why it's fast

[manim-web](https://github.com/maloyan/manim-web) brings Manim's API to TypeScript, but it renders through vite and headless Chrome. On a 10.5 s benchmark scene ([`examples/bench.js`](examples/bench.js): title, LaTeX, shapes and transforms at 1080p30), that pipeline took **137–140 s**. flick renders the same scene in **about 1.55 s**:

| bench scene, 10.5 s of 1080p30 video | manim-web | flick |
|---|---|---|
| full render | 136.6–139.5 s | **~1.55 s (≈89× faster)** |
| look at the result | (whole render) | 0.15 s storyboard · 0.23 s 480p draft |
| check for errors and layout problems | (whole render) | ~0.1 s |

<sub>Both measured on the same Windows machine, warm, over repeated runs.</sub>

How it gets there:

- **One native binary.** QuickJS is embedded, so scenes need no compile step, no Node and no browser.
- **Timeline in JS, pixels in Rust.** The script only records a compact timeline. Rust renders the frames in parallel (tiny-skia + rayon), reuses frames that don't change, converts to YUV, and pipes straight into ffmpeg (x264).
- **Caching.** MathJax is bundled and loaded only when a scene uses LaTeX; rendered glyphs and speech clips are cached between runs.

## What agents get

- **The Manim Community API in JS**, documented in [`docs/API.md`](docs/API.md) (`flick docs`): shapes, Text, MathTex/Tex, Code, Table, Matrix, Axes, graphs, NumberPlane, BarChart, ValueTracker and updaters, Create/Write/Transform/TransformMatchingTex/LaggedStart, and more.
- **A storyboard PNG** with one labelled frame per animation, so the agent can check a whole video by looking at one image.
- **Errors that say how to fix them**, with line numbers and a code frame: `circel is not defined (did you mean Circle?)`, `2*UP → write UP.times(2)`, or LaTeX errors with the offending source.
- **Layout lint:** objects off-screen (by how much, on which edge), overlapping or touching text, unknown options and colours, and Transform-target mistakes.
- **Narration that drives timing:** animations inside `voiceover(text, vo => …)` play while the sentence is spoken, and the scene waits for the speech to finish. `vo.remaining` fills the rest of a sentence, and bookmarks (`[[mark]]`) and burned-in captions are supported.

## Narration

The default voice is **`peter_yearsley`**, a warm, clearly articulated narrator. Other good choices are `eve` and `mary` (female) and `bill_boerst` (calmer). `flick voices` lists all of them. Pick one with `config({voice: "eve"})` in the scene, or `--voice eve`.

Speech comes from the official [`pocket-tts`](https://github.com/kyutai-labs/pocket-tts) package ([model card](https://huggingface.co/kyutai/pocket-tts)). It runs on the CPU. New sentences add roughly 10 s to a render (model load plus synthesis); cached sentences add nothing. `check` and `sheet` never synthesize, so the edit loop stays fast.

Environment variables: `FLICK_CACHE` (cache directory), `FLICK_TTS_CMD` (custom TTS worker command), `FLICK_TTS_WORKERS`, `FLICK_TTS_LANGUAGE`, `FLICK_SANDBOX=1` (for scenes you did not write: they can only read files next to the scene).

## Use it from ChatGPT

[`server/`](server) is a self-hosted MCP server that adds flick to ChatGPT (or Claude): it previews scenes, renders them one at a time from a queue, and plays the video in the chat. Setup is in [`server/README.md`](server/README.md).

## Repository layout

```
src/main.rs          CLI, lint, timeline summary, doctor/skill commands
src/js.rs            QuickJS runtime + host functions (text shaping, LaTeX, SVG, TTS, files)
src/prelude/*.js     the scene API (mobjects, animations, timeline recorder), embedded in the binary
src/render.rs        timeline evaluation + rasterization (tiny-skia)
src/encode.rs        parallel frames → YUV → ffmpeg; PNG stills and storyboards
src/tts.rs, audio.rs Pocket TTS workers, speech normalization + mixing
assets/              Inter + JetBrains Mono (OFL), bundled MathJax, TTS worker script
skill/SKILL.md       the agent skill (`flick skill`)
server/              MCP server for ChatGPT, with a render queue and player
docs/media/cover.js  the cover image above, made with flick
```

Releases are built by [`.github/workflows/release.yml`](.github/workflows/release.yml) when a `v*` tag is pushed.

## License

flick is licensed under the [Apache License 2.0](LICENSE) with a [NOTICE](NOTICE) file.

- You may use, modify and redistribute flick, including commercially.
- If you redistribute flick or a derivative of it (source or binary), keep `LICENSE` and `NOTICE` with it and credit the project, e.g. *"Built with flick by Levi Dan, https://github.com/Lxvi101/flick"*.
- **Videos you make with flick are yours.** No credit is required in them, though it's appreciated.

Bundled third-party components: MathJax (Apache-2.0), Inter and JetBrains Mono (SIL OFL 1.1), and QuickJS (MIT). Kyutai Pocket TTS is not bundled: it is downloaded on first use and comes with its own license and terms. Details are in [NOTICE](NOTICE).
