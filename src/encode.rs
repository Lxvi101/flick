//! Parallel frame rendering, video encoding (ffmpeg pipe) and storyboards.

use crate::render::{Look, Prepared, draw_paths};
use rayon::prelude::*;
use std::cell::RefCell;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};
use tiny_skia::{Pixmap, PixmapPaint, Transform};

thread_local! {
    static PM: RefCell<Option<Pixmap>> = const { RefCell::new(None) };
}

fn with_pixmap<R>(w: u32, h: u32, f: impl FnOnce(&mut Pixmap) -> R) -> R {
    PM.with(|c| {
        let mut slot = c.borrow_mut();
        if slot.as_ref().map(|p| p.width() != w || p.height() != h).unwrap_or(true) {
            *slot = Pixmap::new(w, h);
        }
        f(slot.as_mut().unwrap())
    })
}

/// RGBA (opaque) -> planar YUV 4:2:0, BT.709 limited range (16.16 fixed point,
/// two rows per pass).
fn rgba_to_yuv420(px: &[u8], w: usize, h: usize, out: &mut Vec<u8>) {
    let (cw, ch) = (w / 2, h / 2);
    out.resize(w * h + 2 * cw * ch, 0);
    let (y_plane, uv) = out.split_at_mut(w * h);
    let (u_plane, v_plane) = uv.split_at_mut(cw * ch);
    #[inline(always)]
    fn luma(r: i32, g: i32, b: i32) -> u8 {
        ((11967 * r + 40254 * g + 4064 * b + (16 << 16) + 32768) >> 16) as u8
    }
    fn chroma(sr: i32, sg: i32, sb: i32) -> (u8, u8) {
        let blue = ((-1649 * sr - 5547 * sg + 7196 * sb + (128 << 16) + 32768) >> 16).clamp(0, 255);
        let red = ((7196 * sr - 6536 * sg - 660 * sb + (128 << 16) + 32768) >> 16).clamp(0, 255);
        (blue as u8, red as u8)
    }
    const BLOCK: usize = 64;
    let pixel: [u8; 4] = px[..4].try_into().unwrap();
    let solid = [pixel; BLOCK];
    let [red, green, blue, _] = pixel.map(i32::from);
    let flat_y = luma(red, green, blue);
    let (flat_u, flat_v) = chroma(4 * red, 4 * green, 4 * blue);
    for cy in 0..ch {
        let r0 = &px[(2 * cy) * w * 4..(2 * cy + 1) * w * 4];
        let r1 = &px[(2 * cy + 1) * w * 4..(2 * cy + 2) * w * 4];
        let (y0, y1) = y_plane[(2 * cy) * w..(2 * cy + 2) * w].split_at_mut(w);
        let urow = &mut u_plane[cy * cw..(cy + 1) * cw];
        let vrow = &mut v_plane[cy * cw..(cy + 1) * cw];
        let mut cx = 0;
        while cx < cw {
            let offset = cx * 8;
            if cx % (BLOCK / 2) == 0 && cx + BLOCK / 2 <= cw
                && &r0[offset..offset + BLOCK * 4] == solid.as_flattened()
                && &r1[offset..offset + BLOCK * 4] == solid.as_flattened()
            {
                y0[2 * cx..2 * cx + BLOCK].fill(flat_y);
                y1[2 * cx..2 * cx + BLOCK].fill(flat_y);
                urow[cx..cx + BLOCK / 2].fill(flat_u);
                vrow[cx..cx + BLOCK / 2].fill(flat_v);
                cx += BLOCK / 2;
                continue;
            }
            let (a, b) = r0[offset..offset + 8].split_at(4);
            let (c, d) = r1[offset..offset + 8].split_at(4);
            y0[2 * cx] = luma(a[0] as i32, a[1] as i32, a[2] as i32);
            y0[2 * cx + 1] = luma(b[0] as i32, b[1] as i32, b[2] as i32);
            y1[2 * cx] = luma(c[0] as i32, c[1] as i32, c[2] as i32);
            y1[2 * cx + 1] = luma(d[0] as i32, d[1] as i32, d[2] as i32);
            let sr = a[0] as i32 + b[0] as i32 + c[0] as i32 + d[0] as i32;
            let sg = a[1] as i32 + b[1] as i32 + c[1] as i32 + d[1] as i32;
            let sb = a[2] as i32 + b[2] as i32 + c[2] as i32 + d[2] as i32;
            (urow[cx], vrow[cx]) = chroma(sr, sg, sb);
            cx += 1;
        }
    }
}

pub struct VideoStats {
    pub frames: usize,
    pub render_s: f64,
}

pub fn render_video(
    prep: &Prepared,
    out: &Path,
    w: u32,
    h: u32,
    frames: std::ops::Range<i64>,
    audio: Option<&Path>,
    draft: bool,
) -> Result<VideoStats, String> {
    let ext = out.extension().and_then(|e| e.to_str()).unwrap_or("mp4").to_ascii_lowercase();
    let gif = ext == "gif";
    let fps = prep.fps;
    let mut args: Vec<String> = vec!["-hide_banner".into(), "-loglevel".into(), "error".into(), "-y".into()];
    args.extend(["-f", "rawvideo", "-pix_fmt", if gif { "rgba" } else { "yuv420p" }].map(String::from));
    args.extend(["-s".into(), format!("{w}x{h}"), "-r".into(), format!("{fps}"), "-i".into(), "-".into()]);
    if let (Some(a), false) = (audio, gif) {
        args.extend(["-i".into(), a.to_string_lossy().to_string()]);
    }
    if gif {
        let gw = w.min(960);
        args.extend([
            "-vf".into(),
            format!("fps={},scale={gw}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4", fps.min(20.0)),
        ]);
    } else {
        let codec = match ext.as_str() {
            "webm" => vec!["-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "32", "-row-mt", "1", "-deadline", "realtime", "-cpu-used", "8"],
            "mov" => vec!["-c:v", "libx264", "-preset", "veryfast", "-crf", "16"],
            _ => vec!["-c:v", "libx264", "-preset", if draft { "ultrafast" } else { "veryfast" }, "-crf", if draft { "26" } else { "18" }, "-tune", "animation"],
        };
        args.extend(codec.into_iter().map(String::from));
        args.extend(["-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"].map(String::from));
        if audio.is_some() {
            let ac = if ext == "webm" { "libopus" } else { "aac" };
            args.extend(["-map", "0:v", "-map", "1:a", "-c:a", ac, "-b:a", "160k"].map(String::from));
        }
        if ext == "mp4" || ext == "mov" {
            args.extend(["-movflags", "+faststart"].map(String::from));
        }
    }
    args.push(out.to_string_lossy().to_string());
    let mut child = Command::new("ffmpeg")
        .args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("cannot run ffmpeg ({e}). Install ffmpeg or use --frames DIR / a .png output."))?;
    let mut stdin = child.stdin.take().unwrap();
    let batch = rayon::current_num_threads();
    let (tx, rx) = std::sync::mpsc::sync_channel::<(Vec<u8>, usize)>(batch);
    let (recycle, pool) = std::sync::mpsc::channel();
    let writer = std::thread::spawn(move || -> std::io::Result<()> {
        for (buf, copies) in rx {
            for _ in 0..copies {
                stdin.write_all(&buf)?;
            }
            let _ = recycle.send(buf);
        }
        stdin.flush()
    });
    let t0 = std::time::Instant::now();
    let n = (frames.end - frames.start).max(0) as usize;
    let mut k = frames.start;
    let mut send_err = false;
    // machine-readable progress for programs that run flick (see server/)
    let progress = std::env::var_os("FLICK_PROGRESS").is_some();
    let mut percent = 0;
    while k < frames.end && !send_err {
        let kend = (k + batch as i64).min(frames.end);
        let mut runs: Vec<(i64, usize, Vec<u8>)> = Vec::with_capacity(batch);
        for frame in k..kend {
            if frame > k && prep.unchanged((frame - 1) as f64 / fps, frame as f64 / fps) {
                runs.last_mut().unwrap().1 += 1;
            } else {
                runs.push((frame, 1, pool.try_recv().unwrap_or_default()));
            }
        }
        runs.par_iter_mut().for_each(|(frame, _, buf)| {
            with_pixmap(w, h, |pm| {
                prep.draw(*frame as f64 / fps, pm);
                if gif {
                    buf.clear();
                    buf.extend_from_slice(pm.data());
                } else {
                    rgba_to_yuv420(pm.data(), w as usize, h as usize, buf);
                }
            });
        });
        for (_, buf_count, buf) in runs {
            if tx.send((buf, buf_count)).is_err() {
                send_err = true;
                break;
            }
        }
        k = kend;
        let now = 100 * (k - frames.start) / (n as i64).max(1);
        if progress && now > percent {
            percent = now;
            eprintln!("  frames: {percent}%");
        }
    }
    drop(tx);
    let wres = writer.join().unwrap_or(Ok(()));
    let render_s = t0.elapsed().as_secs_f64();
    let outp = child.wait_with_output().map_err(|e| e.to_string())?;
    if !outp.status.success() || wres.is_err() {
        return Err(format!("ffmpeg failed: {}", String::from_utf8_lossy(&outp.stderr).trim()));
    }
    Ok(VideoStats { frames: n, render_s })
}

pub fn render_png(prep: &Prepared, t: f64, w: u32, h: u32, out: &Path) -> Result<(), String> {
    let mut pm = Pixmap::new(w, h).ok_or("bad size")?;
    prep.draw(t, &mut pm);
    pm.save_png(out).map_err(|e| format!("cannot write {}: {e}", out.display()))
}

pub fn render_frames_dir(prep: &Prepared, dir: &Path, w: u32, h: u32, frames: std::ops::Range<i64>) -> Result<usize, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let fps = prep.fps;
    let res: Result<Vec<()>, String> = (frames.start..frames.end)
        .into_par_iter()
        .map(|f| {
            let mut pm = Pixmap::new(w, h).ok_or("bad size")?;
            prep.draw(f as f64 / fps, &mut pm);
            pm.save_png(dir.join(format!("frame_{f:05}.png"))).map_err(|e| e.to_string())
        })
        .collect();
    res.map(|v| v.len())
}

/// A grid of frames with labels: the storyboard an agent can read in one look.
/// tiles: (time to render, time to print, label)
pub fn contact_sheet(prep: &Prepared, tiles: &[(f64, f64, String)], aspect: f64, tile_w: u32, cols: usize, out: &Path) -> Result<(), String> {
    if tiles.is_empty() {
        return Err("no frames".into());
    }
    let tw = tile_w;
    let th = ((tw as f64 / aspect).round() as u32).max(2);
    let cols = cols.clamp(1, tiles.len());
    let rows = tiles.len().div_ceil(cols);
    let (gap, band) = (6u32, 24u32);
    let sw = cols as u32 * tw + (cols as u32 + 1) * gap;
    let sh = rows as u32 * (th + band) + (rows as u32 + 1) * gap;
    let imgs: Vec<Pixmap> = tiles
        .par_iter()
        .map(|(t, _, _)| {
            let mut pm = Pixmap::new(tw, th).unwrap();
            prep.draw(*t, &mut pm);
            pm
        })
        .collect();
    let mut sheet = Pixmap::new(sw, sh).ok_or("sheet too large")?;
    sheet.fill(tiny_skia::Color::from_rgba8(24, 24, 27, 255));
    let label_look = Look { f: [0.86, 0.86, 0.88, 1.0], s: [0.0; 4], w: 0.0, d: None };
    let dim_look = Look { f: [0.55, 0.62, 0.95, 1.0], s: [0.0; 4], w: 0.0, d: None };
    for (i, (img, (_, t, label))) in imgs.iter().zip(tiles).enumerate() {
        let (c, r) = ((i % cols) as u32, (i / cols) as u32);
        let x = gap + c * (tw + gap);
        let y = gap + r * (th + band + gap);
        sheet.draw_pixmap(x as i32, y as i32, img.as_ref(), &PixmapPaint::default(), Transform::identity(), None);
        let head = format!("#{}  {:.2}s", i + 1, t);
        let (hp, hw) = crate::text::label_paths(&head, 13.0, x as f64 + 2.0, (y + th + 17) as f64, 600.0);
        draw_paths(&mut sheet, &hp, &dim_look, 1.0, 0.0, 0.0);
        let max_chars = ((tw as f64 - hw - 12.0) / 6.6).max(4.0) as usize;
        let mut lab = label.clone();
        if lab.chars().count() > max_chars {
            lab = format!("{}…", lab.chars().take(max_chars.saturating_sub(1)).collect::<String>());
        }
        let (lp, _) = crate::text::label_paths(&lab, 13.0, x as f64 + hw + 10.0, (y + th + 17) as f64, 400.0);
        draw_paths(&mut sheet, &lp, &label_look, 1.0, 0.0, 0.0);
    }
    sheet.save_png(out).map_err(|e| format!("cannot write {}: {e}", out.display()))
}

/// FLICK_PROFILE=1: time the pipeline stages without ffmpeg.
pub fn profile(prep: &Prepared, w: u32, h: u32, frames: std::ops::Range<i64>) {
    let fps = prep.fps;
    let n = (frames.end - frames.start) as f64;
    let t0 = std::time::Instant::now();
    let _: Vec<()> = (frames.clone()).into_par_iter().map(|f| with_pixmap(w, h, |pm| prep.draw(f as f64 / fps, pm))).collect();
    let draw = t0.elapsed().as_secs_f64();
    let t1 = std::time::Instant::now();
    let _: Vec<usize> = (frames.clone())
        .into_par_iter()
        .map(|f| {
            with_pixmap(w, h, |pm| {
                prep.draw(f as f64 / fps, pm);
                let mut v = Vec::new();
                rgba_to_yuv420(pm.data(), w as usize, h as usize, &mut v);
                v.len()
            })
        })
        .collect();
    let both = t1.elapsed().as_secs_f64();
    let t2 = std::time::Instant::now();
    let _: Vec<()> = (frames.clone()).into_par_iter().map(|_| with_pixmap(w, h, |pm| pm.fill(tiny_skia::Color::BLACK))).collect();
    let fill = t2.elapsed().as_secs_f64();
    eprintln!("profile: {n} frames | draw {:.0} fps ({:.2}s) | draw+yuv {:.0} fps ({:.2}s) | clear-only {:.0} fps", n / draw, draw, n / both, both, n / fill);
}
