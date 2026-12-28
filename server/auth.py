"""OAuth for one owner: ChatGPT registers itself, the owner types the password once.

Tokens are stored hashed in SQLite, so a redeploy does not sign ChatGPT out.
"""

import asyncio
import hashlib
import hmac
import html
import secrets
import sqlite3
import time
from urllib.parse import urlparse

from mcp.server.auth.provider import (
    AccessToken, AuthorizationCode, AuthorizationParams, AuthorizeError, RefreshToken,
    RegistrationError, construct_redirect_uri,
)
from mcp.shared.auth import OAuthClientInformationFull, OAuthToken
from starlette.requests import Request
from starlette.responses import HTMLResponse, RedirectResponse, Response

SCOPE = "flick"
ACCESS_TTL = 24 * 3600
REFRESH_TTL = 180 * 24 * 3600
LOGIN_TTL = 600
# Only these may receive a sign-in: nobody else can register a look-alike app.
CLIENT_HOSTS = {"chatgpt.com", "chat.openai.com", "claude.ai", "claude.com"}
LOOPBACK = {"localhost", "127.0.0.1", "::1"}


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def redirect_allowed(uri: str) -> bool:
    u = urlparse(uri)
    return (u.scheme == "https" and u.hostname in CLIENT_HOSTS) or (u.scheme == "http" and u.hostname in LOOPBACK)


class OwnerAuth:
    def __init__(self, db: sqlite3.Connection, base_url: str, resource: str, password: str):
        if len(password) < 12:
            raise SystemExit("FLICK_PASSWORD must be set (12+ characters)")
        self.db, self.base_url, self.resource, self.password = db, base_url, resource, password
        self.pending: dict[str, tuple[float, OAuthClientInformationFull, AuthorizationParams]] = {}
        self.codes: dict[str, AuthorizationCode] = {}
        self.login_lock = asyncio.Lock()
        db.executescript("""
            CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, info TEXT NOT NULL, created REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, client TEXT NOT NULL,
                grant_id TEXT NOT NULL, expires REAL NOT NULL);
        """)

    # ---- clients ----
    async def get_client(self, client_id: str) -> OAuthClientInformationFull | None:
        row = self.db.execute("SELECT info FROM clients WHERE id=?", (client_id,)).fetchone()
        return OAuthClientInformationFull.model_validate_json(row[0]) if row else None

    async def register_client(self, client_info: OAuthClientInformationFull) -> None:
        if not all(redirect_allowed(str(u)) for u in client_info.redirect_uris or []):
            raise RegistrationError("invalid_redirect_uri", "This server only accepts ChatGPT, Claude and localhost clients")
        # registration is open, so forget clients that never signed in
        self.db.execute("DELETE FROM clients WHERE created < ? AND id NOT IN (SELECT client FROM tokens)", (time.time() - 86400,))
        if self.db.execute("SELECT count(*) FROM clients").fetchone()[0] >= 500:
            raise RegistrationError("invalid_client_metadata", "Too many registrations, try again tomorrow")
        self.db.execute("INSERT INTO clients VALUES (?,?,?)", (client_info.client_id, client_info.model_dump_json(), time.time()))

    # ---- sign-in page ----
    async def authorize(self, client: OAuthClientInformationFull, params: AuthorizationParams) -> str:
        if params.resource and params.resource.rstrip("/") not in (self.resource, self.base_url):
            raise AuthorizeError("invalid_target", "Unknown resource")
        now = time.time()
        self.pending = {k: v for k, v in self.pending.items() if v[0] > now}
        if len(self.pending) >= 1000:
            raise AuthorizeError("temporarily_unavailable", "Too many sign-ins in progress")
        rid = secrets.token_urlsafe(24)
        self.pending[rid] = (now + LOGIN_TTL, client, params)
        return f"{self.base_url}/login?request={rid}"

    async def login(self, request: Request) -> Response:
        form = await request.form() if request.method == "POST" else request.query_params
        rid = str(form.get("request", ""))
        entry = self.pending.get(rid)
        if not entry or entry[0] < time.time():
            return self._page("<h1>This sign-in has expired</h1><p>Go back to the app and connect again.</p>", 400)
        _, client, params = entry
        error = ""
        if request.method == "POST":
            async with self.login_lock:  # one guess at a time, wrong ones cost a second
                ok = hmac.compare_digest(str(form.get("password", "")).strip().encode(), self.password.encode())
                if not ok:
                    await asyncio.sleep(1)
            if ok and self.pending.pop(rid, None):
                code = secrets.token_urlsafe(32)
                self.codes = {k: c for k, c in self.codes.items() if c.expires_at > time.time()}
                self.codes[code] = AuthorizationCode(
                    code=code, scopes=[SCOPE], expires_at=time.time() + 300, client_id=client.client_id or "",
                    code_challenge=params.code_challenge, redirect_uri=params.redirect_uri,
                    redirect_uri_provided_explicitly=params.redirect_uri_provided_explicitly,
                    resource=self.resource, subject="owner",
                )
                return RedirectResponse(construct_redirect_uri(str(params.redirect_uri), code=code, state=params.state), 302)
            error = '<p class="error" role="alert">That password is not right.</p>'
        host = html.escape(urlparse(str(params.redirect_uri)).hostname or "")
        return self._page(f"""
            <h1>Connect flick to {html.escape(client.client_name or host)}</h1>
            <p>You will be sent back to <b>{host}</b>. It can then render videos here and see your past renders.</p>
            <form method="post" action="/login">
              <input type="hidden" name="request" value="{html.escape(rid)}">
              <label for="p">Password</label>
              <input id="p" name="password" type="password" autocomplete="current-password" autofocus required>
              {error}<button>Connect</button>
            </form>""", 401 if error else 200)

    def _page(self, body: str, status: int) -> HTMLResponse:
        return HTMLResponse(PAGE.replace("{{body}}", body), status, headers={
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
            "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
        })

    # ---- tokens ----
    async def load_authorization_code(self, client: OAuthClientInformationFull, authorization_code: str) -> AuthorizationCode | None:
        code = self.codes.get(authorization_code)
        return code if code and code.client_id == client.client_id and code.expires_at > time.time() else None

    async def exchange_authorization_code(self, client: OAuthClientInformationFull, authorization_code: AuthorizationCode) -> OAuthToken:
        self.codes.pop(authorization_code.code, None)
        return self._issue(client.client_id or "", secrets.token_hex(8))

    def _issue(self, client: str, grant: str) -> OAuthToken:
        now = time.time()
        access, refresh = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        self.db.execute("DELETE FROM tokens WHERE expires < ?", (now,))
        self.db.executemany("INSERT INTO tokens VALUES (?,?,?,?,?)", [
            (_hash(access), "access", client, grant, now + ACCESS_TTL),
            (_hash(refresh), "refresh", client, grant, now + REFRESH_TTL),
        ])
        return OAuthToken(access_token=access, token_type="Bearer", expires_in=ACCESS_TTL, scope=SCOPE, refresh_token=refresh)

    def _load(self, token: str, kind: str):
        return self.db.execute("SELECT client, expires FROM tokens WHERE hash=? AND kind=? AND expires>?",
                               (_hash(token), kind, time.time())).fetchone()

    async def load_refresh_token(self, client: OAuthClientInformationFull, refresh_token: str) -> RefreshToken | None:
        row = self._load(refresh_token, "refresh")
        if not row or row[0] != client.client_id:
            return None
        return RefreshToken(token=refresh_token, client_id=row[0], scopes=[SCOPE], expires_at=int(row[1]), resource=self.resource, subject="owner")

    async def exchange_refresh_token(self, client: OAuthClientInformationFull, refresh_token: RefreshToken, scopes: list[str]) -> OAuthToken:
        h = _hash(refresh_token.token)
        grant = self.db.execute("SELECT grant_id FROM tokens WHERE hash=?", (h,)).fetchone()[0]
        # keep the old one briefly: a lost response must not sign the owner out
        self.db.execute("UPDATE tokens SET expires=min(expires, ?) WHERE hash=?", (time.time() + 120, h))
        return self._issue(client.client_id or "", grant)

    async def load_access_token(self, token: str) -> AccessToken | None:
        row = self._load(token, "access")
        if not row:
            return None
        return AccessToken(token=token, client_id=row[0], scopes=[SCOPE], expires_at=int(row[1]), resource=self.resource, subject="owner")

    async def revoke_token(self, token: AccessToken | RefreshToken) -> None:
        self.db.execute("DELETE FROM tokens WHERE grant_id IN (SELECT grant_id FROM tokens WHERE hash=?)", (_hash(token.token),))


PAGE = """<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect flick</title><style>
:root{color-scheme:light dark}
body{font:16px/1.5 system-ui,sans-serif;max-width:22rem;margin:18vh auto 0;padding:0 1rem}
h1{font-size:1.35rem;line-height:1.25;margin:0 0 .5rem}p{margin:0 0 1.25rem;opacity:.8}
label{display:block;font-weight:600;margin-bottom:.25rem}
input[type=password]{width:100%;box-sizing:border-box;font:inherit;padding:.6rem .7rem;border:1px solid #8888;border-radius:8px}
button{width:100%;margin-top:.75rem;font:inherit;font-weight:600;padding:.65rem;border:0;border-radius:8px;background:#2563eb;color:#fff;cursor:pointer}
.error{color:#dc2626;margin:.5rem 0 0;opacity:1}
</style><body>{{body}}</body></html>"""
