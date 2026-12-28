//! Speech via Kyutai Pocket TTS. flick embeds a small worker script and runs
//! it with the official `pocket-tts` package (auto-provisioned by `uv`), keeps
//! the model loaded for a whole render, runs several workers in parallel, and
//! caches every clip on disk keyed by (model, voice, text).

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};

static WORKER: &str = include_str!("../assets/tts_worker.py");
pub const PACKAGE: &str = "pocket-tts==4.0.1";
/// pocket-tts 4.0.1 allows tokenizers 1.x but does not work with it.
const TOKENIZERS: &str = "tokenizers<1";
/// Warm, clearly articulated audiobook narrator (LibriVox) — picked for
/// explainers after an intelligibility (Whisper WER) and noise-floor check.
pub const DEFAULT_VOICE: &str = "peter_yearsley";
pub const VOICES: &[(&str, &str)] = &[
    ("peter_yearsley", "male, warm audiobook narrator (default)"),
    ("bill_boerst", "male, calm audiobook narrator, slower"),
    ("george", "male, neutral"),
    ("michael", "male, bright"),
    ("jean", "male, steady/flat"),
    ("eve", "female, expressive"),
    ("mary", "female, clean and even"),
    ("caro_davy", "female, audiobook narrator, slower"),
    ("alba", "female, casual (Kyutai's showcase voice)"),
    ("anna", "female, bright"),
    ("jane", "female, quick"),
    ("stuart_bell", "male, audiobook narrator"),
];

#[derive(Clone, Debug)]
pub struct Request {
    pub text: String,
    pub voice: String,
    pub path: PathBuf,
}

fn language() -> String {
    std::env::var("FLICK_TTS_LANGUAGE").unwrap_or_else(|_| "english".into())
}

impl Request {
    pub fn new(text: &str, voice: &str) -> Request {
        let voice = if voice.trim().is_empty() { DEFAULT_VOICE } else { voice.trim() };
        let key = format!("{PACKAGE}\0{}\0{voice}\0{}", language(), text.trim());
        Request { text: text.trim().to_string(), voice: voice.to_string(), path: crate::cache::path("tts", &key, "wav") }
    }
}

/// Rough speaking-time estimate used before audio exists (or when TTS is unavailable).
/// Speech length before synthesis. Fitted to real Pocket TTS clips
/// (peter_yearsley): ~4.1 words/s plus pauses at sentence ends and commas;
/// mean error 0 s, mean |error| 0.33 s. Keep in sync with the prelude's
/// estimateSpeech().
pub fn estimate_duration(text: &str) -> f64 {
    let words = text.split_whitespace().count() as f64;
    let is_stop = |c: char| matches!(c, '.' | ';' | ':' | '?' | '!');
    let mut stops = 0usize;
    let mut prev = false;
    for c in text.chars() {
        let s = is_stop(c);
        if s && !prev {
            stops += 1;
        }
        prev = s;
    }
    let commas = text.matches(',').count() as f64;
    (-0.26 + 0.245 * words + 0.8 * stops.max(1) as f64 + 0.14 * commas).max(0.6)
}

pub fn cached_duration(p: &Path) -> Option<f64> {
    crate::audio::wav_duration(p)
}

fn worker_command() -> Result<Vec<String>, String> {
    let script = crate::cache::dir().join("tts").join(format!("worker-{}.py", crate::cache::fnv(WORKER)));
    if !script.exists() {
        std::fs::create_dir_all(script.parent().unwrap()).map_err(|e| e.to_string())?;
        std::fs::write(&script, WORKER).map_err(|e| e.to_string())?;
    }
    let script = script.to_string_lossy().to_string();
    if let Ok(cmd) = std::env::var("FLICK_TTS_CMD") {
        let mut v: Vec<String> = cmd.split_whitespace().map(String::from).collect();
        v.push(script);
        return Ok(v);
    }
    let ok = |c: &str, args: &[&str]| Command::new(c).args(args).stdout(Stdio::null()).stderr(Stdio::null()).status().map(|s| s.success()).unwrap_or(false);
    if ok("uv", &["--version"]) {
        return Ok(vec!["uv".into(), "run".into(), "--no-project".into(), "--quiet".into(), "--with".into(), PACKAGE.into(), "--with".into(), TOKENIZERS.into(), "python".into(), script]);
    }
    for py in ["python3", "python"] {
        if ok(py, &["-c", "import pocket_tts"]) {
            return Ok(vec![py.into(), script]);
        }
    }
    Err("narration needs Kyutai Pocket TTS: install uv (https://docs.astral.sh/uv/) and flick will set it up \
         automatically, or `pip install pocket-tts \"tokenizers<1\"`. (Or set FLICK_TTS_CMD.)"
        .into())
}

/// Synthesize all requests (deduplicated), several workers in parallel.
pub fn synthesize(reqs: &[Request], quiet: bool) -> Result<(), String> {
    let mut seen = std::collections::HashSet::new();
    let todo: VecDeque<Request> = reqs.iter().filter(|r| seen.insert(r.path.clone()) && !r.path.exists()).cloned().collect();
    if todo.is_empty() {
        return Ok(());
    }
    // Pocket TTS also takes a file path or URL as the voice
    if crate::sandbox::on() {
        if let Some(r) = todo.iter().find(|r| !VOICES.iter().any(|(v, _)| *v == r.voice)) {
            return Err(format!("unknown voice \"{}\" (see `flick voices`)", r.voice));
        }
    }
    let cmd = worker_command()?;
    let total = todo.len();
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    let nworkers = std::env::var("FLICK_TTS_WORKERS")
        .ok()
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or_else(|| (cores / 4).clamp(1, 3))
        .min(total)
        .max(1);
    let threads = (cores / nworkers).max(1);
    if !quiet {
        eprintln!("  speech: {total} new clip(s) with Kyutai Pocket TTS ({nworkers} worker(s); first run downloads the model)");
    }
    let queue = Arc::new(Mutex::new(todo));
    let done = Arc::new(Mutex::new(0usize));
    let errors = Arc::new(Mutex::new(Vec::<String>::new()));
    let mut handles = Vec::new();
    for _ in 0..nworkers {
        let (queue, done, errors, cmd) = (queue.clone(), done.clone(), errors.clone(), cmd.clone());
        handles.push(std::thread::spawn(move || {
            let child = Command::new(&cmd[0])
                .args(&cmd[1..])
                .env("FLICK_TTS_THREADS", threads.to_string())
                .env("FLICK_TTS_LANGUAGE", language())
                .env("PYTHONIOENCODING", "utf-8")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn();
            let mut child = match child {
                Ok(c) => c,
                Err(e) => {
                    errors.lock().unwrap().push(format!("cannot start TTS worker ({}): {e}", cmd.join(" ")));
                    return;
                }
            };
            let mut stdin = child.stdin.take().unwrap();
            let mut stdout = BufReader::new(child.stdout.take().unwrap());
            let stderr = child.stderr.take().unwrap();
            let err_log = Arc::new(Mutex::new(String::new()));
            let el = err_log.clone();
            std::thread::spawn(move || {
                for l in BufReader::new(stderr).lines().map_while(Result::ok) {
                    let mut e = el.lock().unwrap();
                    e.push_str(&l);
                    e.push('\n');
                    if e.len() > 8000 {
                        let cut = e.len() - 4000;
                        e.drain(..cut);
                    }
                }
            });
            let mut line = String::new();
            let ready = stdout.read_line(&mut line).ok().and_then(|_| serde_json::from_str::<serde_json::Value>(&line).ok());
            if ready.as_ref().and_then(|v| v["ready"].as_bool()) != Some(true) {
                let why = ready.and_then(|v| v["error"].as_str().map(String::from)).unwrap_or_else(|| err_log.lock().unwrap().clone());
                errors.lock().unwrap().push(format!("TTS worker failed to start: {}", why.trim()));
                let _ = child.kill();
                return;
            }
            loop {
                let Some(req) = queue.lock().unwrap().pop_front() else { break };
                let msg = serde_json::json!({"text": req.text, "voice": req.voice, "out": req.path.to_string_lossy()});
                if writeln!(stdin, "{msg}").and_then(|_| stdin.flush()).is_err() {
                    errors.lock().unwrap().push(format!("TTS worker died: {}", err_log.lock().unwrap().trim()));
                    break;
                }
                line.clear();
                if stdout.read_line(&mut line).unwrap_or(0) == 0 {
                    errors.lock().unwrap().push(format!("TTS worker died: {}", err_log.lock().unwrap().trim()));
                    break;
                }
                let v: serde_json::Value = serde_json::from_str(&line).unwrap_or_default();
                if v["ok"].as_bool() != Some(true) {
                    errors.lock().unwrap().push(format!("TTS failed for \"{}\" (voice {}): {}", req.text, req.voice, v["error"].as_str().unwrap_or("?")));
                }
                let mut d = done.lock().unwrap();
                *d += 1;
                if !quiet {
                    eprintln!("  speech: {}/{} [{}] \"{}\"", *d, total, req.voice, shorten(&req.text, 60));
                }
            }
            drop(stdin);
            let _ = child.wait();
        }));
    }
    for h in handles {
        let _ = h.join();
    }
    let errs = errors.lock().unwrap();
    if errs.is_empty() { Ok(()) } else { Err(errs.join("\n")) }
}

fn shorten(s: &str, n: usize) -> String {
    if s.chars().count() <= n { s.to_string() } else { format!("{}…", s.chars().take(n).collect::<String>()) }
}
