//! Fonts, shaping (rustybuzz) and glyph outlines (as cubic subpaths in em units).

use rustybuzz::{Face, UnicodeBuffer, Variation};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use ttf_parser::{GlyphId, OutlineBuilder, Tag};

static INTER: &[u8] = include_bytes!("../assets/fonts/Inter.ttf");
static MONO: &[u8] = include_bytes!("../assets/fonts/JetBrainsMono.ttf");

fn font_cache() -> &'static Mutex<HashMap<String, &'static [u8]>> {
    static C: OnceLock<Mutex<HashMap<String, &'static [u8]>>> = OnceLock::new();
    C.get_or_init(Default::default)
}

fn norm(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_ascii_lowercase()
}

fn font_dirs() -> Vec<std::path::PathBuf> {
    let mut v = Vec::new();
    if cfg!(windows) {
        v.push("C:/Windows/Fonts".into());
        if let Ok(l) = std::env::var("LOCALAPPDATA") {
            v.push(std::path::Path::new(&l).join("Microsoft/Windows/Fonts"));
        }
    } else if cfg!(target_os = "macos") {
        v.push("/System/Library/Fonts".into());
        v.push("/Library/Fonts".into());
        if let Ok(h) = std::env::var("HOME") {
            v.push(std::path::Path::new(&h).join("Library/Fonts"));
        }
    } else {
        v.push("/usr/share/fonts".into());
        v.push("/usr/local/share/fonts".into());
        if let Ok(h) = std::env::var("HOME") {
            v.push(std::path::Path::new(&h).join(".fonts"));
            v.push(std::path::Path::new(&h).join(".local/share/fonts"));
        }
    }
    v
}

fn walk(dir: &std::path::Path, depth: usize, out: &mut Vec<std::path::PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            if depth > 0 {
                walk(&p, depth - 1, out);
            }
        } else if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
            if matches!(ext.to_ascii_lowercase().as_str(), "ttf" | "otf") {
                out.push(p);
            }
        }
    }
}

/// Resolve a font spec: "sans" | "mono" | a file path | a system font family name.
pub fn font_data(spec: &str) -> Result<&'static [u8], String> {
    match spec.trim() {
        "" | "sans" | "sans-serif" | "Inter" | "inter" | "default" => return Ok(INTER),
        "mono" | "monospace" | "code" | "JetBrains Mono" => return Ok(MONO),
        _ => {}
    }
    let mut cache = font_cache().lock().unwrap();
    if let Some(d) = cache.get(spec) {
        return Ok(d);
    }
    let p = std::path::Path::new(spec);
    let data: Vec<u8> = if !crate::sandbox::on() && p.is_file() {
        std::fs::read(p).map_err(|e| format!("cannot read font {spec}: {e}"))?
    } else {
        let want = norm(spec);
        let mut files = Vec::new();
        for d in font_dirs() {
            walk(&d, 3, &mut files);
        }
        // 1) file name match (prefer regular)
        let mut best: Option<std::path::PathBuf> = None;
        for f in &files {
            let stem = norm(f.file_stem().and_then(|s| s.to_str()).unwrap_or(""));
            if stem == want || stem == format!("{want}regular") {
                best = Some(f.clone());
                break;
            }
        }
        // 2) family-name match from the name table
        if best.is_none() {
            'outer: for f in &files {
                let Ok(bytes) = std::fs::read(f) else { continue };
                let Ok(face) = ttf_parser::Face::parse(&bytes, 0) else { continue };
                for n in face.names() {
                    if n.name_id == ttf_parser::name_id::FAMILY || n.name_id == ttf_parser::name_id::FULL_NAME {
                        if let Some(s) = n.to_string() {
                            if norm(&s) == want {
                                let st = norm(f.file_stem().and_then(|s| s.to_str()).unwrap_or(""));
                                let is_regular = !(st.contains("bold") || st.contains("italic") || st.ends_with('i') || st.ends_with('b') || st.ends_with('z'));
                                if best.is_none() || is_regular {
                                    best = Some(f.clone());
                                }
                                if is_regular {
                                    break 'outer;
                                }
                            }
                        }
                    }
                }
            }
        }
        let Some(b) = best else {
            return Err(format!(
                "font \"{spec}\" not found (use \"sans\", \"mono\", a .ttf/.otf path, or an installed family name)"
            ));
        };
        std::fs::read(&b).map_err(|e| format!("cannot read font {}: {e}", b.display()))?
    };
    let leaked: &'static [u8] = Box::leak(data.into_boxed_slice());
    ttf_parser::Face::parse(leaked, 0).map_err(|e| format!("invalid font {spec}: {e:?}"))?;
    cache.insert(spec.to_string(), leaked);
    Ok(leaked)
}

struct Collect {
    subs: Vec<Vec<f64>>,
    cur: Vec<f64>,
    start: (f32, f32),
    last: (f32, f32),
    scale: f32,
}

impl Collect {
    fn flush(&mut self) {
        if self.cur.len() >= 8 {
            if (self.last.0 - self.start.0).abs() > 1e-3 || (self.last.1 - self.start.1).abs() > 1e-3 {
                let (x0, y0) = self.last;
                let (x1, y1) = self.start;
                self.push_line(x0, y0, x1, y1);
            }
            self.subs.push(std::mem::take(&mut self.cur));
        }
        self.cur.clear();
    }
    fn push_line(&mut self, x0: f32, y0: f32, x1: f32, y1: f32) {
        let s = self.scale;
        self.cur.extend_from_slice(&[
            ((x0 + (x1 - x0) / 3.0) * s) as f64,
            ((y0 + (y1 - y0) / 3.0) * s) as f64,
            ((x0 + (x1 - x0) * 2.0 / 3.0) * s) as f64,
            ((y0 + (y1 - y0) * 2.0 / 3.0) * s) as f64,
            (x1 * s) as f64,
            (y1 * s) as f64,
        ]);
    }
}

impl OutlineBuilder for Collect {
    fn move_to(&mut self, x: f32, y: f32) {
        self.flush();
        self.cur.push((x * self.scale) as f64);
        self.cur.push((y * self.scale) as f64);
        self.start = (x, y);
        self.last = (x, y);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        let (x0, y0) = self.last;
        self.push_line(x0, y0, x, y);
        self.last = (x, y);
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let (x0, y0) = self.last;
        let s = self.scale;
        self.cur.extend_from_slice(&[
            ((x0 + 2.0 / 3.0 * (x1 - x0)) * s) as f64,
            ((y0 + 2.0 / 3.0 * (y1 - y0)) * s) as f64,
            ((x + 2.0 / 3.0 * (x1 - x)) * s) as f64,
            ((y + 2.0 / 3.0 * (y1 - y)) * s) as f64,
            (x * s) as f64,
            (y * s) as f64,
        ]);
        self.last = (x, y);
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let s = self.scale;
        self.cur.extend_from_slice(&[
            (x1 * s) as f64,
            (y1 * s) as f64,
            (x2 * s) as f64,
            (y2 * s) as f64,
            (x * s) as f64,
            (y * s) as f64,
        ]);
        self.last = (x, y);
    }
    fn close(&mut self) {
        self.flush();
    }
}

type GlyphKey = (usize, u32, u16);
fn glyph_cache() -> &'static Mutex<HashMap<GlyphKey, Arc<Vec<Vec<f64>>>>> {
    static C: OnceLock<Mutex<HashMap<GlyphKey, Arc<Vec<Vec<f64>>>>>> = OnceLock::new();
    C.get_or_init(Default::default)
}

fn outline(face: &Face, data: &'static [u8], weight: f32, gid: u16) -> Arc<Vec<Vec<f64>>> {
    let key = (data.as_ptr() as usize, weight.to_bits(), gid);
    if let Some(v) = glyph_cache().lock().unwrap().get(&key) {
        return v.clone();
    }
    let mut c = Collect { subs: vec![], cur: vec![], start: (0.0, 0.0), last: (0.0, 0.0), scale: 1.0 / face.units_per_em() as f32 };
    face.outline_glyph(GlyphId(gid), &mut c);
    c.flush();
    let v = Arc::new(c.subs);
    glyph_cache().lock().unwrap().insert(key, v.clone());
    v
}

fn make_face(data: &'static [u8], weight: f32) -> Result<Face<'static>, String> {
    let mut face = Face::from_slice(data, 0).ok_or("invalid font")?;
    face.set_variations(&[
        Variation { tag: Tag::from_bytes(b"wght"), value: weight },
        Variation { tag: Tag::from_bytes(b"opsz"), value: 28.0 },
    ]);
    Ok(face)
}

/// Shape `text` (may contain '\n') and return glyph outlines in em units.
/// Line i has its baseline at y = -i * line_height.
pub fn layout_json(text: &str, font: &str, weight: f32) -> Result<String, String> {
    let data = font_data(font)?;
    let face = make_face(data, weight)?;
    let upem = face.units_per_em() as f64;
    let asc = face.ascender() as f64 / upem;
    let desc = face.descender() as f64 / upem;
    let gap = face.line_gap() as f64 / upem;
    let lh = asc - desc + gap;
    let mut out = String::with_capacity(text.len() * 200);
    out.push_str("{\"g\":[");
    let mut first = true;
    let mut widths = Vec::new();
    let mut char_base = 0usize;
    for (li, line) in text.split('\n').enumerate() {
        let mut buf = UnicodeBuffer::new();
        buf.push_str(line);
        let gb = rustybuzz::shape(&face, &[], buf);
        let mut pen = 0.0f64;
        let infos = gb.glyph_infos();
        let poss = gb.glyph_positions();
        let y0 = -(li as f64) * lh;
        for (info, pos) in infos.iter().zip(poss.iter()) {
            let gx = pen + pos.x_offset as f64 / upem;
            let gy = y0 + pos.y_offset as f64 / upem;
            pen += pos.x_advance as f64 / upem;
            let subs = outline(&face, data, weight, info.glyph_id as u16);
            if subs.is_empty() {
                continue;
            }
            let ci = char_base + line[..(info.cluster as usize).min(line.len())].chars().count();
            if !first {
                out.push(',');
            }
            first = false;
            out.push_str(&format!("{{\"c\":{ci},\"l\":{li},\"p\":["));
            for (si, s) in subs.iter().enumerate() {
                if si > 0 {
                    out.push(',');
                }
                out.push('[');
                for (k, v) in s.iter().enumerate() {
                    if k > 0 {
                        out.push(',');
                    }
                    let val = if k % 2 == 0 { v + gx } else { v + gy };
                    out.push_str(&format!("{:.5}", val));
                }
                out.push(']');
            }
            out.push_str("]}");
        }
        widths.push(pen);
        char_base += line.chars().count() + 1;
    }
    out.push_str(&format!(
        "],\"w\":[{}],\"asc\":{asc:.5},\"desc\":{desc:.5},\"lh\":{lh:.5}}}",
        widths.iter().map(|w| format!("{w:.5}")).collect::<Vec<_>>().join(",")
    ));
    Ok(out)
}

/// Text outlines for UI labels, in "negated pixel" space: draw them with
/// `draw_paths(.., ppu = 1, fw = 0, fh = 0)` to land on pixel (x, y-down).
/// Returns (paths, width).
pub fn label_paths(text: &str, px: f64, x: f64, baseline: f64, weight: f32) -> (Vec<crate::geom::Sub>, f64) {
    let Ok(face) = make_face(INTER, weight) else { return (vec![], 0.0) };
    let upem = face.units_per_em() as f64;
    let mut buf = UnicodeBuffer::new();
    buf.push_str(text);
    let gb = rustybuzz::shape(&face, &[], buf);
    let mut pen = 0.0;
    let mut out = Vec::new();
    for (info, pos) in gb.glyph_infos().iter().zip(gb.glyph_positions()) {
        let gx = x + (pen + pos.x_offset as f64 / upem) * px;
        pen += pos.x_advance as f64 / upem;
        for s in outline(&face, INTER, weight, info.glyph_id as u16).iter() {
            let pts = crate::geom::from_flat(s);
            out.push(pts.into_iter().map(|p| [gx + p[0] * px, p[1] * px - baseline]).collect());
        }
    }
    (out, pen * px)
}
