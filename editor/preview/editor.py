"""Administrator routes for the local newsroom preview."""

from contextlib import closing
from hashlib import sha256
from http.cookies import CookieError, SimpleCookie
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time
from urllib.parse import urlsplit
from uuid import uuid4


ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "editor-static"
PRIVATE = ROOT.parent / ".newsroom-editor"
COOKIE = "sarang_editor"
MAX_IMAGE = 8 * 1024 * 1024
IDENTIFIER = re.compile(r"[0-9a-f]{32}")
SEED = re.compile(r"example-0([1-4])")
SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, data TEXT NOT NULL, revision INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, mime TEXT NOT NULL, finished INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS attempts (client TEXT PRIMARY KEY, failures INTEGER NOT NULL, expires INTEGER NOT NULL);
"""


def connect():
    return sqlite3.connect(PRIVATE / "editor.sqlite3", timeout=10)


def initialize():
    PRIVATE.mkdir(mode=0o700, exist_ok=True)
    (PRIVATE / "images").mkdir(mode=0o700, exist_ok=True)
    password = PRIVATE / "admin-password"
    if not password.exists():
        with open(password, "x", opener=lambda path, flags: os.open(path, flags, 0o600)) as file:
            file.write(secrets.token_urlsafe(24) + "\n")
    with closing(connect()) as db:
        db.executescript(SCHEMA)


def handles(path):
    return path == "/admin" or path.startswith(("/admin/", "/api/admin/"))


def digest(token):
    return sha256(token.encode()).hexdigest()


def token(handler):
    cookies = SimpleCookie()
    try:
        cookies.load(handler.headers.get("Cookie", ""))
    except CookieError:
        return ""
    cookie = cookies.get(COOKIE)
    return digest(cookie.value) if cookie else ""


def authenticated(db, handler):
    return bool(db.execute("SELECT 1 FROM sessions WHERE token=? AND expires>?", (token(handler), int(time.time()))).fetchone())


def reply(handler, data, status=200, cookie=None):
    body = json.dumps(data, ensure_ascii=False).encode()
    headers = {"Set-Cookie": cookie} if cookie else {}
    handler.respond("application/json; charset=utf-8", body, status, headers)


def cookie(handler, value, age):
    secure = "; Secure" if handler.headers.get("X-Forwarded-Proto", "").lower() == "https" else ""
    return f"{COOKIE}={value}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}{secure}"


def body(handler, cap, mime=None):
    if mime and handler.headers.get_content_type() != mime:
        raise ValueError("요청 형식을 확인해 주세요.")
    length = int(handler.headers.get("Content-Length", "0"))
    if not 0 < length <= cap:
        raise ValueError("파일이나 저장 데이터가 허용 크기를 초과했습니다.")
    return handler.rfile.read(length)


def read_json(handler):
    data = json.loads(body(handler, 512_000, "application/json"))
    if not isinstance(data, dict):
        raise ValueError("저장 데이터를 확인해 주세요.")
    return data


def login(db, handler):
    attempt = read_json(handler).get("password")
    if not isinstance(attempt, str) or len(attempt) > 256:
        raise ValueError("비밀번호를 확인해 주세요.")
    now = int(time.time())
    client = handler.client_address[0]
    db.execute("DELETE FROM attempts WHERE expires <= ?", (now,))
    recent = db.execute("SELECT failures FROM attempts WHERE client=?", (client,)).fetchone()
    if recent and recent[0] >= 8:
        reply(handler, {"error": "로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요."}, 429)
        return
    correct = (PRIVATE / "admin-password").read_text().strip()
    if not secrets.compare_digest(attempt.encode(), correct.encode()):
        db.execute("INSERT INTO attempts VALUES (?,1,?) ON CONFLICT(client) DO UPDATE SET failures=failures+1", (client, now + 120))
        reply(handler, {"error": "비밀번호를 확인해 주세요."}, 401)
        return
    raw = secrets.token_urlsafe(32)
    db.execute("DELETE FROM attempts WHERE client=?", (client,))
    db.execute("DELETE FROM sessions WHERE expires<=?", (now,))
    db.execute("INSERT INTO sessions VALUES (?,?)", (digest(raw), now + 28800))
    db.commit()
    reply(handler, {"ok": True}, cookie=cookie(handler, raw, 28800))


def project_data(data):
    title, source, cards = data.get("title"), data.get("source"), data.get("cards")
    if not isinstance(title, str) or len(title) > 300 or not isinstance(source, str) or len(source) > 2500:
        raise ValueError("기사 제목과 주소의 길이를 확인해 주세요.")
    if source and (urlsplit(source).scheme not in {"http", "https"} or not urlsplit(source).netloc):
        raise ValueError("기사 주소는 HTTP 또는 HTTPS 주소를 입력해 주세요.")
    if not isinstance(cards, list) or len(cards) != 4 or any(not isinstance(c, dict) or not isinstance(c.get("layers"), list) or len(c["layers"]) > 30 for c in cards):
        raise ValueError("카드 네 장과 카드별 레이어를 확인해 주세요.")
    return {"title": title, "source": source, "cards": cards}


def projects(db, handler, method, identifier=None):
    if method == "GET":
        if not identifier:
            rows = db.execute("SELECT id, data, revision, updated FROM projects ORDER BY updated DESC, id")
            reply(handler, [{"id": id, "title": json.loads(data)["title"], "revision": rev, "updated": date} for id, data, rev, date in rows])
            return
        row = db.execute("SELECT data, revision FROM projects WHERE id=?", (identifier,)).fetchone()
        if row:
            reply(handler, {**json.loads(row[0]), "id": identifier, "revision": row[1]})
            return
    elif method == "POST":
        data = read_json(handler)
        saved = project_data(data)
        encoded = json.dumps(saved, ensure_ascii=False)
        now = int(time.time())
        if identifier:
            revision = data.get("revision")
            if type(revision) is not int:
                raise ValueError("저장 버전이 올바르지 않습니다.")
            updated = db.execute("UPDATE projects SET data=?,revision=revision+1,updated=? WHERE id=? AND revision=?", (encoded, now, identifier, revision))
            if not updated.rowcount:
                reply(handler, {"error": "다른 화면에서 저장됐습니다. 최신 버전을 다시 불러와 주세요."}, 409)
                return
        else:
            identifier, revision = uuid4().hex, 0
            db.execute("INSERT INTO projects VALUES (?,?,1,?)", (identifier, encoded, now))
        db.commit()
        reply(handler, {**saved, "id": identifier, "revision": revision + 1})
        return
    elif method == "DELETE" and identifier:
        db.execute("DELETE FROM projects WHERE id=?", (identifier,))
        db.commit()
        reply(handler, {"ok": True})
        return
    reply(handler, {"error": "저장된 카드를 찾지 못했습니다."}, 404)


def image_type(data):
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        return 'image/png'
    if data.startswith(b'\xff\xd8\xff'):
        return 'image/jpeg'
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return 'image/webp'
    raise ValueError("PNG, JPEG 또는 WebP 이미지만 올릴 수 있습니다.")


def assets(db, handler, method, identifier=None):
    if method == "POST" and not identifier:
        if handler.headers.get("X-Card-Upload") != "1":
            raise ValueError("이미지 업로드 형식을 확인해 주세요.")
        data = body(handler, MAX_IMAGE)
        mime = image_type(data)
        finished = handler.headers.get("X-Card-Finished") == "1"
        if finished and mime != 'image/png':
            raise ValueError("완성 파일은 PNG여야 합니다.")
        identifier = uuid4().hex
        file = PRIVATE / "images" / identifier
        file.write_bytes(data)
        try:
            db.execute("INSERT INTO assets VALUES (?,?,?)", (identifier, mime, finished))
            db.commit()
        except sqlite3.Error:
            file.unlink(missing_ok=True)
            raise
        reply(handler, {"id": identifier}, 201)
        return
    if method == "GET" and identifier:
        sample = SEED.fullmatch(identifier)
        if sample:
            handler.respond("image/png", (ROOT / "card-news" / f"0{sample[1]}.png").read_bytes())
            return
        row = db.execute("SELECT mime, finished FROM assets WHERE id=?", (identifier,)).fetchone()
        if row:
            headers = {"Content-Disposition": 'attachment; filename="sarang-card.png"'} if row[1] else {}
            handler.respond(row[0], (PRIVATE / "images" / identifier).read_bytes(), headers=headers)
            return
    reply(handler, {"error": "이미지를 찾지 못했습니다."}, 404)


def handle(handler, method, path):
    try:
        with closing(connect()) as db, db:
            if method != "GET" and handler.headers.get("Sec-Fetch-Site") not in (None, "same-origin", "none"):
                reply(handler, {"error": "관리자 화면에서 다시 요청해 주세요."}, 403)
                return
            if path == "/admin/login" and method == "GET":
                handler.respond("text/html; charset=utf-8", (STATIC / "login.html").read_bytes())
            elif path == "/api/admin/login" and method == "POST":
                login(db, handler)
            elif not authenticated(db, handler):
                if path in ("/admin", "/admin/") and method == "GET":
                    handler.respond("text/plain; charset=utf-8", b"", 303, {"Location": "/admin/login"})
                else:
                    reply(handler, {"error": "관리자 로그인이 필요합니다."}, 401)
            elif path == "/api/admin/logout" and method == "POST":
                read_json(handler)
                db.execute("DELETE FROM sessions WHERE token=?", (token(handler),))
                db.commit()
                reply(handler, {"ok": True}, cookie=cookie(handler, "", 0))
            elif path in ("/admin", "/admin/", "/admin/editor.js", "/admin/editor.css") and method == "GET":
                filename = path.rsplit('/', 1)[-1] or 'index.html'
                if filename == 'admin':
                    filename = 'index.html'
                mime = {"html": "text/html", "js": "text/javascript", "css": "text/css"}[filename.rsplit('.', 1)[-1]]
                handler.respond(mime + "; charset=utf-8", (STATIC / filename).read_bytes())
            else:
                match = re.fullmatch(r"/api/admin/(projects|assets)(?:/([0-9a-f]{32}|example-0[1-4]))?", path)
                if not match or match[1] == 'projects' and match[2] and not IDENTIFIER.fullmatch(match[2]):
                    reply(handler, {"error": "관리자 주소를 찾지 못했습니다."}, 404)
                else:
                    (projects if match[1] == 'projects' else assets)(db, handler, method, match[2])
    except (ValueError, TypeError) as error:
        reply(handler, {"error": str(error)}, 400)
    except (OSError, sqlite3.Error):
        reply(handler, {"error": "관리자 저장소를 읽거나 쓰지 못했습니다."}, 500)
