//! Cubic-Bezier path geometry: subdivision, alignment (for morphing), partial
//! paths (for Create/Write), bounding boxes.
//!
//! A subpath is a start point followed by (c1, c2, end) triples, so it holds
//! `1 + 3n` points for `n` curves.

pub type Pt = [f64; 2];
pub type Sub = Vec<Pt>;

#[inline]
pub fn lerp(a: Pt, b: Pt, t: f64) -> Pt {
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
}

#[inline]
pub fn ncurves(s: &Sub) -> usize {
    if s.is_empty() { 0 } else { (s.len() - 1) / 3 }
}

pub fn from_flat(v: &[f64]) -> Sub {
    let n = v.len() / 2;
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        out.push([v[2 * i], v[2 * i + 1]]);
    }
    // drop a dangling partial triple
    let keep = if out.is_empty() { 0 } else { 1 + 3 * ((out.len() - 1) / 3) };
    out.truncate(keep);
    out
}

#[inline]
fn curve(s: &Sub, i: usize) -> [Pt; 4] {
    [s[3 * i], s[3 * i + 1], s[3 * i + 2], s[3 * i + 3]]
}

/// Portion of a cubic between parameters t0..t1.
pub fn sub_cubic(p: [Pt; 4], t0: f64, t1: f64) -> [Pt; 4] {
    if t0 <= 0.0 && t1 >= 1.0 {
        return p;
    }
    // split at t1, keep left; then split left at t0/t1, keep right
    let left = if t1 < 1.0 { split(p, t1).0 } else { p };
    if t0 <= 0.0 {
        return left;
    }
    let u = if t1 > 0.0 { t0 / t1 } else { 0.0 };
    split(left, u).1
}

pub fn split(p: [Pt; 4], t: f64) -> ([Pt; 4], [Pt; 4]) {
    let a = lerp(p[0], p[1], t);
    let b = lerp(p[1], p[2], t);
    let c = lerp(p[2], p[3], t);
    let d = lerp(a, b, t);
    let e = lerp(b, c, t);
    let f = lerp(d, e, t);
    ([p[0], a, d, f], [f, e, c, p[3]])
}

pub fn eval(p: &[Pt; 4], t: f64) -> Pt {
    let mt = 1.0 - t;
    let a = mt * mt * mt;
    let b = 3.0 * mt * mt * t;
    let c = 3.0 * mt * t * t;
    let d = t * t * t;
    [
        a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0],
        a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1],
    ]
}

pub fn cubic_len(p: &[Pt; 4]) -> f64 {
    let mut len = 0.0;
    let mut prev = p[0];
    const N: usize = 8;
    for i in 1..=N {
        let q = eval(p, i as f64 / N as f64);
        len += ((q[0] - prev[0]).powi(2) + (q[1] - prev[1]).powi(2)).sqrt();
        prev = q;
    }
    len
}

/// Subdivide a subpath so that it has exactly `target` curves (target >= current).
pub fn subdivide(s: &Sub, target: usize) -> Sub {
    let n = ncurves(s);
    if target == 0 {
        return s.clone();
    }
    if n == 0 {
        let p = s.first().copied().unwrap_or([0.0, 0.0]);
        return vec![p; 1 + 3 * target];
    }
    if n >= target {
        return s.clone();
    }
    // distribute `target` pieces among `n` curves as evenly as manim does
    let mut factors = vec![0usize; n];
    for j in 0..target {
        factors[j * n / target] += 1;
    }
    let mut out = Vec::with_capacity(1 + 3 * target);
    out.push(s[0]);
    for (i, &k) in factors.iter().enumerate() {
        let c = curve(s, i);
        for j in 0..k {
            let piece = sub_cubic(c, j as f64 / k as f64, (j + 1) as f64 / k as f64);
            out.push(piece[1]);
            out.push(piece[2]);
            out.push(piece[3]);
        }
    }
    out
}

pub fn bbox(paths: &[Sub]) -> Option<[f64; 4]> {
    let mut b = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
    let mut any = false;
    for s in paths {
        for p in s {
            any = true;
            b[0] = b[0].min(p[0]);
            b[1] = b[1].min(p[1]);
            b[2] = b[2].max(p[0]);
            b[3] = b[3].max(p[1]);
        }
    }
    if any { Some(b) } else { None }
}

/// Make two path lists structurally identical (same number of subpaths, same
/// number of curves per subpath) so they can be interpolated pointwise.
pub fn align(a: &[Sub], b: &[Sub]) -> (Vec<Sub>, Vec<Sub>) {
    let mut a: Vec<Sub> = a.iter().filter(|s| !s.is_empty()).cloned().collect();
    let mut b: Vec<Sub> = b.iter().filter(|s| !s.is_empty()).cloned().collect();
    let center = |v: &Vec<Sub>, other: &Vec<Sub>| -> Pt {
        let bb = bbox(v).or_else(|| bbox(other)).unwrap_or([0.0, 0.0, 0.0, 0.0]);
        [(bb[0] + bb[2]) / 2.0, (bb[1] + bb[3]) / 2.0]
    };
    let ca = center(&a, &b);
    let cb = center(&b, &a);
    while a.len() < b.len() {
        a.push(vec![ca]);
    }
    while b.len() < a.len() {
        b.push(vec![cb]);
    }
    for i in 0..a.len() {
        let n = ncurves(&a[i]).max(ncurves(&b[i])).max(1);
        if ncurves(&a[i]) != n {
            a[i] = subdivide(&a[i], n);
        }
        if ncurves(&b[i]) != n {
            b[i] = subdivide(&b[i], n);
        }
    }
    (a, b)
}

/// Pointwise interpolation of aligned paths. `arc` != 0 moves points along
/// circular arcs (manim's path_arc).
pub fn interp_paths(a: &[Sub], b: &[Sub], t: f64, arc: f64) -> Vec<Sub> {
    let mut out = Vec::with_capacity(a.len());
    if arc.abs() < 1e-9 {
        for (sa, sb) in a.iter().zip(b.iter()) {
            out.push(sa.iter().zip(sb.iter()).map(|(p, q)| lerp(*p, *q, t)).collect());
        }
    } else {
        // manim path_along_arc: rotate around the center that makes p->q an arc of `arc` radians
        let half = (arc / 2.0).tan();
        let (s, c) = (arc * t).sin_cos();
        for (sa, sb) in a.iter().zip(b.iter()) {
            out.push(
                sa.iter()
                    .zip(sb.iter())
                    .map(|(p, q)| {
                        let v = [q[0] - p[0], q[1] - p[1]];
                        // center = midpoint + perpendicular * (|v|/2)/tan(arc/2)
                        let mid = [(p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0];
                        let k = if half.abs() < 1e-9 { 0.0 } else { 0.5 / half };
                        let ctr = [mid[0] - v[1] * k, mid[1] + v[0] * k];
                        let d = [p[0] - ctr[0], p[1] - ctr[1]];
                        [ctr[0] + d[0] * c - d[1] * s, ctr[1] + d[0] * s + d[1] * c]
                    })
                    .collect(),
            );
        }
    }
    out
}

/// Arc-length data for partial drawing.
pub struct Lengths {
    pub per_curve: Vec<Vec<f64>>,
    pub total: f64,
}

pub fn lengths(paths: &[Sub]) -> Lengths {
    let mut total = 0.0;
    let per_curve = paths
        .iter()
        .map(|s| {
            (0..ncurves(s))
                .map(|i| {
                    let l = cubic_len(&curve(s, i));
                    total += l;
                    l
                })
                .collect()
        })
        .collect();
    Lengths { per_curve, total }
}

/// The part of `paths` between fractions a0..a1 of total arc length.
pub fn partial(paths: &[Sub], lens: &Lengths, a0: f64, a1: f64) -> Vec<Sub> {
    let a0 = a0.clamp(0.0, 1.0);
    let a1 = a1.clamp(0.0, 1.0);
    if a1 <= a0 || lens.total <= 0.0 {
        return Vec::new();
    }
    if a0 <= 0.0 && a1 >= 1.0 {
        return paths.to_vec();
    }
    let lo = a0 * lens.total;
    let hi = a1 * lens.total;
    let mut out = Vec::new();
    let mut pos = 0.0;
    for (si, s) in paths.iter().enumerate() {
        let mut cur: Sub = Vec::new();
        for ci in 0..ncurves(s) {
            let l = lens.per_curve[si][ci];
            let (c0, c1) = (pos, pos + l);
            pos = c1;
            if c1 <= lo || c0 >= hi || l <= 0.0 {
                continue;
            }
            let t0 = ((lo - c0) / l).clamp(0.0, 1.0);
            let t1 = ((hi - c0) / l).clamp(0.0, 1.0);
            let piece = sub_cubic(curve(s, ci), t0, t1);
            if cur.is_empty() {
                cur.push(piece[0]);
            }
            cur.extend_from_slice(&piece[1..]);
        }
        if cur.len() >= 4 {
            out.push(cur);
        }
        if pos >= hi {
            break;
        }
    }
    out
}

pub fn transform(paths: &[Sub], m: &[f64; 6]) -> Vec<Sub> {
    paths
        .iter()
        .map(|s| {
            s.iter()
                .map(|p| [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]])
                .collect()
        })
        .collect()
}
