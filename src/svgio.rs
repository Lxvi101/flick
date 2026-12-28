//! SVG -> cubic subpaths. Two readers:
//!  * `mathjax_json`: a tiny walker for MathJax's SVG output that keeps part ids
//!    (\cssId{fpN}{..}) and per-glyph colors.
//!  * `svg_file_json`: general SVG files via usvg (icons, logos, diagrams).

use std::fmt::Write as _;
use std::str::FromStr;

type M = [f64; 6];

fn mul(a: &M, b: &M) -> M {
    // a * b  (apply b first, then a)
    [
        a[0] * b[0] + a[2] * b[1],
        a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3],
        a[1] * b[2] + a[3] * b[3],
        a[0] * b[4] + a[2] * b[5] + a[4],
        a[1] * b[4] + a[3] * b[5] + a[5],
    ]
}

fn ap(m: &M, x: f64, y: f64) -> (f64, f64) {
    (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
}

fn parse_transform(s: Option<&str>) -> M {
    match s.and_then(|s| svgtypes::Transform::from_str(s).ok()) {
        Some(t) => [t.a, t.b, t.c, t.d, t.e, t.f],
        None => [1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
    }
}

fn parse_color(s: &str) -> Option<[f64; 3]> {
    let c = svgtypes::Color::from_str(s).ok()?;
    Some([c.red as f64 / 255.0, c.green as f64 / 255.0, c.blue as f64 / 255.0])
}

/// Path data -> flat cubic subpaths, transformed by m, then mapped (x, y) -> (x*k, -y*k).
fn path_d(d: &str, m: &M, k: f64) -> Vec<Vec<f64>> {
    let mut subs: Vec<Vec<f64>> = Vec::new();
    let mut cur: Vec<f64> = Vec::new();
    let (mut sx, mut sy, mut lx, mut ly) = (0.0, 0.0, 0.0, 0.0);
    let out = |x: f64, y: f64, v: &mut Vec<f64>| {
        let (a, b) = ap(m, x, y);
        v.push(a * k);
        v.push(-b * k);
    };
    let close = |cur: &mut Vec<f64>, subs: &mut Vec<Vec<f64>>, lx: f64, ly: f64, sx: f64, sy: f64| {
        if cur.len() >= 8 {
            if (lx - sx).abs() > 1e-9 || (ly - sy).abs() > 1e-9 {
                let (a, b) = ap(m, lx + (sx - lx) / 3.0, ly + (sy - ly) / 3.0);
                let (c, d) = ap(m, lx + (sx - lx) * 2.0 / 3.0, ly + (sy - ly) * 2.0 / 3.0);
                let (e, f) = ap(m, sx, sy);
                cur.extend_from_slice(&[a * k, -b * k, c * k, -d * k, e * k, -f * k]);
            }
            subs.push(std::mem::take(cur));
        }
        cur.clear();
    };
    for seg in svgtypes::SimplifyingPathParser::from(d).flatten() {
        use svgtypes::SimplePathSegment as S;
        match seg {
            S::MoveTo { x, y } => {
                close(&mut cur, &mut subs, lx, ly, sx, sy);
                out(x, y, &mut cur);
                sx = x;
                sy = y;
                lx = x;
                ly = y;
            }
            S::LineTo { x, y } => {
                if cur.is_empty() {
                    out(lx, ly, &mut cur);
                }
                out(lx + (x - lx) / 3.0, ly + (y - ly) / 3.0, &mut cur);
                out(lx + (x - lx) * 2.0 / 3.0, ly + (y - ly) * 2.0 / 3.0, &mut cur);
                out(x, y, &mut cur);
                lx = x;
                ly = y;
            }
            S::Quadratic { x1, y1, x, y } => {
                if cur.is_empty() {
                    out(lx, ly, &mut cur);
                }
                out(lx + 2.0 / 3.0 * (x1 - lx), ly + 2.0 / 3.0 * (y1 - ly), &mut cur);
                out(x + 2.0 / 3.0 * (x1 - x), y + 2.0 / 3.0 * (y1 - y), &mut cur);
                out(x, y, &mut cur);
                lx = x;
                ly = y;
            }
            S::CurveTo { x1, y1, x2, y2, x, y } => {
                if cur.is_empty() {
                    out(lx, ly, &mut cur);
                }
                out(x1, y1, &mut cur);
                out(x2, y2, &mut cur);
                out(x, y, &mut cur);
                lx = x;
                ly = y;
            }
            S::ClosePath => {
                close(&mut cur, &mut subs, lx, ly, sx, sy);
                lx = sx;
                ly = sy;
            }
        }
    }
    close(&mut cur, &mut subs, lx, ly, sx, sy);
    subs
}

struct Glyph {
    subs: Vec<Vec<f64>>,
    part: i64,
    col: Option<[f64; 3]>,
    sw: f64,
}

fn rect_d(x: f64, y: f64, w: f64, h: f64) -> String {
    format!("M{x} {y}L{} {y}L{} {}L{x} {}Z", x + w, x + w, y + h, y + h)
}

fn attr_f(n: &roxmltree::Node, a: &str) -> f64 {
    n.attribute(a).and_then(|v| v.trim_end_matches("px").parse::<f64>().ok()).unwrap_or(0.0)
}

fn walk_mj(n: roxmltree::Node, m: M, col: Option<[f64; 3]>, part: i64, k: f64, out: &mut Vec<Glyph>) {
    if !n.is_element() {
        return;
    }
    let tag = n.tag_name().name();
    let mut m = mul(&m, &parse_transform(n.attribute("transform")));
    let mut col = col;
    if let Some(f) = n.attribute("fill") {
        if f != "currentColor" && f != "none" {
            if let Some(c) = parse_color(f) {
                col = Some(c);
            }
        }
    }
    let mut part = part;
    if let Some(id) = n.attribute("id") {
        if let Some(num) = id.strip_prefix("fp").and_then(|s| s.parse::<i64>().ok()) {
            part = num;
        }
    }
    match tag {
        "path" => {
            if let Some(d) = n.attribute("d") {
                let subs = path_d(d, &m, k);
                if !subs.is_empty() {
                    out.push(Glyph { subs, part, col, sw: 0.0 });
                }
            }
        }
        "rect" => {
            let (x, y, w, h) = (attr_f(&n, "x"), attr_f(&n, "y"), attr_f(&n, "width"), attr_f(&n, "height"));
            let stroked = n.attribute("fill") == Some("none");
            let sw = if stroked { attr_f(&n, "stroke-width").max(40.0) } else { 0.0 };
            let subs = path_d(&rect_d(x, y, w, h), &m, k);
            if !subs.is_empty() {
                out.push(Glyph { subs, part, col, sw: sw * k });
            }
        }
        "line" => {
            let d = format!("M{} {}L{} {}", attr_f(&n, "x1"), attr_f(&n, "y1"), attr_f(&n, "x2"), attr_f(&n, "y2"));
            let sw = attr_f(&n, "stroke-width").max(40.0);
            let subs = path_d(&d, &m, k);
            if !subs.is_empty() {
                out.push(Glyph { subs, part, col, sw: sw * k });
            }
        }
        "text" => {
            // MathJax falls back to <text> for characters outside its fonts.
            let txt: String = n.descendants().filter(|c| c.is_text()).filter_map(|c| c.text()).collect();
            let fs = attr_f(&n, "font-size").max(1.0);
            let (x, y) = (attr_f(&n, "x"), attr_f(&n, "y"));
            if let Ok(js) = crate::text::layout_json(&txt, "sans", 400.0) {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&js) {
                    for g in v["g"].as_array().into_iter().flatten() {
                        let mut subs = Vec::new();
                        for s in g["p"].as_array().into_iter().flatten() {
                            let pts: Vec<f64> = s.as_array().into_iter().flatten().filter_map(|x| x.as_f64()).collect();
                            let mut flat = Vec::with_capacity(pts.len());
                            for c in pts.chunks(2) {
                                // glyph em (y up) -> local svg (y down)
                                let (a, b) = ap(&m, x + c[0] * fs, y - c[1] * fs);
                                flat.push(a * k);
                                flat.push(-b * k);
                            }
                            subs.push(flat);
                        }
                        out.push(Glyph { subs, part, col, sw: 0.0 });
                    }
                }
            }
        }
        "svg" if n.parent().map(|p| p.is_element()).unwrap_or(false) => {
            m = mul(&m, &[1.0, 0.0, 0.0, 1.0, attr_f(&n, "x"), attr_f(&n, "y")]);
            for c in n.children() {
                walk_mj(c, m, col, part, k, out);
            }
        }
        _ => {
            for c in n.children() {
                walk_mj(c, m, col, part, k, out);
            }
        }
    }
}

fn write_glyphs(s: &mut String, glyphs: &[Glyph]) {
    s.push_str("\"g\":[");
    for (i, g) in glyphs.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        s.push_str("{\"p\":[");
        for (j, sub) in g.subs.iter().enumerate() {
            if j > 0 {
                s.push(',');
            }
            s.push('[');
            for (q, v) in sub.iter().enumerate() {
                if q > 0 {
                    s.push(',');
                }
                let _ = write!(s, "{:.5}", v);
            }
            s.push(']');
        }
        let _ = write!(s, "],\"part\":{},\"sw\":{:.5}", g.part, g.sw);
        if let Some(c) = g.col {
            let _ = write!(s, ",\"col\":[{:.4},{:.4},{:.4}]", c[0], c[1], c[2]);
        }
        s.push('}');
    }
    s.push(']');
}

/// MathJax SVG -> JSON {w,h,d,g:[{p,part,sw,col?}]} in em units, baseline y=0, y up.
pub fn mathjax_json(svg: &str) -> Result<String, String> {
    let doc = roxmltree::Document::parse(svg).map_err(|e| format!("bad MathJax SVG: {e}"))?;
    let root = doc.root_element();
    let vb: Vec<f64> = root
        .attribute("viewBox")
        .unwrap_or("0 0 0 0")
        .split(|c: char| c == ' ' || c == ',')
        .filter_map(|v| v.parse().ok())
        .collect();
    let (_minx, miny, w, h) = (vb.first().copied().unwrap_or(0.0), vb.get(1).copied().unwrap_or(0.0), vb.get(2).copied().unwrap_or(0.0), vb.get(3).copied().unwrap_or(0.0));
    let k = 1.0 / 1000.0;
    let mut glyphs = Vec::new();
    for c in root.children() {
        walk_mj(c, [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], None, -1, k, &mut glyphs);
    }
    let mut s = String::with_capacity(svg.len());
    let _ = write!(s, "{{\"w\":{:.5},\"h\":{:.5},\"d\":{:.5},", w * k, -miny * k, (h + miny) * k);
    write_glyphs(&mut s, &glyphs);
    s.push('}');
    Ok(s)
}

/// Any SVG file/string -> JSON {w,h,g:[{p,fill?,stroke?,sw}]} in SVG units, y up.
pub fn svg_file_json(src: &str, base: &std::path::Path) -> Result<String, String> {
    let text = if src.trim_start().starts_with('<') {
        src.to_string()
    } else {
        let p = crate::sandbox::resolve(base, src)?;
        std::fs::read_to_string(&p).map_err(|e| format!("cannot read SVG {}: {e}", p.display()))?
    };
    // <image> nodes are not drawn, so never open the files they point at
    let mut resolvers = usvg::Resolvers::default();
    resolvers.image_href.resolve_string = Box::new(|_, _, _| None);
    let tree = usvg::Tree::from_str(&text, &usvg::Options::default(), &resolvers).map_err(|e| format!("invalid SVG: {e}"))?;
    let size = tree.size();
    let mut s = String::new();
    let _ = write!(s, "{{\"w\":{:.4},\"h\":{:.4},\"g\":[", size.width(), size.height());
    let mut first = true;
    fn rgba(p: &usvg::Paint, op: f32) -> Option<[f32; 4]> {
        let c = match p {
            usvg::Paint::Color(c) => *c,
            usvg::Paint::LinearGradient(g) => g.stops().first()?.color(),
            usvg::Paint::RadialGradient(g) => g.stops().first()?.color(),
            _ => return None,
        };
        Some([c.red as f32 / 255.0, c.green as f32 / 255.0, c.blue as f32 / 255.0, op])
    }
    fn walk(g: &usvg::Group, s: &mut String, first: &mut bool) {
        for n in g.children() {
            match n {
                usvg::Node::Group(g) => walk(g, s, first),
                usvg::Node::Path(p) => {
                    if !p.is_visible() {
                        continue;
                    }
                    let t = p.abs_transform();
                    let m: M = [t.sx as f64, t.ky as f64, t.kx as f64, t.sy as f64, t.tx as f64, t.ty as f64];
                    let mut d = String::new();
                    for seg in p.data().segments() {
                        use usvg::tiny_skia_path::PathSegment as P;
                        match seg {
                            P::MoveTo(a) => { let _ = write!(d, "M{} {}", a.x, a.y); }
                            P::LineTo(a) => { let _ = write!(d, "L{} {}", a.x, a.y); }
                            P::QuadTo(a, b) => { let _ = write!(d, "Q{} {} {} {}", a.x, a.y, b.x, b.y); }
                            P::CubicTo(a, b, c) => { let _ = write!(d, "C{} {} {} {} {} {}", a.x, a.y, b.x, b.y, c.x, c.y); }
                            P::Close => d.push('Z'),
                        }
                    }
                    let subs = path_d(&d, &m, 1.0);
                    if subs.is_empty() {
                        continue;
                    }
                    let fill = p.fill().and_then(|f| rgba(f.paint(), f.opacity().get()));
                    let (stroke, sw) = match p.stroke() {
                        Some(st) => {
                            let scale = ((m[0] * m[3] - m[1] * m[2]).abs()).sqrt();
                            (rgba(st.paint(), st.opacity().get()), st.width().get() as f64 * scale)
                        }
                        None => (None, 0.0),
                    };
                    if !*first {
                        s.push(',');
                    }
                    *first = false;
                    s.push_str("{\"p\":[");
                    for (j, sub) in subs.iter().enumerate() {
                        if j > 0 {
                            s.push(',');
                        }
                        s.push('[');
                        for (q, v) in sub.iter().enumerate() {
                            if q > 0 {
                                s.push(',');
                            }
                            let _ = write!(s, "{:.4}", v);
                        }
                        s.push(']');
                    }
                    s.push(']');
                    if let Some(f) = fill {
                        let _ = write!(s, ",\"fill\":[{},{},{},{}]", f[0], f[1], f[2], f[3]);
                    }
                    if let Some(c) = stroke {
                        let _ = write!(s, ",\"stroke\":[{},{},{},{}],\"sw\":{:.4}", c[0], c[1], c[2], c[3], sw);
                    }
                    s.push('}');
                }
                _ => {}
            }
        }
    }
    walk(tree.root(), &mut s, &mut first);
    s.push_str("]}");
    Ok(s)
}
