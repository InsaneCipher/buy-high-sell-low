"""The password-protected API for the site. Runs next to update.py.

    python api.py setup      choose the password and the site's address
    python api.py service    print the systemd service file
    python api.py            run it on 127.0.0.1:8020

Browsers can only read data/local.json. Running update.py on your own computer can
also send new Trading 212 exports here, with a separate login that can't read anything
but how the update went. It needs: pip install fastapi uvicorn yfinance
"""
import csv
import getpass
import hashlib
import hmac
import io
import ipaddress
import json
import os
import re
import secrets
import sqlite3
import subprocess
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

import update

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
PORTFOLIO, AUTH = DATA / "local.json", DATA / "auth.db"
PORT = 8020

REMEMBERED = 30 * 86400     # "Keep me logged in": 30 days since the last visit
SESSION = 12 * 3600         # otherwise, at most 12 hours
UPLOADS = 365 * 86400       # update.py on your computer: a year since the last upload
BIGGEST = 5 * 1024 * 1024   # an upload, in bytes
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
    if "upload" not in [row[1] for row in db.execute("PRAGMA table_info(tokens)")]:
        db.execute("ALTER TABLE tokens ADD COLUMN upload INTEGER NOT NULL DEFAULT 0")  # from before uploads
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


def new_token(remember, upload=False):
    token, now = secrets.token_urlsafe(32), int(time.time())
    lifetime = UPLOADS if upload else REMEMBERED if remember else SESSION
    with closing(open_auth()) as db, db:
        db.execute("DELETE FROM tokens WHERE expires < ?", (now,))
        db.execute("INSERT INTO tokens (hash, expires, lifetime, remember, upload) VALUES (?,?,?,?,?)",
                   (token_hash(token), now + lifetime, lifetime, int(remember or upload), int(upload)))
    return token


def check_token(request, upload=False):
    """A browser's token can't upload, and an upload token can't read your data."""
    kind, _, token = request.headers.get("authorization", "").partition(" ")
    if kind.lower() == "bearer" and token:
        hashed, now = token_hash(token), int(time.time())
        with closing(open_auth()) as db, db:
            row = db.execute("SELECT expires, lifetime, remember FROM tokens WHERE hash=? AND upload=?", (hashed, int(upload))).fetchone()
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


async def read_body(request, most):
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > most:
            raise HTTPException(413, "That's too long.")
    return bytes(body)


@app.post("/login")
async def login(request: Request):
    body = await read_body(request, 2048)
    try:
        sent = json.loads(body)
        password, remember, upload = sent["password"], sent.get("remember") is True, sent.get("upload") is True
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
    return {"token": await run_in_threadpool(new_token, remember, upload)}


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


# ---- Uploads from update.py on your own computer ----

RUN_LOG = DATA / "upload-run.log"
CSV_NAME = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_. ()-]{0,150}\.csv")
upload_lock, latest_run = threading.Lock(), None


def check_upload(body):
    """The files to save as {path: text}. Everything is checked before anything is saved."""
    try:
        sent = json.loads(body)
        exports, pies, symbols = sent.get("exports", {}), sent.get("pies"), sent.get("symbols")
        assert isinstance(exports, dict) and all(isinstance(text, str) for text in exports.values())
        assert pies is None or isinstance(pies, dict) and all(
            isinstance(stocks, list) and all(isinstance(s, str) for s in stocks) for stocks in pies.values())
        assert symbols is None or isinstance(symbols, dict) and all(isinstance(s, str) for s in symbols.values())
    except (ValueError, AttributeError, AssertionError, RecursionError):
        raise HTTPException(400, "That upload isn't in the right format.") from None
    overrides = symbols or (json.loads(update.SYMBOLS.read_text("utf-8")) if update.SYMBOLS.exists() else {})
    files = {}
    for name, text in exports.items():
        if not CSV_NAME.fullmatch(name):  # also keeps uploads inside their folder
            raise HTTPException(400, f"{name[:80]} isn't a file name I can use.")
        line = 1
        try:
            for line, row in enumerate(csv.DictReader(io.StringIO(text, newline="")), start=2):
                update.parse(row, overrides)
                update.parse_dividend(row)
        except (KeyError, ValueError, AttributeError, TypeError, csv.Error) as error:
            raise HTTPException(400, f"Nothing was saved. {name}, line {line}: {error}") from None
        files[update.EXPORTS / name] = text
    if pies is not None:
        files[update.PIES] = json.dumps(pies, indent=2, ensure_ascii=False)
    if symbols is not None:
        files[update.SYMBOLS] = json.dumps(symbols, indent=2)
    return files


def save_and_run(body):
    global latest_run
    files, saved = check_upload(body), []
    with upload_lock:
        if latest_run and latest_run.poll() is None:
            raise HTTPException(409, "The server is still working on your last upload. Try again in a minute.")
        update.EXPORTS.mkdir(parents=True, exist_ok=True)
        for path, text in files.items():
            content = text.encode("utf-8")
            if path.exists() and path.read_bytes() == content:
                continue
            temp = path.with_name(path.name + ".tmp")
            temp.write_bytes(content)
            os.replace(temp, path)
            saved.append(path.name)
        # yfinance keeps a small cache, and the data folder is the only place this can write.
        env = {**os.environ, "XDG_CACHE_HOME": str(DATA / "cache"), "PYTHONUNBUFFERED": "1", "PYTHONIOENCODING": "utf-8"}
        with RUN_LOG.open("wb") as log:
            latest_run = subprocess.Popen([sys.executable, str(ROOT / "update.py"), "wait"], cwd=ROOT, env=env,
                                          stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
    return saved


@app.post("/upload")
async def upload_files(request: Request):
    await run_in_threadpool(check_token, request, True)
    saved = await run_in_threadpool(save_and_run, await read_body(request, BIGGEST))
    print(f"Upload from {visitor(request)}: {len(saved)} changed", flush=True)
    return {"saved": saved}


@app.get("/upload")
def upload_progress(request: Request):
    """How the update after the last upload is going."""
    check_token(request, True)
    code = latest_run.poll() if latest_run else None
    lines = RUN_LOG.read_text("utf-8", "replace").splitlines() if RUN_LOG.exists() else []
    return {"started": latest_run is not None, "running": latest_run is not None and code is None, "ok": code == 0, "log": lines[-60:]}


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
