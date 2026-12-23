"""The password-protected API for the site. Runs next to update.py.

    python api.py setup      choose the password and the site's address
    python api.py service    print the systemd service file
    python api.py            run it on 127.0.0.1:8020

It can only read data/local.json. It needs: pip install fastapi uvicorn
"""
import getpass
import hashlib
import hmac
import ipaddress
import json
import os
import secrets
import sqlite3
import sys
import threading
import time
from collections import defaultdict
from contextlib import closing
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, Response

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
PORTFOLIO, AUTH = DATA / "local.json", DATA / "auth.db"
PORT = 8020

REMEMBERED = 30 * 86400     # "Keep me logged in": 30 days since the last visit
SESSION = 12 * 3600         # otherwise, at most 12 hours
WINDOW = 15 * 60            # wrong passwords are counted over 15 minutes
TRIES_EACH, TRIES_ALL = 5, 60
MIN_LENGTH = 12


# ---- Storage. Only hashes are kept, never the password or a usable token. ----

def open_auth():
    db = sqlite3.connect(AUTH, timeout=10)
    db.executescript("""
        CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL,
                                           lifetime INTEGER NOT NULL, remember INTEGER NOT NULL);
    """)
    return db


def setting(key):
    with closing(open_auth()) as db:
        row = db.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return row[0] if row else None


def scrypt(password, salt):
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**15, r=8, p=1, maxmem=64 * 1024 * 1024)


one_check = threading.Lock()  # each check is slow on purpose, so do one at a time


def password_matches(password):
    salt, expected = (bytes.fromhex(part) for part in setting("password").split(":"))
    with one_check:
        return hmac.compare_digest(scrypt(password, salt), expected)


def token_hash(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def new_token(remember):
    token, now = secrets.token_urlsafe(32), int(time.time())
    lifetime = REMEMBERED if remember else SESSION
    with closing(open_auth()) as db, db:
        db.execute("DELETE FROM tokens WHERE expires < ?", (now,))
        db.execute("INSERT INTO tokens VALUES (?,?,?,?)", (token_hash(token), now + lifetime, lifetime, int(remember)))
    return token


def check_token(request):
    kind, _, token = request.headers.get("authorization", "").partition(" ")
    if kind.lower() == "bearer" and token:
        hashed, now = token_hash(token), int(time.time())
        with closing(open_auth()) as db, db:
            row = db.execute("SELECT expires, lifetime, remember FROM tokens WHERE hash=?", (hashed,)).fetchone()
            if row and row[0] > now:
                # Each visit restarts the 30 days. Once a day is often enough to write it.
                if row[2] and row[0] - now < row[1] - 86400:
                    db.execute("UPDATE tokens SET expires=? WHERE hash=?", (now + row[1], hashed))
                return hashed
    raise HTTPException(401, "Log in again.")


# ---- Slowing down guesses ----

attempts, attempts_lock = defaultdict(list), threading.Lock()


def visitor(request):
    """Cloudflare passes on the real address. Nothing else can reach this port from outside."""
    raw = request.headers.get("cf-connecting-ip") or (request.client.host if request.client else "")
    try:
        address = ipaddress.ip_address(raw)
    except ValueError:
        return "unknown"
    # One home usually has a whole block of IPv6 addresses, so count the block.
    return str(ipaddress.ip_network((address, 64), strict=False)) if address.version == 6 else str(address)


def count_attempt(who):
    """Counted before checking, so guesses sent at the same time can't slip through."""
    with attempts_lock:
        now = time.monotonic()
        for key in list(attempts):
            attempts[key] = [t for t in attempts[key] if now - t < WINDOW]
            if not attempts[key]:
                del attempts[key]
        if len(attempts.get(who, ())) >= TRIES_EACH or sum(map(len, attempts.values())) >= TRIES_ALL:
            raise HTTPException(429, "Too many wrong passwords. Wait 15 minutes, then try again.")
        attempts[who].append(now)


# ---- The API ----

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def never_cache(request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/login")
async def login(request: Request):
    body = b""
    async for chunk in request.stream():
        body += chunk
        if len(body) > 2048:
            raise HTTPException(413, "That's too long.")
    try:
        sent = json.loads(body)
        password, remember = sent["password"], sent.get("remember") is True
        assert isinstance(password, str) and password
    except (ValueError, KeyError, TypeError, AttributeError, AssertionError):
        raise HTTPException(400, "Send a password.") from None
    who = visitor(request)
    count_attempt(who)
    if not await run_in_threadpool(password_matches, password):
        print(f"Wrong password from {who}", flush=True)
        raise HTTPException(401, "That password didn't work. Check it and try again.")
    with attempts_lock:
        attempts.pop(who, None)
    print(f"Logged in from {who}", flush=True)
    return {"token": await run_in_threadpool(new_token, remember)}


@app.get("/data")
def data(request: Request):
    check_token(request)
    try:
        return Response(PORTFOLIO.read_bytes(), media_type="application/json")
    except FileNotFoundError:
        return JSONResponse({"detail": "There's no data yet. Run update.py on the server."}, 503)


@app.post("/logout")
def logout(request: Request):
    hashed = check_token(request)
    with closing(open_auth()) as db, db:
        db.execute("DELETE FROM tokens WHERE hash=?", (hashed,))
    return {"ok": True}


@app.post("/logout-everywhere")
def logout_everywhere(request: Request):
    check_token(request)
    with closing(open_auth()) as db, db:
        db.execute("DELETE FROM tokens")
    return {"ok": True}


def allowed_sites():
    # The second one is PyCharm's preview, for testing.
    return [site for site in (setting("site") if AUTH.exists() else None, "http://localhost:63342") if site]


app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(CORSMiddleware, allow_origins=allowed_sites(), allow_methods=["GET", "POST"],
                   allow_headers=["Authorization", "Content-Type"], max_age=3600)


# ---- Commands ----

def setup():
    DATA.mkdir(exist_ok=True)
    current = setting("site")
    while True:
        name = input(f"Your GitHub username{f' [{current}]' if current else ''}: ").strip().lower()
        if not name and current:
            site = current
            break
        if name and name.replace("-", "").isalnum():
            site = f"https://{name}.github.io"
            break
        print("Just the username, like octocat.")
    while True:
        password = getpass.getpass("Password for the site (nothing shows as you type): ")
        if len(password) < MIN_LENGTH:
            print(f"Use at least {MIN_LENGTH} characters. A few random words works well.")
        elif len(password) > 200:
            print("Use at most 200 characters.")
        elif password != getpass.getpass("Type it again: "):
            print("Those didn't match. Try again.")
        else:
            break
    salt = secrets.token_bytes(16)
    with closing(open_auth()) as db, db:
        db.execute("INSERT OR REPLACE INTO settings VALUES ('password', ?)",
                   (f"{salt.hex()}:{scrypt(password, salt).hex()}",))
        db.execute("INSERT OR REPLACE INTO settings VALUES ('site', ?)", (site,))
        db.execute("DELETE FROM tokens")
    print(f"\nSaved. Only {site} can use the API from a browser, and every device is logged out.\n"
          "If the API is already running: sudo systemctl restart stocks-api")


def service():
    print(f"""[Unit]
Description=Stocks API
After=network.target

[Service]
User={getpass.getuser()}
WorkingDirectory={ROOT}
ExecStart={sys.executable} {ROOT / 'api.py'}
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths={DATA}

[Install]
WantedBy=multi-user.target""")


def main():
    os.umask(0o077)
    command = sys.argv[1] if len(sys.argv) > 1 else "run"
    if command == "setup":
        setup()
    elif command == "service":
        service()
    elif command == "run":
        import uvicorn
        if not setting("password"):
            sys.exit("No password yet. Run: venv/bin/python api.py setup")
        uvicorn.run(app, host="127.0.0.1", port=PORT, access_log=False, server_header=False)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
