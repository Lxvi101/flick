"""Scenes, previews and the render queue.

Two lanes keep the machine calm: previews (a fraction of a second) share a small
semaphore, full renders run strictly one after another. The queue lives in SQLite,
so a restart picks up where it stopped.
"""

import asyncio
import contextlib
import json
import os
import re
import resource
import secrets
import shutil
import signal
import sqlite3
import time
from pathlib import Path

FLICK = os.environ.get("FLICK_BIN", "flick")
RENDER_THREADS = os.environ.get("FLICK_RENDER_THREADS", "3")
MAX_QUEUE = int(os.environ.get("FLICK_MAX_QUEUE", "20"))
MAX_SECONDS = float(os.environ.get("FLICK_MAX_VIDEO_SECONDS", "600"))
RENDER_TIMEOUT = int(os.environ.get("FLICK_RENDER_TIMEOUT", "1800"))
KEEP_DAYS = float(os.environ.get("FLICK_KEEP_DAYS", "30"))
MAX_STORAGE = float(os.environ.get("FLICK_MAX_STORAGE_GB", "10")) * 1e9
MAX_SCRIPT = 200_000
MAX_PIXELS = 1920 * 1920
MAX_FPS = 60
PREVIEW_LANES = 2
MAX_PREVIEWS_WAITING = 12

HEADER = re.compile(r"^flick: .* — ([\d.]+)s, (\d+) animation step\(s\), (\d+)x(\d+) @ ([\d.]+)fps$", re.M)
ID = re.compile(r"^[A-Za-z0-9_-]{22}$")


class UserError(Exception):
    """Something the caller can fix; the text goes back to the model."""


def _limits():
    # niced, first to go if memory runs out, and never able to fill the disk
    os.nice(10)
    resource.setrlimit(resource.RLIMIT_FSIZE, (2_000_000_000, 2_000_000_000))
    with contextlib.suppress(OSError):
        Path("/proc/self/oom_score_adj").write_text("900")


class Studio:
    def __init__(self, db: sqlite3.Connection, data: Path):
        self.db, self.data = db, data
        self.scenes, self.renders, self.cache = data / "scenes", data / "renders", data / "cache"
        for d in (self.scenes, self.renders, self.cache):
            d.mkdir(parents=True, exist_ok=True)
        db.executescript("""
            CREATE TABLE IF NOT EXISTS renders (id TEXT PRIMARY KEY, scene TEXT NOT NULL, title TEXT NOT NULL, args TEXT NOT NULL,
                status TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', percent INTEGER NOT NULL DEFAULT 0, log TEXT NOT NULL DEFAULT '',
                seconds REAL NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL, finished REAL);
        """)
        # a render cut off by a restart goes back in line, but not forever
        db.execute("UPDATE renders SET status='failed', detail='The server restarted twice during this render', finished=? WHERE status='running' AND attempts>=2", (time.time(),))
        db.execute("UPDATE renders SET status='queued', detail='', percent=0 WHERE status='running'")
        self.preview_lane = asyncio.Semaphore(PREVIEW_LANES)
        self.previews_waiting = 0
        self.wake = asyncio.Event()
        self.changed = asyncio.Condition()
        self.current: tuple[str, asyncio.subprocess.Process] | None = None

    # ---- running flick ----
    def _env(self, threads: str) -> dict[str, str]:
        # built from scratch: the scene must never see the server's secrets
        env = {k: v for k, v in os.environ.items() if k in ("PATH", "LANG", "HF_HOME", "HF_HUB_OFFLINE", "FLICK_TTS_CMD")}
        return env | {
            "HOME": str(self.cache), "FLICK_CACHE": str(self.cache), "FLICK_SANDBOX": "1", "FLICK_PROGRESS": "1",
            "FLICK_SCRIPT_TIMEOUT": "20", "FLICK_SCRIPT_MEMORY_MB": "512", "FLICK_TTS_WORKERS": "1", "RAYON_NUM_THREADS": threads,
        }

    async def _spawn(self, args: list[str], cwd: Path, threads: str) -> asyncio.subprocess.Process:
        return await asyncio.create_subprocess_exec(
            FLICK, *args, cwd=cwd, env=self._env(threads), stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE, start_new_session=True, preexec_fn=_limits, limit=1 << 20)

    @staticmethod
    def _kill(proc: asyncio.subprocess.Process):
        with contextlib.suppress(ProcessLookupError, PermissionError):  # already gone (macOS says EPERM)
            os.killpg(proc.pid, signal.SIGKILL)  # flick plus its ffmpeg and speech workers

    async def _quick(self, args: list[str], cwd: Path) -> str:
        """check/sheet/frame: short, a few at a time. Returns flick's report."""
        if self.previews_waiting >= MAX_PREVIEWS_WAITING:
            raise UserError("The server is busy with other previews. Try again in a few seconds.")
        self.previews_waiting += 1
        try:
            async with self.preview_lane:
                proc = await self._spawn(args, cwd, "2")
                try:
                    out, err = await asyncio.wait_for(proc.communicate(), 45)
                except TimeoutError:
                    raise UserError("The scene took longer than 45 s to evaluate. Look for endless loops or very heavy geometry.") from None
                finally:
                    self._kill(proc)
        finally:
            self.previews_waiting -= 1
        text, err_text = out.decode(errors="replace").strip(), err.decode(errors="replace").strip()
        if proc.returncode:
            raise UserError((err_text or f"flick stopped unexpectedly (exit {proc.returncode})")[:8000])
        logs = "\n".join(l for l in err_text.splitlines() if not l.startswith("  frames:"))
        return text + (f"\nconsole output:\n{logs[:3000]}" if logs else "")

    # ---- scenes ----
    def script(self, scene: str) -> str:
        path = self.scenes / scene / "scene.js"
        if not ID.match(scene) or not path.is_file():
            raise UserError(f"No scene with id {scene!r}. Send the full script instead.")
        return path.read_text()

    def save_scene(self, script: str | None, scene: str | None, edits: list[tuple[str, str]]) -> str:
        """Every version is its own scene, so older previews and renders stay valid."""
        if script is None:
            if scene is None:
                raise UserError("Pass either `script` or `scene_id`.")
            script = self.script(scene)
            if not edits:
                return scene
        for find, replace in edits:
            if (n := script.count(find) if find else 0) != 1:
                raise UserError(f"Edit not applied: `find` must match exactly once, but it matches {n} times:\n{find[:300]}")
            script = script.replace(find, replace)
        if len(script) > MAX_SCRIPT:
            raise UserError(f"The script is too long ({len(script)} characters, the limit is {MAX_SCRIPT}).")
        scene = secrets.token_urlsafe(16)
        (self.scenes / scene).mkdir()
        (self.scenes / scene / "scene.js").write_text(script)
        return scene

    async def check(self, scene: str, args: list[str]) -> tuple[str, dict]:
        """Run the script without drawing, and refuse scenes that would be too much work."""
        report = await self._quick(["check", "scene.js", *args], self.scenes / scene)
        m = HEADER.search(report)
        if not m:
            raise UserError("The scene has no usable size or duration. Check its config({...}).")
        seconds, steps, w, h, fps = float(m[1]), int(m[2]), int(m[3]), int(m[4]), float(m[5])
        if seconds > MAX_SECONDS:
            raise UserError(f"The scene is {seconds:.0f} s long; this server renders up to {MAX_SECONDS:.0f} s. Split it into parts.")
        if not (64 <= w <= 4096 and 64 <= h <= 4096 and w * h <= MAX_PIXELS and 1 <= fps <= MAX_FPS):
            raise UserError(f"{w}x{h} at {fps:g} fps is not supported here. Use up to 1920x1080 (or vertical/square) and {MAX_FPS} fps.")
        return report, {"seconds": seconds, "steps": steps, "width": w, "height": h}

    async def picture(self, scene: str, args: list[str], times: list[float]) -> Path:
        """Storyboard, or exact frames when times are given, as a JPEG the model can look at."""
        d = self.scenes / scene
        name = secrets.token_urlsafe(16)
        png, jpg = d / f"{name}.png", d / f"{name}.jpg"
        cmd = ["frame", "scene.js", "-t", ",".join(f"{t:.3f}" for t in times)] if times else ["sheet", "scene.js"]
        await self._quick([*cmd, *args, "-o", png.name], d)

        def convert():
            from PIL import Image
            with Image.open(png) as im:
                im = im.convert("RGB")
                im.thumbnail((2000, 4000))
                im.save(jpg, quality=86, optimize=True)
            png.unlink()
        await asyncio.to_thread(convert)
        return jpg

    # ---- render queue ----
    def submit(self, scene: str, title: str, args: list[str], seconds: float) -> str:
        packed = json.dumps(args)
        # the same request again (retries, double clicks) joins the existing render
        row = self.db.execute("SELECT id FROM renders WHERE scene=? AND args=? AND status IN ('queued','running','done')", (scene, packed)).fetchone()
        if row:
            return row[0]
        if self.db.execute("SELECT count(*) FROM renders WHERE status='queued'").fetchone()[0] >= MAX_QUEUE:
            raise UserError(f"The render queue is full ({MAX_QUEUE} waiting). Wait for some to finish or cancel one.")
        rid = secrets.token_urlsafe(16)
        d = self.renders / rid
        d.mkdir()
        shutil.copyfile(self.scenes / scene / "scene.js", d / "scene.js")
        self.db.execute("INSERT INTO renders (id, scene, title, args, status, seconds, created) VALUES (?,?,?,?,'queued',?,?)",
                        (rid, scene, title, packed, seconds, time.time()))
        self.wake.set()
        return rid

    def get(self, rid: str) -> dict:
        self.db.row_factory = sqlite3.Row
        try:
            row = self.db.execute("SELECT rowid AS n, * FROM renders WHERE id=?", (rid,)).fetchone()
        finally:
            self.db.row_factory = None
        if not row:
            raise UserError(f"No render with id {rid!r} (renders are deleted after {KEEP_DAYS:g} days).")
        job = dict(row)
        job["ahead"] = 0
        if job["status"] == "queued":
            job["ahead"] = self.db.execute("SELECT count(*) FROM renders WHERE status='running' OR (status='queued' AND rowid<?)", (job["n"],)).fetchone()[0]
        return job

    def recent(self, limit: int) -> list[dict]:
        return [self.get(r[0]) for r in self.db.execute("SELECT id FROM renders ORDER BY created DESC LIMIT ?", (limit,)).fetchall()]

    def counts(self) -> dict[str, int]:
        return dict(self.db.execute("SELECT status, count(*) FROM renders WHERE status IN ('queued','running') GROUP BY status").fetchall())

    async def _update(self, rid: str, **fields):
        self.db.execute(f"UPDATE renders SET {','.join(f'{k}=?' for k in fields)} WHERE id=?", (*fields.values(), rid))
        async with self.changed:
            self.changed.notify_all()

    async def wait(self, rid: str, seconds: float) -> dict:
        with contextlib.suppress(TimeoutError):
            async with asyncio.timeout(seconds):
                async with self.changed:
                    await self.changed.wait_for(lambda: self.get(rid)["status"] not in ("queued", "running"))
        return self.get(rid)

    async def cancel(self, rid: str) -> dict:
        if self.get(rid)["status"] in ("queued", "running"):
            await self._update(rid, status="cancelled", detail="", finished=time.time())
            if self.current and self.current[0] == rid:
                self._kill(self.current[1])
        return self.get(rid)

    async def worker(self):
        while True:
            self.wake.clear()
            row = self.db.execute("SELECT id FROM renders WHERE status='queued' ORDER BY rowid LIMIT 1").fetchone()
            if not row:
                await self.wake.wait()
                continue
            try:
                await self._render(row[0])
            except Exception as e:  # one broken job must not stop the queue
                print(f"render {row[0]} crashed: {e!r}", flush=True)
                await self._update(row[0], status="failed", detail="Internal error, try again", finished=time.time())

    async def _render(self, rid: str):
        job = self.get(rid)
        await self._update(rid, status="running", detail="Starting", percent=0, attempts=job["attempts"] + 1)
        d = self.renders / rid
        proc = await self._spawn(["render", "scene.js", "-o", "video.mp4", *json.loads(job["args"])], d, RENDER_THREADS)
        self.current = (rid, proc)
        if self.get(rid)["status"] != "running":  # cancelled while it was starting
            self._kill(proc)
        errors: list[str] = []

        async def progress():
            async for raw in proc.stderr:
                line = raw.decode(errors="replace").rstrip()
                if m := re.match(r"  frames: (\d+)%", line):
                    await self._update(rid, detail="Rendering", percent=int(m[1]))
                elif m := re.match(r"  speech: (\d+) new clip", line):
                    await self._update(rid, detail=f"Recording narration (0/{m[1]})")
                elif m := re.match(r"  speech: (\d+)/(\d+) ", line):
                    await self._update(rid, detail=f"Recording narration ({m[1]}/{m[2]})")
                else:
                    errors.append(line)
                    del errors[:-60]

        timed_out = False
        try:
            async with asyncio.timeout(RENDER_TIMEOUT):
                out, _ = await asyncio.gather(proc.stdout.read(), progress())
                await proc.wait()
        except TimeoutError:
            timed_out = True
        finally:
            self._kill(proc)
            self.current = None
        if self.get(rid)["status"] == "cancelled":
            shutil.rmtree(d, ignore_errors=True)
            return
        if timed_out:
            await self._update(rid, status="failed", detail=f"Stopped after {RENDER_TIMEOUT // 60} minutes", finished=time.time())
        elif proc.returncode or not (d / "video.mp4").is_file():
            why = "\n".join(errors).strip()[:4000] or "The renderer ran out of memory or crashed. Try a lower quality or a simpler scene."
            if proc.returncode == 0:
                why = "The scene has no play() or wait(), so there is no video to render. Use preview_scene for a still."
            await self._update(rid, status="failed", detail=why, finished=time.time())
        else:
            await self._update(rid, status="done", detail="", percent=100, log=out.decode(errors="replace")[:12000], finished=time.time())

    # ---- cleanup ----
    async def janitor(self):
        while True:
            try:
                self.clean()
            except OSError as e:
                print(f"cleanup failed: {e!r}", flush=True)
            await asyncio.sleep(3600)

    def clean(self):
        cutoff = time.time() - KEEP_DAYS * 86400
        finished = self.db.execute("SELECT id, finished FROM renders WHERE finished IS NOT NULL ORDER BY finished DESC").fetchall()
        used = 0.0
        for rid, at in finished:
            d = self.renders / rid
            used += sum(f.stat().st_size for f in d.glob("*")) if d.is_dir() else 0
            if at < cutoff or used > MAX_STORAGE:
                shutil.rmtree(d, ignore_errors=True)
                self.db.execute("DELETE FROM renders WHERE id=?", (rid,))
        for d in self.scenes.iterdir():
            if d.stat().st_mtime < cutoff:
                shutil.rmtree(d, ignore_errors=True)
        speech = sorted((self.cache / "tts").glob("*.wav"), key=lambda f: f.stat().st_mtime, reverse=True)
        used = 0.0
        for f in speech:
            used += f.stat().st_size
            if used > 1e9:
                f.unlink(missing_ok=True)
