"""End-to-end test against a real server process: python server/test_server.py

Needs a built flick (FLICK_BIN or target/release/flick), ffmpeg and requirements.txt. No narration, so no model download.
"""

import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import httpx2 as httpx

HERE = Path(__file__).parent
BIN = os.environ.get("FLICK_BIN", str(HERE.parent / "target/release/flick"))
PORT, PASSWORD = 8124, "test-password-123"
BASE = f"http://localhost:{PORT}"
web = httpx.Client(base_url=BASE, timeout=60)


def start(data):
    env = os.environ | {"FLICK_BIN": BIN, "FLICK_DATA": data, "FLICK_PASSWORD": PASSWORD, "PORT": str(PORT), "PUBLIC_URL": BASE}
    p = subprocess.Popen([sys.executable, "app.py"], cwd=HERE, env=env, stderr=subprocess.DEVNULL)
    for _ in range(100):
        try:
            if web.get("/healthz").status_code == 200:
                return p
        except httpx.TransportError:
            time.sleep(0.1)
    raise SystemExit("server did not start")


def sign_in():
    redirect = "https://chatgpt.com/connector/oauth/abc"
    assert web.post("/register", json={"redirect_uris": ["https://evil.example/cb"]}).status_code == 400
    c = web.post("/register", json={"redirect_uris": [redirect], "client_name": "ChatGPT <b>", "token_endpoint_auth_method": "none"}).json()
    verifier = "v" * 64
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    r = web.get("/authorize", params={"client_id": c["client_id"], "redirect_uri": redirect, "response_type": "code", "state": "s1",
                                      "code_challenge": challenge, "code_challenge_method": "S256", "resource": f"{BASE}/mcp"})
    page = web.get(r.headers["location"])
    assert page.status_code == 200 and "ChatGPT &lt;b&gt;" in page.text
    rid = re.search(r'name="request" value="([^"]+)"', page.text)[1]
    assert web.post("/login", data={"request": rid, "password": "wrong"}).status_code == 401
    back = httpx.URL(web.post("/login", data={"request": rid, "password": PASSWORD}).headers["location"])
    assert back.host == "chatgpt.com" and back.params["state"] == "s1"
    form = {"grant_type": "authorization_code", "code": back.params["code"], "redirect_uri": redirect, "client_id": c["client_id"], "code_verifier": verifier}
    assert web.post("/token", data=form | {"code_verifier": "x" * 64}).status_code == 400
    t = web.post("/token", data=form).json()
    assert web.post("/token", data=form).status_code == 400, "codes work once"
    return web.post("/token", data={"grant_type": "refresh_token", "refresh_token": t["refresh_token"], "client_id": c["client_id"]}).json()["access_token"]


def rpc(token, method, **params):
    r = web.post("/mcp", headers={"Authorization": f"Bearer {token}", "Accept": "application/json, text/event-stream"},
                 json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
    assert r.status_code == 200, (r.status_code, r.text)
    body = r.json()
    assert "error" not in body, body
    return body["result"]


def main():
    data = tempfile.mkdtemp()
    server = start(data)
    try:
        assert web.post("/mcp", json={}).status_code == 401
        token = sign_in()

        def call(name, **args):
            return rpc(token, "tools/call", name=name, arguments=args)

        def fails(expect, name="preview_scene", **args):
            r = call(name, **args)
            assert r.get("isError") and expect in r["content"][0]["text"], (expect, r)

        tools = {t["name"]: t for t in rpc(token, "tools/list")["tools"]}
        assert set(tools) == {"get_guide", "get_scene", "preview_scene", "render_video", "get_render", "cancel_render", "list_renders"}
        assert all("outputSchema" in tools[n] for n in ("preview_scene", "render_video", "get_render"))
        uri = tools["render_video"]["_meta"]["ui"]["resourceUri"]
        widget = rpc(token, "resources/read", uri=uri)["contents"][0]
        assert widget["mimeType"] == "text/html;profile=mcp-app" and widget["_meta"]["ui"]["csp"]["resourceDomains"] == [BASE]
        assert "MathTex" in call("get_guide")["content"][0]["text"]

        # preview, edit, exact frames
        p = call("preview_scene", script='const c = Circle();\nplay(Create(c));\nwait(1);', title="Circle")
        s = p["structuredContent"]
        assert s["seconds"] == 2 and p["content"][1]["type"] == "image"
        assert web.get(s["image_url"].removeprefix(BASE)).headers["content-type"] == "image/jpeg"
        e = call("preview_scene", scene_id=s["scene_id"], edits=[{"find": "Circle()", "replace": "Square()"}], times=[0.5, 1])["structuredContent"]
        assert "Square()" in call("get_scene", scene_id=e["scene_id"])["content"][0]["text"]
        fails("matches 0 times", scene_id=s["scene_id"], edits=[{"find": "nope", "replace": ""}])
        fails("did you mean Circle", script="play(Create(Circel()))")
        fails("No scene", scene_id="../../etc")

        # the sandbox: no files, no secrets, no endless work
        for path in ("/etc/passwd", "../../flick.db", "/proc/self/environ"):
            fails("not available here", script=f'readFile("{path}")')
            fails("not available here", script=f'add(SVGMobject("{path}"))')
            fails("not available here", script=f'sound("{path}")')
        fails("not found", script='add(Text("x", {font: "/etc/passwd"}))')
        fails("renders up to", script="wait(100000)")
        fails("is not supported", script='config({width: 9000, height: 9000}); wait(1)')
        fails("memory", script="const a = []; while (true) a.push(new Array(1e6).fill(1))")

        # render, dedupe, range requests
        r = call("render_video", scene_id=s["scene_id"], title='Circle "1"', quality="draft")["structuredContent"]
        r = call("get_render", render_id=r["render_id"], wait_seconds=25)["structuredContent"]
        assert r["status"] == "done", r
        assert call("render_video", scene_id=s["scene_id"], quality="draft")["structuredContent"]["render_id"] == r["render_id"]
        v = web.get(r["video_url"].removeprefix(BASE), headers={"Range": "bytes=0-99"})
        assert v.status_code == 206 and len(v.content) == 100 and v.headers["content-type"] == "video/mp4"
        assert "attachment" in web.get(r["video_url"].removeprefix(BASE) + "?download=1").headers["content-disposition"]
        assert web.get(f"/media/renders/{r['render_id']}/scene.js").status_code == 404

        tall = call("render_video", script='config({resolution: "vertical"}); wait(1)', quality="720p")["structuredContent"]
        tall = call("get_render", render_id=tall["render_id"], wait_seconds=25)
        assert "720x1280" in tall["content"][0]["text"], tall

        # one at a time, cancel, and a restart in the middle
        slow = "const d = Dot(); for (let i = 0; i < 550; i++) play(d.animate.shift(RIGHT.times(i % 2 ? 1 : -1)));"
        jobs = [call("render_video", script=slow + f"// {i}")["structuredContent"]["render_id"] for i in range(3)]
        states = [call("get_render", render_id=j)["structuredContent"] for j in jobs]
        assert [x["status"] for x in states] == ["running", "queued", "queued"] and states[2]["ahead"] == 2, states
        assert web.get("/healthz").json() == {"ok": True, "queued": 2, "running": 1}
        assert call("cancel_render", render_id=jobs[0])["structuredContent"]["status"] == "cancelled"
        call("cancel_render", render_id=jobs[2])
        time.sleep(1)
        assert call("get_render", render_id=jobs[1])["structuredContent"]["status"] == "running"
        server.terminate()
        server.wait(15)
        server = start(data)
        time.sleep(1)
        assert call("get_render", render_id=jobs[1])["structuredContent"]["status"] == "running", "resumes, and the token still works"
        call("cancel_render", render_id=jobs[1])
        assert len(call("list_renders")["structuredContent"]["renders"]) == 5
        print("ok")
    finally:
        server.terminate()


if __name__ == "__main__":
    main()
