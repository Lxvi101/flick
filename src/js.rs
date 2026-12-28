//! Runs a scene script inside an embedded QuickJS engine and returns the IR
//! JSON. Host functions give the script fonts, MathJax, SVG import, files and
//! speech.

use crate::{cache, sandbox, svgio, text, tts};
use rquickjs::{CatchResultExt, CaughtError, Context, Ctx, Exception, Function, Runtime, context::EvalOptions};
use std::cell::RefCell;
use std::path::PathBuf;
use std::rc::Rc;
use std::time::Instant;

static PRELUDE: &str = concat!(
    include_str!("prelude/00_core.js"),
    include_str!("prelude/10_mobject.js"),
    include_str!("prelude/20_shapes.js"),
    include_str!("prelude/30_text.js"),
    include_str!("prelude/40_graph.js"),
    include_str!("prelude/50_anim.js"),
    include_str!("prelude/60_scene.js"),
);
static MATHJAX: &str = include_str!("../assets/mathjax-flick.js");
const MATHJAX_VERSION: &str = "mathjax-3.2.2-flick1";

pub struct ScriptError {
    pub message: String,
    pub stack: String,
}

pub struct HostState {
    pub base_dir: PathBuf,
    pub script_name: String,
    /// None = TTS unavailable / estimate only; Some(false) = collect pass; Some(true) = final pass
    pub tts_final: bool,
    pub tts_missing: Vec<tts::Request>,
    pub tts_estimated: bool,
    pub mathjax_ms: f64,
    pub tex_count: usize,
    pub tex_cached: usize,
}

fn throw(ctx: &Ctx<'_>, msg: impl AsRef<str>) -> rquickjs::Error {
    Exception::throw_message(ctx, msg.as_ref())
}

pub fn run_scene(script: &str, cfg_json: &str, state: Rc<RefCell<HostState>>) -> Result<(String, Vec<f32>), ScriptError> {
    let rt = Runtime::new().map_err(|e| ScriptError { message: e.to_string(), stack: String::new() })?;
    rt.set_max_stack_size(64 * 1024 * 1024);
    if let Some(mb) = std::env::var("FLICK_SCRIPT_MEMORY_MB").ok().and_then(|s| s.parse::<usize>().ok()) {
        rt.set_memory_limit(mb * 1024 * 1024);
    }
    let start = Instant::now();
    let timeout = std::env::var("FLICK_SCRIPT_TIMEOUT").ok().and_then(|s| s.parse::<u64>().ok()).unwrap_or(120);
    rt.set_interrupt_handler(Some(Box::new(move || start.elapsed().as_secs() > timeout)));
    let ctx = Context::full(&rt).map_err(|e| ScriptError { message: e.to_string(), stack: String::new() })?;
    let script_name = state.borrow().script_name.clone();
    ctx.with(|ctx| {
        let res: rquickjs::Result<(String, Vec<f32>)> = (|| {
            let g = ctx.globals();
            g.set("__CONFIG", cfg_json.to_string())?;
            g.set(
                "__host_print",
                Function::new(ctx.clone(), |s: String| {
                    eprintln!("{s}");
                })?,
            )?;
            g.set(
                "__host_text",
                Function::new(ctx.clone(), |ctx: Ctx<'_>, s: String, font: String, weight: f64| -> rquickjs::Result<String> {
                    text::layout_json(&s, &font, weight as f32).map_err(|e| throw(&ctx, e))
                })?,
            )?;
            let st = state.clone();
            g.set(
                "__host_tex",
                Function::new(ctx.clone(), move |ctx: Ctx<'_>, latex: String, display: bool| -> rquickjs::Result<String> {
                    let key = format!("{MATHJAX_VERSION}\0{display}\0{latex}");
                    st.borrow_mut().tex_count += 1;
                    if let Some(hit) = cache::get("tex", &key, "json") {
                        st.borrow_mut().tex_cached += 1;
                        return Ok(hit);
                    }
                    let g = ctx.globals();
                    if !g.contains_key("__mjTex2Svg")? {
                        let t0 = Instant::now();
                        let mut o = EvalOptions::default();
                        o.global = true;
                        o.filename = Some("mathjax.js".into());
                        ctx.eval_with_options::<(), _>(MATHJAX, o)?;
                        st.borrow_mut().mathjax_ms = t0.elapsed().as_secs_f64() * 1000.0;
                    }
                    let f: Function = g.get("__mjTex2Svg")?;
                    let svg: String = f.call((latex.clone(), display))?;
                    let json = svgio::mathjax_json(&svg).map_err(|e| throw(&ctx, e))?;
                    cache::put("tex", &key, "json", &json);
                    Ok(json)
                })?,
            )?;
            let st = state.clone();
            g.set(
                "__host_svg",
                Function::new(ctx.clone(), move |ctx: Ctx<'_>, src: String| -> rquickjs::Result<String> {
                    let base = st.borrow().base_dir.clone();
                    svgio::svg_file_json(&src, &base).map_err(|e| throw(&ctx, e))
                })?,
            )?;
            let st = state.clone();
            g.set(
                "__host_read",
                Function::new(ctx.clone(), move |ctx: Ctx<'_>, p: String| -> rquickjs::Result<String> {
                    let path = sandbox::resolve(&st.borrow().base_dir, &p).map_err(|e| throw(&ctx, format!("readFile: {e}")))?;
                    std::fs::read_to_string(&path).map_err(|e| throw(&ctx, format!("readFile({p}): {e}")))
                })?,
            )?;
            let st = state.clone();
            g.set(
                "__host_exists",
                Function::new(ctx.clone(), move |p: String| -> bool { sandbox::resolve(&st.borrow().base_dir, &p).is_ok_and(|p| p.exists()) })?,
            )?;
            let st = state.clone();
            g.set(
                "__host_audio",
                Function::new(ctx.clone(), move |ctx: Ctx<'_>, p: String| -> rquickjs::Result<String> {
                    // user-supplied sound file -> {path, dur}
                    let path = sandbox::resolve(&st.borrow().base_dir, &p).map_err(|e| throw(&ctx, format!("sound: {e}")))?;
                    if !path.exists() {
                        return Err(throw(&ctx, format!("sound(\"{p}\"): file not found ({})", path.display())));
                    }
                    let dur = crate::audio::probe_duration(&path).unwrap_or(0.0);
                    Ok(serde_json::json!({"path": path.to_string_lossy(), "dur": dur}).to_string())
                })?,
            )?;
            let st = state.clone();
            g.set(
                "__host_tts",
                Function::new(ctx.clone(), move |text: String, voice: String| -> String {
                    let req = tts::Request::new(&text, &voice);
                    if let Some(d) = tts::cached_duration(&req.path) {
                        return serde_json::json!({"path": req.path.to_string_lossy(), "dur": d, "est": false}).to_string();
                    }
                    let est = tts::estimate_duration(&text);
                    let mut s = st.borrow_mut();
                    s.tts_estimated = true;
                    if !s.tts_final {
                        s.tts_missing.push(req.clone());
                    }
                    serde_json::json!({"path": req.path.to_string_lossy(), "dur": est, "est": true}).to_string()
                })?,
            )?;
            let mut o = EvalOptions::default();
            o.global = true;
            o.filename = Some("flick-prelude.js".into());
            ctx.eval_with_options::<(), _>(PRELUDE, o)?;
            let mut o = EvalOptions::default();
            o.global = true;
            o.strict = false;
            o.filename = Some(script_name.clone());
            ctx.eval_with_options::<(), _>(script, o)?;
            let fin: Function = ctx.globals().get("__finish")?;
            let json = fin.call::<_, String>(())?;
            let ta: rquickjs::TypedArray<f32> = ctx.globals().get("__PATHS")?;
            // SAFETY: copied immediately; no JS runs while the slice is alive.
            let paths: Vec<f32> = if ta.is_empty() { Vec::new() } else { unsafe { ta.as_slice() }.to_vec() };
            Ok((json, paths))
        })();
        res.catch(&ctx).map_err(|e| match e {
            CaughtError::Exception(ex) => {
                let message = ex.message().unwrap_or_else(|| "error".into());
                let stack = ex.stack().unwrap_or_default();
                let message = improve_message(&ctx, &message, &stack, script, &script_name);
                ScriptError { message, stack }
            }
            CaughtError::Value(v) => ScriptError {
                message: format!("thrown value: {}", v.as_string().and_then(|s| s.to_string().ok()).unwrap_or_else(|| format!("{v:?}"))),
                stack: String::new(),
            },
            CaughtError::Error(e) => {
                let msg = e.to_string();
                let msg = if msg.contains("interrupted") {
                    format!("script took longer than {timeout}s (infinite loop?). Set FLICK_SCRIPT_TIMEOUT to raise the limit.")
                } else {
                    msg
                };
                ScriptError { message: msg, stack: String::new() }
            }
        })
    })
}

/// Turn QuickJS's terse "not a function" / "x is not defined" into
/// did-you-mean messages using the prelude's name lists.
fn improve_message(ctx: &Ctx<'_>, msg: &str, stack: &str, script: &str, name: &str) -> String {
    let ask = |kind: &str, ident: &str| -> Option<String> {
        let f: Function = ctx.globals().get("__suggest").ok()?;
        let r: Option<String> = f.call((kind.to_string(), ident.to_string())).ok()?;
        r
    };
    if let Some(var) = msg.strip_suffix(" is not defined") {
        if let Some(s) = ask("global", var) {
            return format!("{var} is not defined (did you mean {s}?)");
        }
        return msg.to_string();
    }
    if msg == "not a function" || msg.ends_with("is not a function") {
        // find `.ident(` nearest before the error column in the user's line
        let loc = stack.lines().find_map(|l| {
            let i = l.find(&format!("{name}:"))?;
            let mut it = l[i + name.len() + 1..].split(|c: char| !c.is_ascii_digit()).filter(|s| !s.is_empty());
            Some((it.next()?.parse::<usize>().ok()?, it.next().and_then(|c| c.parse::<usize>().ok()).unwrap_or(usize::MAX)))
        });
        if let Some((ln, col)) = loc {
            if let Some(line) = script.lines().nth(ln.saturating_sub(1)) {
                let upto: String = line.chars().take(col.saturating_sub(1).min(line.len())).collect();
                let src = if upto.contains('(') { upto } else { line.to_string() };
                let mut best: Option<String> = None;
                let b = src.as_bytes();
                for (i, _) in src.match_indices('(') {
                    let mut j = i;
                    while j > 0 && (b[j - 1].is_ascii_alphanumeric() || b[j - 1] == b'_' || b[j - 1] == b'$') {
                        j -= 1;
                    }
                    if j < i {
                        let ident = &src[j..i];
                        let is_method = j > 0 && b[j - 1] == b'.';
                        best = Some(format!("{}{}", if is_method { "." } else { "" }, ident));
                    }
                }
                if let Some(id) = best {
                    let (kind, ident) = if let Some(m) = id.strip_prefix('.') { ("method", m) } else { ("global", id.as_str()) };
                    let shown = if kind == "method" { format!(".{ident}()") } else { format!("{ident}()") };
                    return match ask(kind, ident) {
                        Some(s) if s != ident => format!("{shown} is not a function (did you mean {s}?)"),
                        _ => format!("{shown} is not a function"),
                    };
                }
            }
        }
    }
    msg.to_string()
}
