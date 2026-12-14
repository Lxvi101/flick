//! Content-addressed disk cache (LaTeX glyphs, speech clips).

use std::path::PathBuf;

pub fn dir() -> PathBuf {
    if let Ok(d) = std::env::var("FLICK_CACHE") {
        return PathBuf::from(d);
    }
    let base = if cfg!(windows) {
        std::env::var("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|_| std::env::temp_dir())
    } else if let Ok(x) = std::env::var("XDG_CACHE_HOME") {
        PathBuf::from(x)
    } else if let Ok(h) = std::env::var("HOME") {
        PathBuf::from(h).join(".cache")
    } else {
        std::env::temp_dir()
    };
    base.join("flick")
}

pub fn fnv(s: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    let mut h2: u64 = 0x84222325cbf29ce4;
    for b in s.as_bytes().iter().rev() {
        h2 ^= *b as u64;
        h2 = h2.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}{h2:08x}", h2 = h2 as u32)
}

pub fn path(kind: &str, key: &str, ext: &str) -> PathBuf {
    let d = dir().join(kind);
    let _ = std::fs::create_dir_all(&d);
    d.join(format!("{}.{ext}", fnv(key)))
}

pub fn get(kind: &str, key: &str, ext: &str) -> Option<String> {
    std::fs::read_to_string(path(kind, key, ext)).ok()
}

pub fn put(kind: &str, key: &str, ext: &str, val: &str) {
    let p = path(kind, key, ext);
    let tmp = p.with_extension(format!("{ext}.tmp{}", std::process::id()));
    if std::fs::write(&tmp, val).is_ok() {
        let _ = std::fs::rename(&tmp, &p);
    }
}
