//! The scene IR produced by the JS front end. It is a pure description of the
//! timeline: every track (one drawable leaf) is a list of time segments, and
//! the state of any track at any time is a pure function of `t`. That is what
//! lets the renderer draw frames in parallel.

use serde::Deserialize;

#[derive(Deserialize, Debug, Clone)]
pub struct Ir {
    pub w: u32,
    pub h: u32,
    pub fps: f64,
    /// frame height in world units (manim: 8)
    pub fh: f64,
    pub bg: [f32; 4],
    pub duration: f64,
    pub states: Vec<State>,
    pub tracks: Vec<Track>,
    #[serde(default)]
    pub luts: Vec<Vec<f64>>,
    #[serde(default)]
    pub xfs: Vec<Xf>,
    #[serde(default)]
    pub marks: Vec<Mark>,
    #[serde(default)]
    pub owners: Vec<Owner>,
    #[serde(default)]
    pub warnings: Vec<String>,
    #[serde(default)]
    pub audio: Vec<AudioClip>,
}

impl Ir {
    /// Resolve states that reference the binary path buffer.
    pub fn fill_paths(&mut self, buf: &[f32]) {
        for st in &mut self.states {
            if let (Some(mut off), Some(lens)) = (st.po.take(), st.pl.take()) {
                st.p = lens
                    .iter()
                    .map(|&n| {
                        let end = (off + n).min(buf.len());
                        let v: Vec<f64> = buf[off.min(end)..end].iter().map(|&x| x as f64).collect();
                        off = end;
                        v
                    })
                    .collect();
            }
        }
    }
}

#[derive(Deserialize, Debug, Clone)]
pub struct State {
    /// subpaths, each a flat [x0,y0, c1x,c1y,c2x,c2y,x1,y1, ...]
    #[serde(default)]
    pub p: Vec<Vec<f64>>,
    /// offset into the binary path buffer, and subpath lengths (filled into `p`)
    #[serde(default)]
    pub po: Option<usize>,
    #[serde(default)]
    pub pl: Option<Vec<usize>>,
    /// fill rgba (alpha already includes opacity)
    pub f: [f32; 4],
    /// stroke rgba
    pub s: [f32; 4],
    /// stroke width in manim units (px at 1080p ≈ w * 1.35)
    pub w: f32,
    /// optional dash [dash, gap] in world units
    #[serde(default)]
    pub d: Option<[f32; 2]>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct Track {
    #[serde(default)]
    pub z: f64,
    pub o: u64,
    #[serde(default)]
    pub own: u32,
    /// text owner (outermost Text/MathTex ancestor), 0 = not text
    #[serde(default)]
    pub tw: u32,
    pub segs: Vec<Seg>,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(tag = "k")]
pub enum Seg {
    /// constant state
    #[serde(rename = "s")]
    Static { t0: f64, t1: f64, s: u32 },
    /// pointwise morph a -> b
    #[serde(rename = "i")]
    Interp {
        t0: f64,
        t1: f64,
        a: u32,
        b: u32,
        ls: f64,
        le: f64,
        r: u32,
        #[serde(default)]
        arc: f64,
    },
    /// partial drawing: m=0 create, 1 uncreate, 2 passing flash (window wd)
    #[serde(rename = "p")]
    Partial {
        t0: f64,
        t1: f64,
        s: u32,
        ls: f64,
        le: f64,
        r: u32,
        m: u8,
        #[serde(default)]
        wd: f64,
    },
    /// draw border then fill (Write); rev = Unwrite
    #[serde(rename = "w")]
    Write {
        t0: f64,
        t1: f64,
        s: u32,
        ls: f64,
        le: f64,
        r: u32,
        #[serde(default)]
        rev: bool,
    },
    /// state under per-frame affine matrices (Rotate, Wiggle, MoveAlongPath...)
    #[serde(rename = "x")]
    Xform { t0: f64, t1: f64, s: u32, x: u32 },
    /// per-frame states recorded by the JS stepper (updaters)
    #[serde(rename = "f")]
    Frames {
        t0: f64,
        t1: f64,
        f0: i64,
        it: Vec<Option<Vec<f64>>>,
    },
}

impl Seg {
    pub fn t0(&self) -> f64 {
        match self {
            Seg::Static { t0, .. }
            | Seg::Interp { t0, .. }
            | Seg::Partial { t0, .. }
            | Seg::Write { t0, .. }
            | Seg::Xform { t0, .. }
            | Seg::Frames { t0, .. } => *t0,
        }
    }
    pub fn t1(&self) -> f64 {
        match self {
            Seg::Static { t1, .. }
            | Seg::Interp { t1, .. }
            | Seg::Partial { t1, .. }
            | Seg::Write { t1, .. }
            | Seg::Xform { t1, .. }
            | Seg::Frames { t1, .. } => *t1,
        }
    }
}

#[derive(Deserialize, Debug, Clone)]
pub struct Xf {
    pub f0: i64,
    pub m: Vec<[f64; 6]>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct Mark {
    pub t0: f64,
    pub t1: f64,
    pub label: String,
    #[serde(default)]
    pub line: u32,
    /// call site when `line` is inside a helper function (0 = none)
    #[serde(default)]
    pub via: u32,
    #[serde(default)]
    pub kind: String,
}

#[derive(Deserialize, Debug, Clone)]
pub struct Owner {
    pub id: u32,
    pub label: String,
    #[serde(default)]
    pub text: bool,
    #[serde(default)]
    pub nolint: bool,
    #[serde(default)]
    pub line: u32,
    #[serde(default)]
    pub via: u32,
}

#[derive(Deserialize, Debug, Clone)]
pub struct AudioClip {
    pub path: String,
    pub t: f64,
    #[serde(default = "one")]
    pub gain: f64,
    /// "voice" (normalized) or "sound"
    #[serde(default)]
    pub kind: String,
}

fn one() -> f64 {
    1.0
}
