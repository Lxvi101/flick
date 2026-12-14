//! Minimal WAV reading + mixing of all clips into one 48 kHz mono track.

use std::path::Path;

pub const RATE: u32 = 48_000;

struct Wav {
    rate: u32,
    samples: Vec<f32>,
}

fn read_wav(p: &Path) -> Option<Wav> {
    let b = std::fs::read(p).ok()?;
    if b.len() < 12 || &b[0..4] != b"RIFF" || &b[8..12] != b"WAVE" {
        return None;
    }
    let (mut fmt, mut ch, mut rate, mut bits) = (1u16, 1u16, 0u32, 16u16);
    let mut i = 12;
    while i + 8 <= b.len() {
        let id = &b[i..i + 4];
        let size = u32::from_le_bytes(b[i + 4..i + 8].try_into().ok()?) as usize;
        let body = &b[i + 8..(i + 8 + size).min(b.len())];
        if id == b"fmt " && body.len() >= 16 {
            fmt = u16::from_le_bytes([body[0], body[1]]);
            ch = u16::from_le_bytes([body[2], body[3]]).max(1);
            rate = u32::from_le_bytes(body[4..8].try_into().ok()?);
            bits = u16::from_le_bytes([body[14], body[15]]);
            if fmt == 0xFFFE && body.len() >= 26 {
                fmt = u16::from_le_bytes([body[24], body[25]]);
            }
        } else if id == b"data" {
            let ch = ch as usize;
            let mut samples = Vec::new();
            match (fmt, bits) {
                (1, 16) => {
                    for f in body.chunks_exact(2 * ch) {
                        let mut acc = 0.0;
                        for c in 0..ch {
                            acc += i16::from_le_bytes([f[2 * c], f[2 * c + 1]]) as f32 / 32768.0;
                        }
                        samples.push(acc / ch as f32);
                    }
                }
                (1, 24) => {
                    for f in body.chunks_exact(3 * ch) {
                        let mut acc = 0.0;
                        for c in 0..ch {
                            let v = i32::from_le_bytes([0, f[3 * c], f[3 * c + 1], f[3 * c + 2]]) >> 8;
                            acc += v as f32 / 8_388_608.0;
                        }
                        samples.push(acc / ch as f32);
                    }
                }
                (3, 32) => {
                    for f in body.chunks_exact(4 * ch) {
                        let mut acc = 0.0;
                        for c in 0..ch {
                            acc += f32::from_le_bytes(f[4 * c..4 * c + 4].try_into().unwrap());
                        }
                        samples.push(acc / ch as f32);
                    }
                }
                _ => return None,
            }
            return Some(Wav { rate, samples });
        }
        i += 8 + size + (size & 1);
    }
    None
}

pub fn wav_duration(p: &Path) -> Option<f64> {
    use std::io::Read;
    let mut f = std::fs::File::open(p).ok()?;
    let mut head = vec![0u8; 4096];
    let n = f.read(&mut head).ok()?;
    head.truncate(n);
    let total = f.metadata().ok()?.len() as usize;
    if head.len() < 12 || &head[0..4] != b"RIFF" {
        return None;
    }
    let (mut ch, mut rate, mut bits) = (1u64, 0u64, 16u64);
    let mut i = 12;
    while i + 8 <= head.len() {
        let id = &head[i..i + 4];
        let size = u32::from_le_bytes(head[i + 4..i + 8].try_into().ok()?) as usize;
        if id == b"fmt " && i + 24 <= head.len() {
            ch = u16::from_le_bytes([head[i + 10], head[i + 11]]) as u64;
            rate = u32::from_le_bytes(head[i + 12..i + 16].try_into().ok()?) as u64;
            bits = u16::from_le_bytes([head[i + 22], head[i + 23]]) as u64;
        } else if id == b"data" {
            let size = size.min(total.saturating_sub(i + 8)) as u64;
            let bps = ch.max(1) * (bits / 8).max(1);
            return if rate > 0 { Some(size as f64 / (rate * bps) as f64) } else { None };
        }
        i += 8 + size + (size & 1);
    }
    None
}

/// Duration of any audio file (WAV natively, others through ffprobe).
pub fn probe_duration(p: &Path) -> Option<f64> {
    if let Some(d) = wav_duration(p) {
        return Some(d);
    }
    let out = std::process::Command::new("ffprobe")
        .args(["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1"])
        .arg(p)
        .output()
        .ok()?;
    String::from_utf8_lossy(&out.stdout).trim().parse().ok()
}

fn decode_any(p: &Path) -> Option<Wav> {
    if let Some(w) = read_wav(p) {
        return Some(w);
    }
    // non-WAV: let ffmpeg decode to f32 mono at RATE
    let out = std::process::Command::new("ffmpeg")
        .args(["-v", "error", "-i"])
        .arg(p)
        .args(["-f", "f32le", "-ac", "1", "-ar", &RATE.to_string(), "-"])
        .output()
        .ok()?;
    let samples = out.stdout.chunks_exact(4).map(|c| f32::from_le_bytes(c.try_into().unwrap())).collect();
    Some(Wav { rate: RATE, samples })
}

/// Mix clips (path, start seconds, gain) into one mono 16-bit WAV of `duration` seconds.
/// Mix clips (path, start time, gain, is_speech) into a mono 48 kHz WAV.
/// Speech clips are loudness-matched (active-speech RMS ≈ -19 dBFS).
pub fn mix_to_wav(clips: &[(String, f64, f64, bool)], duration: f64, out: &Path) -> Result<(), String> {
    let n = (duration * RATE as f64).ceil() as usize + 1;
    let mut buf = vec![0f32; n];
    for (path, t, gain, speech) in clips {
        let Some(w) = decode_any(Path::new(path)) else {
            return Err(format!("cannot decode audio {path}"));
        };
        let mut gain = *gain;
        if *speech {
            let (mut acc, mut cnt) = (0f64, 0usize);
            for &x in &w.samples {
                if x.abs() > 0.01 {
                    acc += (x as f64) * (x as f64);
                    cnt += 1;
                }
            }
            if cnt > 0 {
                let rms = (acc / cnt as f64).sqrt();
                gain *= (0.112 / rms.max(1e-6)).clamp(0.25, 8.0);
            }
        }
        let gain = &gain;
        let start = (t * RATE as f64).round() as i64;
        let step = w.rate as f64 / RATE as f64;
        let len = (w.samples.len() as f64 / step) as usize;
        for i in 0..len {
            let o = start + i as i64;
            if o < 0 || o as usize >= n {
                continue;
            }
            let pos = i as f64 * step;
            let j = pos.floor() as usize;
            let f = (pos - j as f64) as f32;
            let a = w.samples[j];
            let b = *w.samples.get(j + 1).unwrap_or(&a);
            buf[o as usize] += (a + (b - a) * f) * *gain as f32;
        }
    }
    // soft limiter so overlapping clips never clip hard
    let peak = buf.iter().fold(0f32, |m, v| m.max(v.abs()));
    let norm = if peak > 0.98 { 0.98 / peak } else { 1.0 };
    let mut data = Vec::with_capacity(n * 2);
    for v in &buf {
        let s = ((v * norm).clamp(-1.0, 1.0) * 32767.0).round() as i16;
        data.extend_from_slice(&s.to_le_bytes());
    }
    let mut f = Vec::with_capacity(44 + data.len());
    f.extend_from_slice(b"RIFF");
    f.extend_from_slice(&(36 + data.len() as u32).to_le_bytes());
    f.extend_from_slice(b"WAVEfmt ");
    f.extend_from_slice(&16u32.to_le_bytes());
    f.extend_from_slice(&1u16.to_le_bytes());
    f.extend_from_slice(&1u16.to_le_bytes());
    f.extend_from_slice(&RATE.to_le_bytes());
    f.extend_from_slice(&(RATE * 2).to_le_bytes());
    f.extend_from_slice(&2u16.to_le_bytes());
    f.extend_from_slice(&16u16.to_le_bytes());
    f.extend_from_slice(b"data");
    f.extend_from_slice(&(data.len() as u32).to_le_bytes());
    f.extend_from_slice(&data);
    std::fs::write(out, f).map_err(|e| format!("cannot write {}: {e}", out.display()))
}
