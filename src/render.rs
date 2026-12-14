//! Frame evaluation + rasterization. `Prepared::draw` is a pure function of
//! time, so frames render in parallel.

use crate::geom::{self, Lengths, Sub};
use crate::ir::{Ir, Seg};
use std::borrow::Cow;
use std::sync::OnceLock;
use tiny_skia::{
    Color, FillRule, LineCap, LineJoin, Paint, PathBuilder, Pixmap, Stroke, StrokeDash, Transform,
};

#[derive(Clone, Copy, Debug)]
pub struct Look {
    pub f: [f32; 4],
    pub s: [f32; 4],
    pub w: f32,
    pub d: Option<[f32; 2]>,
}

impl Look {
    fn lerp(&self, o: &Look, t: f64) -> Look {
        let t32 = t as f32;
        let l4 = |a: [f32; 4], b: [f32; 4]| {
            [
                a[0] + (b[0] - a[0]) * t32,
                a[1] + (b[1] - a[1]) * t32,
                a[2] + (b[2] - a[2]) * t32,
                a[3] + (b[3] - a[3]) * t32,
            ]
        };
        Look {
            f: l4(self.f, o.f),
            s: l4(self.s, o.s),
            w: self.w + (o.w - self.w) * t32,
            d: if t < 0.5 { self.d } else { o.d },
        }
    }
    pub fn visible(&self) -> bool {
        self.f[3] > 0.004 || (self.w > 0.0 && self.s[3] > 0.004)
    }
}

pub struct PState {
    pub paths: Vec<Sub>,
    pub look: Look,
    lens: OnceLock<Lengths>,
}

impl PState {
    fn lens(&self) -> &Lengths {
        self.lens.get_or_init(|| geom::lengths(&self.paths))
    }
}

struct FItem {
    s: usize,
    op: u8,
    a: f64,
    b: f64,
}

enum PSeg {
    Static { t0: f64, t1: f64, s: usize },
    Interp { t0: f64, t1: f64, a: Vec<Sub>, b: Vec<Sub>, la: Look, lb: Look, ls: f64, le: f64, r: usize, arc: f64 },
    Partial { t0: f64, t1: f64, s: usize, ls: f64, le: f64, r: usize, m: u8, wd: f64 },
    Write { t0: f64, t1: f64, s: usize, ls: f64, le: f64, r: usize, rev: bool },
    Xform { t0: f64, t1: f64, s: usize, x: usize },
    Frames { t0: f64, t1: f64, f0: i64, it: Vec<Option<FItem>> },
}

impl PSeg {
    fn t0(&self) -> f64 {
        match self {
            PSeg::Static { t0, .. }
            | PSeg::Interp { t0, .. }
            | PSeg::Partial { t0, .. }
            | PSeg::Write { t0, .. }
            | PSeg::Xform { t0, .. }
            | PSeg::Frames { t0, .. } => *t0,
        }
    }
    fn t1(&self) -> f64 {
        match self {
            PSeg::Static { t1, .. }
            | PSeg::Interp { t1, .. }
            | PSeg::Partial { t1, .. }
            | PSeg::Write { t1, .. }
            | PSeg::Xform { t1, .. }
            | PSeg::Frames { t1, .. } => *t1,
        }
    }
}

pub struct PTrack {
    pub own: u32,
    pub tw: u32,
    segs: Vec<PSeg>,
}

impl PTrack {
    fn active(&self, time: f64) -> Option<&PSeg> {
        let index = self.segs.partition_point(|seg| seg.t0() <= time + 1e-9);
        let seg = self.segs.get(index.checked_sub(1)?)?;
        (time < seg.t1() - 1e-9).then_some(seg)
    }
}

pub struct Prepared {
    pub fw: f64,
    pub fh: f64,
    pub fps: f64,
    pub bg: [f32; 4],
    pub states: Vec<PState>,
    pub tracks: Vec<PTrack>,
    luts: Vec<Vec<f64>>,
    xfs: Vec<(i64, Vec<[f64; 6]>)>,
}

pub fn prepare(ir: &Ir) -> Prepared {
    use rayon::prelude::*;
    let states: Vec<PState> = ir
        .states
        .par_iter()
        .map(|s| PState {
            paths: s.p.iter().map(|v| geom::from_flat(v)).filter(|s| !s.is_empty()).collect(),
            look: Look { f: s.f, s: s.s, w: s.w, d: s.d },
            lens: OnceLock::new(),
        })
        .collect();
    let mut order: Vec<usize> = (0..ir.tracks.len()).collect();
    order.sort_by(|&a, &b| {
        let (ta, tb) = (&ir.tracks[a], &ir.tracks[b]);
        ta.z.partial_cmp(&tb.z).unwrap_or(std::cmp::Ordering::Equal).then(ta.o.cmp(&tb.o))
    });
    let nstates = states.len();
    let st = |i: u32| (i as usize).min(nstates.saturating_sub(1));
    let tracks: Vec<PTrack> = order
        .par_iter()
        .map(|&ti| {
            let tr = &ir.tracks[ti];
            let mut segs: Vec<PSeg> = tr
                .segs
                .iter()
                .filter(|s| s.t1() > s.t0())
                .map(|s| match s {
                    Seg::Static { t0, t1, s } => PSeg::Static { t0: *t0, t1: *t1, s: st(*s) },
                    Seg::Interp { t0, t1, a, b, ls, le, r, arc } => {
                        let (sa, sb) = (&states[st(*a)], &states[st(*b)]);
                        let (pa, pb) = geom::align(&sa.paths, &sb.paths);
                        PSeg::Interp {
                            t0: *t0,
                            t1: *t1,
                            a: pa,
                            b: pb,
                            la: sa.look,
                            lb: sb.look,
                            ls: *ls,
                            le: *le,
                            r: *r as usize,
                            arc: *arc,
                        }
                    }
                    Seg::Partial { t0, t1, s, ls, le, r, m, wd } => PSeg::Partial {
                        t0: *t0,
                        t1: *t1,
                        s: st(*s),
                        ls: *ls,
                        le: *le,
                        r: *r as usize,
                        m: *m,
                        wd: *wd,
                    },
                    Seg::Write { t0, t1, s, ls, le, r, rev } => PSeg::Write {
                        t0: *t0,
                        t1: *t1,
                        s: st(*s),
                        ls: *ls,
                        le: *le,
                        r: *r as usize,
                        rev: *rev,
                    },
                    Seg::Xform { t0, t1, s, x } => PSeg::Xform { t0: *t0, t1: *t1, s: st(*s), x: *x as usize },
                    Seg::Frames { t0, t1, f0, it } => PSeg::Frames {
                        t0: *t0,
                        t1: *t1,
                        f0: *f0,
                        it: it
                            .iter()
                            .map(|o| {
                                o.as_ref().and_then(|v| {
                                    let s = *v.first()? as u32;
                                    Some(FItem {
                                        s: st(s),
                                        op: v.get(1).copied().unwrap_or(0.0) as u8,
                                        a: v.get(2).copied().unwrap_or(0.0),
                                        b: v.get(3).copied().unwrap_or(1.0),
                                    })
                                })
                            })
                            .collect(),
                    },
                })
                .collect();
            segs.sort_by(|a, b| a.t0().partial_cmp(&b.t0()).unwrap_or(std::cmp::Ordering::Equal));
            PTrack { own: tr.own, tw: tr.tw, segs }
        })
        .collect();
    let fw = ir.fh * ir.w as f64 / ir.h as f64;
    Prepared {
        fw,
        fh: ir.fh,
        fps: ir.fps,
        bg: ir.bg,
        states,
        tracks,
        luts: ir.luts.clone(),
        xfs: ir.xfs.iter().map(|x| (x.f0, x.m.clone())).collect(),
    }
}

#[inline]
fn local_alpha(t: f64, ls: f64, le: f64) -> f64 {
    if le <= ls {
        return if t >= le { 1.0 } else { 0.0 };
    }
    ((t - ls) / (le - ls)).clamp(0.0, 1.0)
}

pub type Drawn<'a> = (Cow<'a, [Sub]>, Look);

impl Prepared {
    fn rate(&self, r: usize, x: f64) -> f64 {
        let Some(l) = self.luts.get(r) else { return x };
        if l.len() < 2 {
            return x;
        }
        let n = (l.len() - 1) as f64;
        let p = x.clamp(0.0, 1.0) * n;
        let i = (p.floor() as usize).min(l.len() - 2);
        let f = p - i as f64;
        l[i] + (l[i + 1] - l[i]) * f
    }

    fn partial_of<'a>(&'a self, s: &'a PState, a0: f64, a1: f64) -> Cow<'a, [Sub]> {
        if a0 <= 0.0 && a1 >= 1.0 {
            Cow::Borrowed(&s.paths)
        } else {
            Cow::Owned(geom::partial(&s.paths, s.lens(), a0, a1))
        }
    }

    fn write_of<'a>(&'a self, s: &'a PState, a: f64) -> Drawn<'a> {
        let lk = s.look;
        let oc = if lk.w > 0.0 && lk.s[3] > 0.0 { lk.s } else { lk.f };
        let outline = Look { f: [lk.f[0], lk.f[1], lk.f[2], 0.0], s: [oc[0], oc[1], oc[2], oc[3].max(0.0)], w: 2.0, d: None };
        if a < 0.5 {
            (self.partial_of(s, 0.0, a * 2.0), outline)
        } else {
            (Cow::Borrowed(&s.paths), outline.lerp(&lk, a * 2.0 - 1.0))
        }
    }

    fn op_of<'a>(&'a self, s: &'a PState, op: u8, a: f64, b: f64) -> Drawn<'a> {
        match op {
            1 => (self.partial_of(s, a, b), s.look),
            2 => self.write_of(s, a),
            3 => self.write_of(s, 1.0 - a),
            _ => (Cow::Borrowed(&s.paths), s.look),
        }
    }

    pub fn unchanged(&self, previous: f64, time: f64) -> bool {
        self.tracks.iter().all(|track| match track.active(time) {
            None => track.active(previous).is_none(),
            Some(PSeg::Static { s: current, .. }) => {
                matches!(track.active(previous), Some(PSeg::Static { s: prior, .. }) if prior == current)
            }
            _ => false,
        })
    }

    /// State of one track at time t (frame = nearest frame index, for
    /// frame-sampled segments).
    pub fn eval<'a>(&'a self, tr: &'a PTrack, t: f64) -> Option<Drawn<'a>> {
        let seg = tr.active(t)?;
        let frame = (t * self.fps + 1e-6).floor() as i64;
        Some(match seg {
            PSeg::Static { s, .. } => {
                let s = &self.states[*s];
                (Cow::Borrowed(&s.paths[..]), s.look)
            }
            PSeg::Interp { a, b, la, lb, ls, le, r, arc, .. } => {
                let al = self.rate(*r, local_alpha(t, *ls, *le));
                if al <= 0.0 && *arc == 0.0 {
                    (Cow::Borrowed(&a[..]), *la)
                } else if al >= 1.0 && *arc == 0.0 {
                    (Cow::Borrowed(&b[..]), *lb)
                } else {
                    (Cow::Owned(geom::interp_paths(a, b, al, *arc)), la.lerp(lb, al))
                }
            }
            PSeg::Partial { s, ls, le, r, m, wd, .. } => {
                let al = self.rate(*r, local_alpha(t, *ls, *le));
                let s = &self.states[*s];
                let (a0, a1) = match m {
                    0 => (0.0, al),
                    1 => (0.0, 1.0 - al),
                    _ => {
                        let up = al * (1.0 + wd);
                        (up - wd, up)
                    }
                };
                (self.partial_of(s, a0, a1), s.look)
            }
            PSeg::Write { s, ls, le, r, rev, .. } => {
                let mut al = self.rate(*r, local_alpha(t, *ls, *le));
                if *rev {
                    al = 1.0 - al;
                }
                self.write_of(&self.states[*s], al)
            }
            PSeg::Xform { s, x, .. } => {
                let s = &self.states[*s];
                match self.xfs.get(*x) {
                    Some((f0, ms)) if !ms.is_empty() => {
                        let i = (frame - f0).clamp(0, ms.len() as i64 - 1) as usize;
                        (Cow::Owned(geom::transform(&s.paths, &ms[i])), s.look)
                    }
                    _ => (Cow::Borrowed(&s.paths[..]), s.look),
                }
            }
            PSeg::Frames { f0, it, .. } => {
                if it.is_empty() {
                    return None;
                }
                let i = (frame - f0).clamp(0, it.len() as i64 - 1) as usize;
                let item = it[i].as_ref()?;
                self.op_of(&self.states[item.s], item.op, item.a, item.b)
            }
        })
    }

    /// Render the frame at time t into a pixmap of the given size.
    pub fn draw(&self, t: f64, pm: &mut Pixmap) {
        let ppu = pm.height() as f64 / self.fh;
        let bg = self.bg;
        pm.fill(Color::from_rgba(bg[0], bg[1], bg[2], bg[3]).unwrap_or(Color::BLACK));
        for tr in &self.tracks {
            if let Some((paths, look)) = self.eval(tr, t) {
                draw_paths(pm, &paths, &look, ppu, self.fw, self.fh);
            }
        }
    }

    /// Bounding boxes (world units) of every visible owner at time t.
    /// Visible bounding box per owner (`text`: per text owner) at time t.
    pub fn owner_boxes(&self, t: f64, text: bool) -> Vec<(u32, [f64; 4])> {
        let mut map: std::collections::BTreeMap<u32, [f64; 4]> = Default::default();
        for tr in &self.tracks {
            let key = if text { tr.tw } else { tr.own };
            if text && key == 0 {
                continue;
            }
            if let Some((paths, look)) = self.eval(tr, t) {
                if !look.visible() {
                    continue;
                }
                if let Some(b) = geom::bbox(&paths) {
                    let e = map.entry(key).or_insert(b);
                    e[0] = e[0].min(b[0]);
                    e[1] = e[1].min(b[1]);
                    e[2] = e[2].max(b[2]);
                    e[3] = e[3].max(b[3]);
                }
            }
        }
        map.into_iter().collect()
    }
}

fn color(c: [f32; 4]) -> Option<Color> {
    if c[3] <= 0.002 {
        return None;
    }
    Color::from_rgba(c[0].clamp(0.0, 1.0), c[1].clamp(0.0, 1.0), c[2].clamp(0.0, 1.0), c[3].clamp(0.0, 1.0))
}

pub fn draw_paths(pm: &mut Pixmap, paths: &[Sub], look: &Look, ppu: f64, fw: f64, fh: f64) {
    let fillc = color(look.f);
    let strokec = if look.w > 0.0 { color(look.s) } else { None };
    if fillc.is_none() && strokec.is_none() {
        return;
    }
    let ox = fw / 2.0;
    let oy = fh / 2.0;
    let tx = |p: &[f64; 2]| -> (f32, f32) { (((p[0] + ox) * ppu) as f32, ((oy - p[1]) * ppu) as f32) };
    let mut pb = PathBuilder::new();
    let (mut minx, mut miny, mut maxx, mut maxy) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
    for s in paths {
        let n = geom::ncurves(s);
        if n == 0 {
            continue;
        }
        // skip degenerate (point-like) subpaths: round caps would draw a stray dot
        let (mut a0, mut a1, mut b0, mut b1) = (f64::MAX, f64::MIN, f64::MAX, f64::MIN);
        for p in s.iter() {
            a0 = a0.min(p[0]);
            a1 = a1.max(p[0]);
            b0 = b0.min(p[1]);
            b1 = b1.max(p[1]);
        }
        if (a1 - a0) * ppu < 0.05 && (b1 - b0) * ppu < 0.05 {
            continue;
        }
        let (x0, y0) = tx(&s[0]);
        pb.move_to(x0, y0);
        for i in 0..n {
            let (ax, ay) = tx(&s[3 * i + 1]);
            let (bx, by) = tx(&s[3 * i + 2]);
            let (cx, cy) = tx(&s[3 * i + 3]);
            minx = minx.min(ax.min(bx).min(cx));
            maxx = maxx.max(ax.max(bx).max(cx));
            miny = miny.min(ay.min(by).min(cy));
            maxy = maxy.max(ay.max(by).max(cy));
            pb.cubic_to(ax, ay, bx, by, cx, cy);
        }
        minx = minx.min(x0);
        maxx = maxx.max(x0);
        miny = miny.min(y0);
        maxy = maxy.max(y0);
        let last = s[s.len() - 1];
        if n >= 2 && (last[0] - s[0][0]).abs() < 1e-7 && (last[1] - s[0][1]).abs() < 1e-7 {
            pb.close();
        }
    }
    let sw_px = (look.w as f64 * 0.01 * ppu) as f32;
    let pad = sw_px + 2.0;
    if maxx + pad < 0.0 || minx - pad > pm.width() as f32 || maxy + pad < 0.0 || miny - pad > pm.height() as f32 {
        return;
    }
    let Some(path) = pb.finish() else { return };
    let mut paint = Paint::default();
    paint.anti_alias = true;
    if let Some(c) = fillc {
        paint.set_color(c);
        pm.fill_path(&path, &paint, FillRule::Winding, Transform::identity(), None);
    }
    if let Some(c) = strokec {
        paint.set_color(c);
        let mut stroke = Stroke { width: sw_px.max(0.01), line_cap: LineCap::Round, line_join: LineJoin::Round, ..Default::default() };
        if let Some([d, g]) = look.d {
            let (d, g) = ((d as f64 * ppu) as f32, (g as f64 * ppu) as f32);
            if d > 0.0 && g > 0.0 {
                stroke.dash = StrokeDash::new(vec![d, g], 0.0);
                stroke.line_cap = LineCap::Butt;
            }
        }
        pm.stroke_path(&path, &paint, &stroke, Transform::identity(), None);
    }
}
