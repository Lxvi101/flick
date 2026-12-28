//! flick — manim-style explainer videos for agents. Write a tiny JS scene,
//! get an mp4 + a storyboard PNG in about a second.

mod audio;
mod cache;
mod encode;
mod geom;
mod ir;
mod js;
mod render;
mod sandbox;
mod svgio;
mod text;
mod tts;

use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::time::Instant;

static DOCS: &str = include_str!("../docs/API.md");
static EXAMPLE: &str = include_str!("../examples/hello.js");
static SKILL: &str = include_str!("../skill/SKILL.md");

const HELP: &str = "flick — manim-style explainer videos for agents (JS scene -> mp4 + storyboard)

USAGE
  flick <scene.js> [options]            render video + storyboard (same as `flick render`)
  flick frame <scene.js> -t 2.5[,4,..]  render still frame(s) to PNG
  flick sheet <scene.js>                storyboard only (fastest visual check)
  flick check <scene.js>                run the script: timeline + warnings, no pixels
  flick docs                            print the API reference (read this first)
  flick new [file.js]                   write a starter scene
  flick voices                          list narration voices
  flick doctor                          check that ffmpeg (video) and uv (narration) are installed
  flick skill [install [--project]]     print / install the Claude Code skill for agents

OPTIONS
  -o, --out PATH        output (.mp4 .webm .gif .mov, or a .png for stills)
  -r, --res RES         480p | 720p | 1080p (default) | 1440p | 4k | square | vertical | WxH
      --fps N           frames per second (default 30)
      --draft           480p, 15 fps, fast encoder: quickest preview
      --from T --to T   render only a time window (seconds)
      --frames DIR      also/instead write PNG frames into DIR
      --no-sheet        skip the storyboard PNG
      --tiles N         max storyboard tiles (default 16)
      --voice NAME      narration voice (default peter_yearsley)
      --no-tts          don't synthesize speech (estimate durations, silent video)
      --captions        burn narration captions into the video
  -q, --quiet           less output
";

struct Opts {
    cmd: String,
    script: Option<PathBuf>,
    out: Option<PathBuf>,
    w: u32,
    h: u32,
    fps: f64,
    draft: bool,
    from: Option<f64>,
    to: Option<f64>,
    frames_dir: Option<PathBuf>,
    sheet: bool,
    tiles: usize,
    times: Vec<f64>,
    voice: Option<String>,
    tts: bool,
    captions: bool,
    quiet: bool,
    res_set: bool,
    fps_set: bool,
}

fn parse_res(s: &str) -> Result<(u32, u32), String> {
    Ok(match s.to_ascii_lowercase().as_str() {
        "480p" | "480" => (854, 480),
        "720p" | "720" => (1280, 720),
        "1080p" | "1080" => (1920, 1080),
        "1440p" | "1440" => (2560, 1440),
        "4k" | "2160p" | "2160" => (3840, 2160),
        "square" => (1080, 1080),
        "vertical" | "portrait" => (1080, 1920),
        other => {
            let (a, b) = other.split_once('x').ok_or(format!("bad --res {s} (use 720p, 1080p, 4k or WxH)"))?;
            (a.parse().map_err(|_| format!("bad --res {s}"))?, b.parse().map_err(|_| format!("bad --res {s}"))?)
        }
    })
}

fn parse_args() -> Result<Opts, String> {
    let mut a: Vec<String> = std::env::args().skip(1).collect();
    let mut o = Opts {
        cmd: "render".into(),
        script: None,
        out: None,
        w: 1920,
        h: 1080,
        fps: 30.0,
        draft: false,
        from: None,
        to: None,
        frames_dir: None,
        sheet: true,
        tiles: 16,
        times: vec![],
        voice: None,
        tts: true,
        captions: false,
        quiet: false,
        res_set: false,
        fps_set: false,
    };
    if let Some(first) = a.first() {
        if matches!(first.as_str(), "render" | "frame" | "sheet" | "check" | "docs" | "new" | "voices" | "help") {
            o.cmd = a.remove(0);
        }
    }
    let mut res_set = false;
    let mut fps_set = false;
    let mut i = 0;
    while i < a.len() {
        let arg = a[i].clone();
        let mut val = || -> Result<String, String> {
            i += 1;
            a.get(i).cloned().ok_or(format!("{arg} needs a value"))
        };
        match arg.as_str() {
            "-o" | "--out" => o.out = Some(PathBuf::from(val()?)),
            "-r" | "--res" | "--resolution" => {
                (o.w, o.h) = parse_res(&val()?)?;
                res_set = true;
            }
            "--fps" => {
                o.fps = val()?.parse().map_err(|_| "bad --fps")?;
                fps_set = true;
            }
            "--draft" | "--fast" => o.draft = true,
            "--from" => o.from = Some(val()?.parse().map_err(|_| "bad --from")?),
            "--to" => o.to = Some(val()?.parse().map_err(|_| "bad --to")?),
            "--frames" => o.frames_dir = Some(PathBuf::from(val()?)),
            "--no-sheet" => o.sheet = false,
            "--tiles" => o.tiles = val()?.parse().map_err(|_| "bad --tiles")?,
            "-t" | "--at" | "--time" => {
                for p in val()?.split(',') {
                    o.times.push(p.trim().trim_end_matches('s').parse().map_err(|_| format!("bad time {p}"))?);
                }
            }
            "--voice" => o.voice = Some(val()?),
            "--no-tts" | "--no-audio" => o.tts = false,
            "--captions" => o.captions = true,
            "-q" | "--quiet" => o.quiet = true,
            "-h" | "--help" => o.cmd = "help".into(),
            "-V" | "--version" => o.cmd = "version".into(),
            s if s.starts_with('-') => return Err(format!("unknown option {s}\n\n{HELP}")),
            s => {
                if o.script.is_none() {
                    o.script = Some(PathBuf::from(s));
                } else {
                    return Err(format!("unexpected argument {s}"));
                }
            }
        }
        i += 1;
    }
    if o.draft {
        if !res_set {
            (o.w, o.h) = (854, 480);
        }
        if !fps_set {
            o.fps = 15.0;
        }
    }
    o.res_set = res_set || o.draft;
    o.fps_set = fps_set || o.draft;
    o.w += o.w % 2;
    o.h += o.h % 2;
    Ok(o)
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from)
}

/// `flick skill` prints the agent skill; `flick skill install [--project]`
/// writes it where Claude Code looks for skills.
fn skill_cmd(args: &[String]) -> i32 {
    match args.first().map(String::as_str) {
        None => {
            print!("{SKILL}");
            0
        }
        Some("install") => {
            let project = args.iter().any(|a| a == "--project");
            let base = if project { Some(PathBuf::from(".")) } else { home_dir() };
            let Some(base) = base else {
                eprintln!("error: cannot find your home directory (set HOME)");
                return 1;
            };
            let dir = base.join(".claude").join("skills").join("flick");
            let file = dir.join("SKILL.md");
            match std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(&file, SKILL)) {
                Ok(()) => {
                    println!("installed the flick skill: {}", file.display());
                    println!("Claude Code picks it up in new sessions. Other agents: point them at `flick docs`.");
                    0
                }
                Err(e) => {
                    eprintln!("error: cannot write {}: {e}", file.display());
                    1
                }
            }
        }
        Some(other) => {
            eprintln!("error: unknown `flick skill {other}` (use `flick skill` or `flick skill install [--project]`)");
            2
        }
    }
}

fn first_line(cmd: &str, args: &[&str]) -> Option<String> {
    let out = std::process::Command::new(cmd).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).into_owned() + &String::from_utf8_lossy(&out.stderr);
    text.lines().find(|l| !l.trim().is_empty()).map(|l| l.trim().to_string())
}

/// `flick doctor`: what works on this machine, and how to fix what doesn't.
fn doctor() -> i32 {
    let (ffmpeg_hint, uv_hint) = if cfg!(windows) {
        ("winget install Gyan.FFmpeg", "powershell -c \"irm https://astral.sh/uv/install.ps1 | iex\"")
    } else if cfg!(target_os = "macos") {
        ("brew install ffmpeg", "curl -LsSf https://astral.sh/uv/install.sh | sh")
    } else {
        ("sudo apt install ffmpeg   (or your distro's package)", "curl -LsSf https://astral.sh/uv/install.sh | sh")
    };
    println!("flick {}", env!("CARGO_PKG_VERSION"));
    let mut ok = true;
    match first_line("ffmpeg", &["-hide_banner", "-version"]) {
        Some(v) => println!("  ✓ ffmpeg      {v}"),
        None => {
            ok = false;
            println!("  ✗ ffmpeg      not found: needed for video output (check/sheet/frame work without it)\n                install: {ffmpeg_hint}");
        }
    }
    if let Ok(cmd) = std::env::var("FLICK_TTS_CMD") {
        println!("  ✓ narration   custom FLICK_TTS_CMD: {cmd}");
    } else {
        match first_line("uv", &["--version"]) {
            Some(v) => println!("  ✓ uv          {v} (narration: Kyutai Pocket TTS is set up automatically on first use)"),
            None => println!("  ✗ uv          not found: needed only for narration (voiceover/say); use --no-tts without it\n                install: {uv_hint}"),
        }
    }
    println!("  ✓ cache       {}", cache::dir().display());
    match home_dir().map(|h| h.join(".claude/skills/flick/SKILL.md")) {
        Some(p) if p.exists() => println!("  ✓ agent skill {}", p.display()),
        _ => println!("  · agent skill not installed (optional): flick skill install"),
    }
    if ok { 0 } else { 1 }
}

fn main() {
    // subcommands with their own arguments
    let raw: Vec<String> = std::env::args().skip(1).collect();
    match raw.first().map(String::as_str) {
        Some("skill") => std::process::exit(skill_cmd(&raw[1..])),
        Some("doctor") => std::process::exit(doctor()),
        _ => {}
    }
    let o = match parse_args() {
        Ok(o) => o,
        Err(e) => {
            eprintln!("error: {e}");
            std::process::exit(2);
        }
    };
    let code = match o.cmd.as_str() {
        "help" => {
            print!("{HELP}");
            0
        }
        "version" => {
            println!("flick {}", env!("CARGO_PKG_VERSION"));
            0
        }
        "docs" => {
            print!("{DOCS}");
            0
        }
        "voices" => {
            println!("Narration voices (Kyutai Pocket TTS). Use config({{voice: \"name\"}}) or --voice name.");
            for (v, d) in tts::VOICES {
                println!("  {v:<16} {d}");
            }
            0
        }
        "new" => {
            let p = o.script.clone().unwrap_or_else(|| PathBuf::from("scene.js"));
            if p.exists() {
                eprintln!("error: {} already exists", p.display());
                1
            } else {
                std::fs::write(&p, EXAMPLE).map(|_| {
                    println!("wrote {} — render it with: flick {}", p.display(), p.display());
                    0
                })
                .unwrap_or_else(|e| {
                    eprintln!("error: {e}");
                    1
                })
            }
        }
        _ => match run(&o) {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("{e}");
                1
            }
        },
    };
    std::process::exit(code);
}

fn fmt_script_error(e: &js::ScriptError, script: &str, name: &str) -> String {
    let mut out = format!("error: {}\n", e.message.trim());
    // find first stack frame in the user's file
    let mut loc: Option<(usize, usize)> = None;
    for l in e.stack.lines() {
        if let Some(idx) = l.find(&format!("{name}:")) {
            let rest = &l[idx + name.len() + 1..];
            let nums: Vec<usize> = rest
                .split(|c: char| !c.is_ascii_digit())
                .filter(|s| !s.is_empty())
                .take(2)
                .filter_map(|s| s.parse().ok())
                .collect();
            if let Some(&ln) = nums.first() {
                loc = Some((ln, nums.get(1).copied().unwrap_or(0)));
                break;
            }
        }
    }
    if let Some((ln, col)) = loc {
        out.push_str(&format!("  --> {name}:{ln}{}\n", if col > 0 { format!(":{col}") } else { String::new() }));
        let lines: Vec<&str> = script.lines().collect();
        for k in ln.saturating_sub(2).max(1)..=(ln + 1).min(lines.len()) {
            let mark = if k == ln { ">" } else { " " };
            out.push_str(&format!("{mark}{k:>4} | {}\n", lines[k - 1]));
        }
    } else if !e.stack.trim().is_empty() {
        out.push_str(&format!("  stack:\n{}\n", e.stack.trim_end()));
    }
    out
}

struct ScriptRun {
    ir_json: String,
    paths: Vec<f32>,
    tts_estimated: bool,
    mathjax_ms: f64,
    tex: (usize, usize),
    /// (is a problem → warning, message); otherwise printed as a note
    tts_note: Option<(bool, String)>,
}

fn run_script(o: &Opts, script: &str, path: &Path) -> Result<ScriptRun, String> {
    let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("scene.js").to_string();
    let base = path.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| PathBuf::from("."));
    let base = if base.as_os_str().is_empty() { PathBuf::from(".") } else { base };
    let cfg = serde_json::json!({
        "w": o.w, "h": o.h, "fps": o.fps, "fh": 8.0, "file": name,
        "voice": o.voice.clone().unwrap_or_default(),
        "captions": o.captions, "tts": o.tts,
        "debug": std::env::var("FLICK_DEBUG").is_ok(),
        "fixed": {"res": o.res_set, "fps": o.fps_set, "voice": o.voice.is_some(), "captions": o.captions},
    })
    .to_string();
    let mk_state = |final_pass: bool| {
        Rc::new(RefCell::new(js::HostState {
            base_dir: base.clone(),
            script_name: name.clone(),
            tts_final: final_pass,
            tts_missing: vec![],
            tts_estimated: false,
            mathjax_ms: 0.0,
            tex_count: 0,
            tex_cached: 0,
        }))
    };
    let st = mk_state(!o.tts);
    let (ir, paths) = js::run_scene(script, &cfg, st.clone()).map_err(|e| fmt_script_error(&e, script, &name))?;
    let missing = std::mem::take(&mut st.borrow_mut().tts_missing);
    let mut tts_note = None;
    // only a real render synthesizes speech; check/sheet/frame stay instant
    // and use cached clips or estimated durations
    if o.tts && !missing.is_empty() && o.cmd == "render" {
        match tts::synthesize(&missing, o.quiet) {
            Ok(()) => {
                let st2 = mk_state(true);
                let (ir2, paths2) = js::run_scene(script, &cfg, st2.clone()).map_err(|e| fmt_script_error(&e, script, &name))?;
                let s = st2.borrow();
                return Ok(ScriptRun {
                    ir_json: ir2,
                    paths: paths2,
                    tts_estimated: s.tts_estimated,
                    mathjax_ms: st.borrow().mathjax_ms.max(s.mathjax_ms),
                    tex: (s.tex_count, s.tex_cached),
                    tts_note,
                });
            }
            Err(e) => tts_note = Some((true, format!("speech synthesis failed, using estimated timings and no audio:\n    {}", e.replace('\n', "\n    ")))),
        }
    } else if o.tts && !missing.is_empty() {
        tts_note = Some((false, format!("{} narration clip(s) not synthesized yet: speech timings are estimates (±0.3 s each) until `flick {}` renders the video", missing.len(), name)));
    }
    let s = st.borrow();
    Ok(ScriptRun { ir_json: ir, paths, tts_estimated: s.tts_estimated, mathjax_ms: s.mathjax_ms, tex: (s.tex_count, s.tex_cached), tts_note })
}

fn lint(prep: &render::Prepared, ir: &ir::Ir, times: &[f64], rest: &[f64]) -> Vec<String> {
    let mut out = Vec::new();
    let (hw, hh) = (prep.fw / 2.0, prep.fh / 2.0);
    let owners: std::collections::HashMap<u32, &ir::Owner> = ir.owners.iter().map(|o| (o.id, o)).collect();
    let desc = |id: u32| -> String {
        owners
            .get(&id)
            .map(|o| match (o.line, o.via) {
                (0, _) => o.label.clone(),
                (l, 0) => format!("{} (line {l})", o.label),
                (l, v) => format!("{} (line {l}, called from line {v})", o.label),
            })
            .unwrap_or_else(|| format!("object #{id}"))
    };
    // per owner: first time off-screen, and the worst overflow per edge
    let mut off: std::collections::BTreeMap<u32, (f64, [f64; 4], f64)> = Default::default();
    let mut ov_seen = std::collections::HashSet::new();
    for &t in times {
        let boxes = prep.owner_boxes(t, false);
        for (id, b) in &boxes {
            let tol = 0.02;
            if owners.get(id).map(|o| o.nolint).unwrap_or(false) {
                continue;
            }
            let o = [-hw - b[0], b[2] - hw, -hh - b[1], b[3] - hh];
            if o.iter().any(|&v| v > tol) {
                let e = off.entry(*id).or_insert((t, [0.0; 4], 0.0));
                for k in 0..4 {
                    e.1[k] = e.1[k].max(o[k]);
                }
                e.2 = e.2.max(b[2] - b[0]);
            }
        }
        if !rest.iter().any(|r| (r - t).abs() < 1e-6) {
            continue;
        }
        let tboxes = prep.owner_boxes(t, true);
        let texts: Vec<&(u32, [f64; 4])> = tboxes.iter().filter(|(id, _)| !owners.get(id).map(|o| o.nolint).unwrap_or(false)).collect();
        for i in 0..texts.len() {
            for j in i + 1..texts.len() {
                let (ia, a) = texts[i];
                let (ib, b) = texts[j];
                let ix = (a[2].min(b[2]) - a[0].max(b[0])).max(0.0);
                let iy = (a[3].min(b[3]) - a[1].max(b[1])).max(0.0);
                let inter = ix * iy;
                let area = |r: &[f64; 4]| ((r[2] - r[0]) * (r[3] - r[1])).max(1e-9);
                let overlap = ix > 0.03 && iy > 0.03 && inter > 0.08 * area(a).min(area(b));
                // side by side (or stacked) with a gap under ~4 px @1080p: reads as one word
                let gap_x = a[0].max(b[0]) - a[2].min(b[2]);
                let gap_y = a[1].max(b[1]) - a[3].min(b[3]);
                let (ha, hb) = (a[3] - a[1], b[3] - b[1]);
                let (wa, wb) = (a[2] - a[0], b[2] - b[0]);
                let touch = !overlap
                    && ((gap_x < 0.03 && iy > 0.5 * ha.min(hb) && gap_x > -0.5 * wa.min(wb))
                        || (gap_y < 0.03 && ix > 0.5 * wa.min(wb) && gap_y > -0.5 * ha.min(hb)));
                if (overlap || touch) && ov_seen.insert((*ia, *ib)) {
                    let what = if overlap { "overlaps" } else { "touches" };
                    out.push(format!("{} {what} {} at {t:.2}s (move one: nextTo/arrange/shift, or scale down)", desc(*ia), desc(*ib)));
                }
            }
        }
    }
    for (id, (t, o, w)) in off {
        let is_text = owners.get(&id).map(|o| o.text).unwrap_or(false);
        let names = ["left", "right", "bottom", "top"];
        let edges: Vec<String> = (0..4).filter(|&k| o[k] > 0.02).map(|k| format!("{} by {:.2}", names[k], o[k])).collect();
        let hint = if w > 2.0 * hw && is_text {
            format!("; it is {w:.1} wide but the frame is {:.1}: use a smaller fontSize, .scale(), or wrap with {{wrap: {:.0}}}", 2.0 * hw, 2.0 * hw - 2.0)
        } else if w > 2.0 * hw {
            format!("; it is {w:.1} wide but the frame is {:.1}: scale it down", 2.0 * hw)
        } else {
            String::new()
        };
        out.push(format!("{} goes off-screen at {t:.2}s ({}){hint}", desc(id), edges.join(", ")));
    }
    out
}

fn run(o: &Opts) -> Result<(), String> {
    let t_all = Instant::now();
    let path = o.script.clone().ok_or_else(|| format!("missing scene file\n\n{HELP}"))?;
    let script = std::fs::read_to_string(&path).map_err(|e| format!("error: cannot read {}: {e}", path.display()))?;
    let t_js = Instant::now();
    let sr = run_script(o, &script, &path)?;
    let js_ms = t_js.elapsed().as_secs_f64() * 1000.0;
    let mut ir: ir::Ir = serde_json::from_str(&sr.ir_json).map_err(|e| format!("internal error: bad IR: {e}"))?;
    ir.fill_paths(&sr.paths);
    let prep = render::prepare(&ir);
    let stem = path.with_extension("");
    let scene_dir = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new(".")).to_path_buf();
    let aspect = ir.w as f64 / ir.h as f64;

    // keyframes = end of every play: (time to render, time to show, label).
    // Render the animation's end state (alpha = 1) just before t1: the frame
    // at exactly t1 already belongs to the next animation (e.g.
    // TransformFromCopy's overlapping copies).
    let mut keys: Vec<(f64, f64, String)> = ir
        .marks
        .iter()
        .filter(|m| m.kind == "play" || m.kind.is_empty())
        .map(|m| {
            let t1 = m.t1.min(ir.duration);
            let end = if t1 > m.t0 + 1e-5 { t1 - 1e-6 } else { t1 };
            (end, t1, m.label.clone())
        })
        .collect();
    if keys.is_empty() {
        keys.push((0.0, 0.0, "still".into()));
    }
    let lint_times: Vec<f64> = {
        let mut v: Vec<f64> = keys.iter().map(|k| k.0).collect();
        v.push((ir.duration - 1e-6).max(0.0));
        for m in &ir.marks {
            v.push((m.t0 + m.t1) / 2.0);
        }
        v.sort_by(|a, b| a.partial_cmp(b).unwrap());
        v.dedup_by(|a, b| (*a - *b).abs() < 1e-6);
        v
    };
    let mut warnings: Vec<String> = ir.warnings.clone();
    // text overlap only where the scene rests (end of each step + the end):
    // mid-animation overlaps (cross-fades, things sliding past) are normal
    let mut rest_times: Vec<f64> = keys.iter().map(|k| k.0).collect();
    rest_times.push((ir.duration - 1e-6).max(0.0));
    warnings.extend(lint(&prep, &ir, &lint_times, &rest_times));
    if let Some((true, n)) = &sr.tts_note {
        warnings.push(n.clone());
    }

    let mut outputs: Vec<String> = vec![];
    let mut stats_line = String::new();
    let still = ir.duration <= 1e-9;

    match o.cmd.as_str() {
        "check" => {}
        "frame" => {
            let times = if o.times.is_empty() { vec![if still { 0.0 } else { ir.duration }] } else { o.times.clone() };
            if times.len() == 1 {
                let out = o.out.clone().unwrap_or_else(|| PathBuf::from(format!("{}_{:.2}s.png", stem.display(), times[0])));
                encode::render_png(&prep, times[0].min(ir.duration), ir.w, ir.h, &out)?;
                outputs.push(out.display().to_string());
            } else {
                let out = o.out.clone().unwrap_or_else(|| PathBuf::from(format!("{}.frames.png", stem.display())));
                let tiles: Vec<(f64, f64, String)> = times.iter().map(|t| (t.min(ir.duration), *t, String::new())).collect();
                encode::contact_sheet(&prep, &tiles, aspect, 640, 2.min(tiles.len()).max(if tiles.len() > 4 { 3 } else { 2 }), &out)?;
                outputs.push(out.display().to_string());
            }
        }
        "sheet" | "render" => {
            let t_r = Instant::now();
            if o.cmd == "render" {
                if still {
                    let out = match &o.out {
                        Some(p) if p.extension().and_then(|e| e.to_str()) == Some("png") => p.clone(),
                        _ => PathBuf::from(format!("{}.png", stem.display())),
                    };
                    encode::render_png(&prep, 0.0, ir.w, ir.h, &out)?;
                    outputs.push(format!("{} (still: the scene has no play()/wait())", out.display()));
                } else {
                    let f0 = (o.from.unwrap_or(0.0) * ir.fps).round() as i64;
                    let f1 = ((o.to.unwrap_or(ir.duration).min(ir.duration)) * ir.fps).ceil() as i64;
                    if let Some(dir) = &o.frames_dir {
                        let n = encode::render_frames_dir(&prep, dir, ir.w, ir.h, f0..f1)?;
                        outputs.push(format!("{} ({n} PNG frames)", dir.display()));
                    }
                    let want_video = o.frames_dir.is_none() || o.out.is_some();
                    if want_video {
                        let out = o.out.clone().unwrap_or_else(|| PathBuf::from(format!("{}.mp4", stem.display())));
                        if out.extension().and_then(|e| e.to_str()) == Some("png") {
                            encode::render_png(&prep, o.from.unwrap_or(ir.duration), ir.w, ir.h, &out)?;
                            outputs.push(out.display().to_string());
                        } else {
                            let mut audio_path = None;
                            let clips: Vec<(String, f64, f64, bool)> = ir
                                .audio
                                .iter()
                                .filter(|c| {
                                    let p = Path::new(&c.path);
                                    p.exists() && (!sandbox::on() || sandbox::inside(&scene_dir, p) || sandbox::inside(&cache::dir().join("tts"), p))
                                })
                                .map(|c| (c.path.clone(), c.t - f0 as f64 / ir.fps, c.gain, c.kind == "voice"))
                                .collect();
                            if !clips.is_empty() {
                                let ap = std::env::temp_dir().join(format!("flick-mix-{}.wav", std::process::id()));
                                audio::mix_to_wav(&clips, (f1 - f0) as f64 / ir.fps, &ap)?;
                                audio_path = Some(ap);
                            }
                            if std::env::var("FLICK_PROFILE").is_ok() {
                                encode::profile(&prep, ir.w, ir.h, f0..f1);
                            }
                            let st = encode::render_video(&prep, &out, ir.w, ir.h, f0..f1, audio_path.as_deref(), o.draft)?;
                            if let Some(ap) = audio_path {
                                let _ = std::fs::remove_file(ap);
                            }
                            let secs = st.frames as f64 / ir.fps;
                            stats_line = format!(
                                "{} frames ({:.1}s @ {}x{} {}fps) rendered+encoded in {:.2}s = {:.0} fps",
                                st.frames,
                                secs,
                                ir.w,
                                ir.h,
                                ir.fps,
                                st.render_s,
                                st.frames as f64 / st.render_s.max(1e-6)
                            );
                            let audio_note = if clips.is_empty() { String::new() } else { format!(", {} audio clip(s)", clips.len()) };
                            outputs.push(format!("{}{}", out.display(), audio_note));
                        }
                    }
                }
            }
            if o.sheet || o.cmd == "sheet" {
                let mut tiles = keys.clone();
                if tiles.len() > o.tiles.max(1) {
                    let n = o.tiles.max(1);
                    let m = tiles.len();
                    tiles = (0..n).map(|i| tiles[(i * (m - 1)) / (n - 1).max(1)].clone()).collect();
                }
                let out = if o.cmd == "sheet" {
                    o.out.clone().unwrap_or_else(|| PathBuf::from(format!("{}.sheet.png", stem.display())))
                } else {
                    PathBuf::from(format!("{}.sheet.png", stem.display()))
                };
                let cols = if tiles.len() <= 4 { tiles.len().min(2).max(1) } else if tiles.len() <= 9 { 3 } else { 4 };
                encode::contact_sheet(&prep, &tiles, aspect, if cols <= 2 { 560 } else { 440 }, cols, &out)?;
                if tiles.len() < keys.len() {
                    outputs.push(format!(
                        "{} (storyboard: {} of {} steps, evenly spaced; --tiles {} shows all, or `flick frame -t` a moment)",
                        out.display(),
                        tiles.len(),
                        keys.len(),
                        keys.len()
                    ));
                } else {
                    outputs.push(format!("{} (storyboard: {} frames, one per animation end)", out.display(), tiles.len()));
                }
            }
            let _ = t_r;
        }
        _ => {}
    }

    // ---- summary (this is what the agent reads) ----
    if !o.quiet {
        println!(
            "flick: {} — {:.2}s, {} animation step(s), {}x{} @ {}fps",
            path.display(),
            ir.duration,
            ir.marks.iter().filter(|m| m.kind == "play").count(),
            ir.w,
            ir.h,
            ir.fps
        );
        // full timeline for check (and short renders); sheet/frame just point at it
        if !ir.marks.is_empty() && (o.cmd == "check" || (o.cmd == "render" && ir.marks.len() <= 60)) {
            println!("timeline:");
            for m in &ir.marks {
                let line = match (m.line, m.via) {
                    (0, _) => String::new(),
                    (l, 0) => format!("  [line {l}]"),
                    (l, v) => format!("  [line {l} via {v}]"),
                };
                let mut label = m.label.clone();
                if label.chars().count() > 110 {
                    label = format!("{}…", label.chars().take(109).collect::<String>());
                }
                println!("  {:>6.2}–{:<6.2} {}{}", m.t0, m.t1, label, line);
            }
        }
        for out in &outputs {
            println!("wrote {out}");
        }
        if !stats_line.is_empty() {
            println!("{stats_line}");
        }
        let tex = if sr.tex.0 > 0 {
            format!(", {} LaTeX ({} cached{})", sr.tex.0, sr.tex.1, if sr.mathjax_ms > 0.0 { format!(", MathJax load {:.0}ms", sr.mathjax_ms) } else { String::new() })
        } else {
            String::new()
        };
        println!("time: script {:.0}ms{tex}, total {:.2}s", js_ms, t_all.elapsed().as_secs_f64());
        match &sr.tts_note {
            Some((false, n)) => println!("note: {n}"),
            None if sr.tts_estimated && o.tts => println!("note: some narration timings are estimates"),
            _ => {}
        }
    }
    if !warnings.is_empty() {
        println!("warnings ({}):", warnings.len());
        for w in warnings.iter().take(40) {
            println!("  - {w}");
        }
        if warnings.len() > 40 {
            println!("  … {} more", warnings.len() - 40);
        }
    }
    Ok(())
}
