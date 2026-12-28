# flick server: flick as a ChatGPT app

An MCP server that lets ChatGPT (or Claude, or any MCP client with OAuth) preview scenes and render videos, with a player inside the chat.

| Tool | What it does |
|---|---|
| `get_guide` | Workflow and the full API reference |
| `preview_scene` | Timeline, warnings and a storyboard image in about a second. Takes a script, or a `scene_id` plus small `edits` |
| `render_video` | Queues the mp4 (narration, voice, captions, draft/720p/1080p, landscape/vertical/square) |
| `get_render`, `list_renders`, `cancel_render`, `get_scene` | Status, history, stop, read a script back |

## Load

- **One render at a time.** Everything else waits in a queue stored in SQLite, which survives restarts. At most 20 wait; the same request twice joins the first one.
- Previews skip that queue: two at a time, 45 s limit.
- Videos are limited to 10 minutes, 1920x1080 and 60 fps, and a render to 30 minutes. flick runs niced and is the first process to go if memory runs out.
- Give the container CPU and memory limits as well (3 CPUs and 4 GB work well).
- Videos are deleted after 30 days, or oldest first above 10 GB.

## Security

- One owner. The client signs in with OAuth, and the sign-in page asks for `FLICK_PASSWORD`. Only ChatGPT, Claude and localhost can register as clients.
- Scenes run with `FLICK_SANDBOX=1`: they cannot read files, and they never see the server's environment.
- Video and storyboard links contain a random 128-bit id and work without signing in. Anyone you give a link to can open it.

## Run it

```sh
docker build -f server/Dockerfile -t flick-server .
docker run -p 8080:8080 -v flick-data:/data --cpus 3 --memory 4g \
  -e PUBLIC_URL=https://flick.example.com -e FLICK_PASSWORD="$(openssl rand -base64 24)" flick-server
```

`PUBLIC_URL` must be the HTTPS address clients use. Changing it later means connecting the app again.

In ChatGPT: open <https://chatgpt.com/plugins>, press +, choose **Add custom MCP server**, enter `https://flick.example.com/mcp` with OAuth, and sign in with the password.
After an update that changes tools, press **Refresh** on the same page.

Optional settings: `FLICK_RENDER_THREADS` (3), `FLICK_MAX_QUEUE` (20), `FLICK_MAX_VIDEO_SECONDS` (600), `FLICK_RENDER_TIMEOUT` (1800), `FLICK_KEEP_DAYS` (30), `FLICK_MAX_STORAGE_GB` (10).

Test: `pip install -r server/requirements.txt && python server/test_server.py` (needs a release build of flick and ffmpeg).
