//! FLICK_SANDBOX=1: for hosts that render scenes they did not write (see
//! `server/`). A scene may then only read files next to itself, and font file
//! paths are refused. Off by default: local scenes can read any file.

use std::path::{Path, PathBuf};

pub fn on() -> bool {
    std::env::var_os("FLICK_SANDBOX").is_some_and(|v| !v.is_empty() && v != "0")
}

/// `base/p`, refused in the sandbox when it leaves `base` (symlinks included).
pub fn resolve(base: &Path, p: &str) -> Result<PathBuf, String> {
    let path = base.join(p);
    if on() && !inside(base, &path) {
        return Err(format!("\"{p}\" is not available here: scenes can only use files next to the scene"));
    }
    Ok(path)
}

/// Whether an existing regular file lives under `dir`.
pub fn inside(dir: &Path, p: &Path) -> bool {
    match (dir.canonicalize(), p.canonicalize()) {
        (Ok(d), Ok(p)) => p.is_file() && p.starts_with(d),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::inside;

    #[test]
    fn inside_rejects_escapes() {
        let root = std::env::temp_dir().join(format!("flick-sandbox-{}", std::process::id()));
        let dir = root.join("scene");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.svg"), "x").unwrap();
        std::fs::write(root.join("secret"), "x").unwrap();
        assert!(inside(&dir, &dir.join("a.svg")));
        assert!(!inside(&dir, &dir.join("../secret")));
        assert!(!inside(&dir, &root.join("secret")));
        assert!(!inside(&dir, &dir.join("missing")));
        assert!(!inside(&dir, &dir));
        std::fs::remove_dir_all(&root).unwrap();
    }
}
