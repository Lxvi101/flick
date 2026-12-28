"""flick as a ChatGPT app: an MCP server with a render queue and an inline player."""

import asyncio
import contextlib
import hashlib
import json
import os
import re
import sqlite3
import subprocess
import time
from pathlib import Path
from typing import Annotated, Any, Literal

import uvicorn
from mcp.server.apps import Apps, ResourceCsp
from mcp.server.auth.settings import AuthSettings, ClientRegistrationOptions, RevocationOptions
from mcp.server.mcpserver import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import CallToolResult, ImageContent, TextContent, ToolAnnotations
from pydantic import BaseModel, Field
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, PlainTextResponse, Response

from auth import SCOPE, OwnerAuth
from jobs import FLICK, ID, KEEP_DAYS, MAX_SECONDS, Studio, UserError

PORT = int(os.environ.get("PORT", "8080"))
BASE = os.environ.get("PUBLIC_URL", f"http://localhost:{PORT}").rstrip("/")
DATA = Path(os.environ.get("FLICK_DATA", "/data"))
DATA.mkdir(parents=True, exist_ok=True)

db = sqlite3.connect(DATA / "flick.db", isolation_level=None)
db.execute("PRAGMA journal_mode=WAL")
owner = OwnerAuth(db, BASE, f"{BASE}/mcp", os.environ.get("FLICK_PASSWORD", ""))
studio = Studio(db, DATA)


def flick_text(cmd: str) -> str:
    return subprocess.run([FLICK, cmd], capture_output=True, text=True, check=True).stdout


VOICES = re.findall(r"^  (\w+)", flick_text("voices"), re.M)
GUIDE = """# Making a flick video here

1. Plan the beats: one idea per `voiceover(...)` block, with the animations timed inside it.
2. Call `preview_scene` with the full script. It returns the timeline, warnings and a storyboard with one frame per animation.
   Look at the storyboard: layout, overlaps, things off-screen, leftovers that should be gone. Fix every warning.
3. To change something, call `preview_scene` again with `scene_id` and `edits` instead of resending the script.
   Pass `times` to look at exact moments, especially the middle of a transform.
4. When it looks right, call `render_video` with the `scene_id`. The player in the chat shows the queue, progress and the finished video.

Rules of thumb
- The frame is 8 units tall and about 14.2 wide, origin at the center. Keep content within x in [-6.5, 6.5] and y in [-3.5, 3.5].
- JS has no vector math: `UP.times(2)`, not `2*UP`; `p.plus(q)`, not `p+q`.
- Escape LaTeX backslashes in JS strings ("\\\\frac{1}{2}") or use String.raw.
- Lay things out relative to each other (`nextTo`, `arrange`, `toEdge`) rather than by guessing coordinates.
- `Transform(a, b)` leaves `a` on screen. Use `ReplacementTransform` if you use `b` afterwards.
- Let narration drive the pacing: `voiceover(text, (vo) => {...})` with `{runTime: vo.remaining}`. Write numbers and symbols as words.
- Scenes here cannot read files or the network. Inline SVG with `SVGMobject("<svg ...>")`; `sound(...)` files are not available.
"""
GUIDE += f"- Limits: {MAX_SECONDS / 60:g} minutes per video, 1080p (or vertical/square), 60 fps.\n\n" + flick_text("docs")

HTML = (Path(__file__).parent / "widget.html").read_text()
# the URI changes with the content, so hosts never show a stale cached player
WIDGET = f"ui://flick/player-{hashlib.sha256(HTML.encode()).hexdigest()[:10]}.html"

apps = Apps()
apps.add_html_resource(WIDGET, HTML, name="flick player", description="Storyboard and video player with live render progress",
                       csp=ResourceCsp(resource_domains=[BASE], connect_domains=[]), prefers_border=True)

mcp = MCPServer(
    "flick", title="flick", website_url="https://github.com/Lxvi101/flick",
    instructions="flick renders manim-style explainer videos (math, algorithms, concepts) with narration from a short JavaScript scene. "
                 "Before writing the first scene in a conversation, call get_guide. Then preview_scene until the storyboard looks right, then render_video. "
                 "Do not poll get_render in a loop: the player in the chat updates itself.",
    extensions=[apps], auth_server_provider=owner,
    auth=AuthSettings(
        issuer_url=BASE, resource_server_url=f"{BASE}/mcp", required_scopes=[SCOPE], validate_token_resource=True,
        client_registration_options=ClientRegistrationOptions(enabled=True, valid_scopes=[SCOPE], default_scopes=[SCOPE]),
        revocation_options=RevocationOptions(enabled=True),
    ),
)

SECURITY = {"securitySchemes": [{"type": "oauth2", "scopes": [SCOPE]}]}
READ = ToolAnnotations(read_only_hint=True, destructive_hint=False, open_world_hint=False)
WRITE = ToolAnnotations(read_only_hint=False, destructive_hint=False, open_world_hint=False, idempotent_hint=True)


def ui_meta(invoking: str, invoked: str) -> dict[str, Any]:
    return SECURITY | {"openai/outputTemplate": WIDGET, "openai/toolInvocation/invoking": invoking, "openai/toolInvocation/invoked": invoked}


class Edit(BaseModel):
    find: str = Field(description="Exact text in the current script; must occur exactly once")
    replace: str


class Preview(BaseModel):
    kind: Literal["preview"] = "preview"
    scene_id: str
    title: str
    seconds: float
    steps: int
    image_url: str


class Render(BaseModel):
    kind: Literal["render"] = "render"
    render_id: str
    title: str
    status: Literal["queued", "running", "done", "failed", "cancelled"]
    ahead: int = Field(description="Renders in front of this one")
    percent: int
    detail: str
    seconds: float
    video_url: str | None = None
    image_url: str | None = None


class Renders(BaseModel):
    renders: list[Render]


Script = Annotated[str | None, Field(description="The complete flick scene (JavaScript). Omit when passing scene_id.")]
SceneId = Annotated[str | None, Field(description="A scene from an earlier preview_scene call")]
Edits = Annotated[list[Edit] | None, Field(description="Changes applied to scene_id, in order. Creates a new scene_id.")]
Title = Annotated[str, Field(description="Short human title for the video", max_length=120)]
Shape = Annotated[Literal["landscape", "vertical", "square"] | None, Field(description="Frame shape. Default: what the scene's config() says, else landscape. Use the same one for preview and render.")]
Voice = Annotated[str | None, Field(description=f"Narration voice. One of: {', '.join(VOICES)}. Default: the scene's own, else {VOICES[0]}.")]
SHAPES = {None: [], "landscape": ["-r", "1080p"], "vertical": ["-r", "vertical"], "square": ["-r", "square"]}
QUALITY = {"draft": 480, "720p": 720, "1080p": 1080}


def error(e: UserError) -> CallToolResult:
    return CallToolResult(content=[TextContent(type="text", text=str(e))], is_error=True)


def result(model: BaseModel, text: str, *images: ImageContent) -> CallToolResult:
    return CallToolResult(content=[TextContent(type="text", text=text), *images], structured_content=model.model_dump(mode="json"))


def render_model(job: dict) -> Render:
    done = job["status"] == "done"
    url = f"{BASE}/media/renders/{job['id']}"
    return Render(render_id=job["id"], title=job["title"], status=job["status"], ahead=job["ahead"], percent=job["percent"], detail=job["detail"],
                  seconds=job["seconds"], video_url=f"{url}/video.mp4" if done else None, image_url=f"{url}/scene.sheet.png" if done else None)


def render_result(job: dict) -> CallToolResult:
    r = render_model(job)
    text = {
        "queued": f"Queued, {r.ahead} render(s) ahead. The player in the chat updates by itself; no need to poll.",
        "running": f"{r.detail} ({r.percent}%). The player in the chat updates by itself; no need to poll.",
        "done": f"Done: {r.video_url}\n(kept for {KEEP_DAYS:g} days)\n\n{job['log']}",
        "failed": f"Render failed: {r.detail}",
        "cancelled": "Render cancelled.",
    }[r.status]
    return result(r, f"render_id: {r.render_id}\n{text}")


def pairs(edits: list[Edit] | None) -> list[tuple[str, str]]:
    return [(e.find, e.replace) for e in edits or []]


@mcp.tool(title="Read the flick guide", annotations=READ, meta=SECURITY, structured_output=False)
async def get_guide() -> str:
    """The workflow and complete API reference for writing flick scenes. Read it once before writing the first scene."""
    return GUIDE


@mcp.tool(title="Read a scene", annotations=READ, meta=SECURITY, structured_output=False)
async def get_scene(scene_id: str) -> str:
    """The current script of a scene, for example to continue on one from another conversation."""
    try:
        return studio.script(scene_id)
    except UserError as e:
        return str(e)


@apps.tool(resource_uri=WIDGET, title="Preview a scene", annotations=WRITE, meta=ui_meta("Drawing the storyboard…", "Storyboard ready"))
async def preview_scene(
    script: Script = None, scene_id: SceneId = None, edits: Edits = None, title: Title = "Untitled", shape: Shape = None,
    times: Annotated[list[float] | None, Field(description="Look at these exact moments (seconds) instead of the storyboard", max_length=12)] = None,
) -> Annotated[CallToolResult, Preview]:
    """Check a scene and see it, in about a second and without rendering a video.

    Returns the scene_id, the timeline, warnings with line numbers and a storyboard image (one frame per animation).
    Use it after every change. Narration timings are estimates until the video is rendered.
    """
    try:
        scene = studio.save_scene(script, scene_id, pairs(edits))
        args = SHAPES[shape]
        report, info = await studio.check(scene, args)
        pic = await studio.picture(scene, args, times or [])
    except UserError as e:
        return error(e)
    import base64
    model = Preview(scene_id=scene, title=title, seconds=info["seconds"], steps=info["steps"], image_url=f"{BASE}/media/scenes/{scene}/{pic.name}")
    image = ImageContent(type="image", mime_type="image/jpeg", data=base64.b64encode(pic.read_bytes()).decode())
    return result(model, f"scene_id: {scene}\n{report[:20000]}", image)


@apps.tool(resource_uri=WIDGET, title="Render a video", annotations=WRITE, meta=ui_meta("Queueing the render…", "Render queued"))
async def render_video(
    script: Script = None, scene_id: SceneId = None, edits: Edits = None, title: Title = "Untitled", shape: Shape = None,
    quality: Annotated[Literal["draft", "720p", "1080p"], Field(description="draft is 480p at 15 fps, the quickest")] = "1080p",
    voice: Voice = None,
    captions: Annotated[bool, Field(description="Burn in captions for the narration")] = False,
    narration: Annotated[bool, Field(description="false renders a silent video")] = True,
) -> Annotated[CallToolResult, Render]:
    """Render the scene to an mp4 with narration. Goes into a queue that renders one video at a time.

    Returns quickly with a render_id; a player in the chat shows progress and then the video.
    """
    try:
        if voice is not None and voice not in VOICES:
            raise UserError(f"Unknown voice {voice!r}. Use one of: {', '.join(VOICES)}")
        scene = studio.save_scene(script, scene_id, pairs(edits))
        _, info = await studio.check(scene, SHAPES[shape])
        scale = QUALITY[quality] / min(info["width"], info["height"])
        args = ["-r", f"{round(info['width'] * scale)}x{round(info['height'] * scale)}", *(["--draft"] if quality == "draft" else [])]
        args += ["--voice", voice] if voice else []
        args += ["--captions"] if captions else []
        args += [] if narration else ["--no-tts"]
        rid = studio.submit(scene, title, args, info["seconds"])
        return render_result(await studio.wait(rid, 5))
    except UserError as e:
        return error(e)


@mcp.tool(title="Check a render", annotations=READ, meta=SECURITY | {"ui": {"visibility": ["model", "app"]}, "openai/widgetAccessible": True})
async def get_render(
    render_id: str, wait_seconds: Annotated[float, Field(ge=0, le=25, description="Wait up to this long for it to finish")] = 0,
) -> Annotated[CallToolResult, Render]:
    """Status, progress and video link of one render."""
    try:
        return render_result(await studio.wait(render_id, wait_seconds) if wait_seconds else studio.get(render_id))
    except UserError as e:
        return error(e)


@mcp.tool(title="Cancel a render", meta=SECURITY | {"ui": {"visibility": ["model", "app"]}, "openai/widgetAccessible": True},
          annotations=ToolAnnotations(read_only_hint=False, destructive_hint=True, open_world_hint=False, idempotent_hint=True))
async def cancel_render(render_id: str) -> Annotated[CallToolResult, Render]:
    """Stop a queued or running render. Finished videos are not affected."""
    try:
        return render_result(await studio.cancel(render_id))
    except UserError as e:
        return error(e)


@mcp.tool(title="List renders", annotations=READ, meta=SECURITY)
async def list_renders(limit: Annotated[int, Field(ge=1, le=50)] = 10) -> Annotated[CallToolResult, Renders]:
    """The most recent renders with their status and video links."""
    jobs = [render_model(j) for j in studio.recent(limit)]
    lines = [f"- {r.title}: {r.status}, {r.seconds:.0f} s, render_id {r.render_id} {r.video_url or ''}".rstrip() for r in jobs]
    return result(Renders(renders=jobs), "\n".join(lines) or "Nothing rendered yet.")


# The extension reads its tools when the server is built, so hand them over now.
for binding in apps.tools():
    mcp.add_tool(binding.fn, meta=binding.meta, **binding.kwargs)

MEDIA = {"video.mp4": "video/mp4", "scene.sheet.png": "image/png"}


@mcp.custom_route("/media/{area}/{id}/{name}", methods=["GET", "HEAD"])
async def media(request: Request) -> Response:
    """Files behind unguessable 128-bit ids, so the player and the owner can open them without signing in."""
    area, rid, name = (request.path_params[k] for k in ("area", "id", "name"))
    path = None
    if ID.match(rid):
        if area == "scenes" and re.fullmatch(r"[A-Za-z0-9_-]{22}\.jpg", name):
            path, kind = studio.scenes / rid / name, "image/jpeg"
        elif area == "renders" and name in MEDIA:
            row = db.execute("SELECT title FROM renders WHERE id=? AND status='done'", (rid,)).fetchone()
            path, kind = (studio.renders / rid / name if row else None), MEDIA[name]
    if not path or not path.is_file():
        return PlainTextResponse("Not found (videos are deleted after a while)", 404)
    headers = {"Cache-Control": "private, max-age=86400", "X-Robots-Tag": "noindex", "Cross-Origin-Resource-Policy": "cross-origin",
               "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff"}
    if name == "video.mp4":
        filename = re.sub(r"[^\w\- ]+", "", row[0]).strip()[:80] or "flick"
        kind_of = "attachment" if "download" in request.query_params else "inline"
        return FileResponse(path, media_type=kind, headers=headers, filename=f"{filename}.mp4", content_disposition_type=kind_of)
    return FileResponse(path, media_type=kind, headers=headers)


@mcp.custom_route("/login", methods=["GET", "POST"])
async def login(request: Request) -> Response:
    return await owner.login(request)


@mcp.custom_route("/healthz", methods=["GET"])
async def healthz(_: Request) -> Response:
    return JSONResponse({"ok": True, **{"queued": 0, "running": 0}, **studio.counts()})


@mcp.custom_route("/", methods=["GET"])
async def home(_: Request) -> Response:
    return PlainTextResponse(f"flick MCP server. Add {BASE}/mcp to ChatGPT.\nhttps://github.com/Lxvi101/flick\n")


def build():
    # auth is a bearer token on every request, so Host/Origin checks add nothing behind the proxy
    app = mcp.streamable_http_app(stateless_http=True, json_response=True, host="0.0.0.0",
                                  transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False))
    inner = app.router.lifespan_context

    @contextlib.asynccontextmanager
    async def lifespan(a):
        async with inner(a):
            tasks = [asyncio.create_task(studio.worker()), asyncio.create_task(studio.janitor())]
            try:
                yield
            finally:
                for t in tasks:
                    t.cancel()
                if studio.current:
                    studio._kill(studio.current[1])
    app.router.lifespan_context = lifespan
    return app


if __name__ == "__main__":
    uvicorn.run(build(), host="0.0.0.0", port=PORT, proxy_headers=True, forwarded_allow_ips="*", access_log=False, timeout_graceful_shutdown=5)
