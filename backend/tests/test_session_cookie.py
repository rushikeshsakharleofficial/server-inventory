"""Browser sessions: HttpOnly cookie login, CSRF header on writes, logout, upload magic bytes."""
import uuid

import pytest
from fastapi.testclient import TestClient

from app import auth, models
from app.database import SessionLocal
from app.limiter import limiter
from app.main import app

PW = "Cookie-Passw0rd!x"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(limiter, "enabled", False)
    name = f"ck-{uuid.uuid4().hex[:8]}"
    db = SessionLocal()
    db.add(models.User(username=name, hashed_password=auth.hash_password(PW), role="admin"))
    db.commit()
    db.close()
    with TestClient(app) as c:
        c.username = name
        yield c


def _login(c):
    return c.post("/api/auth/login", data={"username": c.username, "password": PW})


def test_login_sets_httponly_strict_cookie(client):
    r = _login(client)
    assert r.status_code == 200
    cookie = r.headers["set-cookie"].lower()
    assert "sic_session=" in cookie and "httponly" in cookie and "samesite=strict" in cookie


def test_cookie_authenticates_reads_but_writes_need_csrf_header(client):
    _login(client)
    assert client.get("/api/auth/me").status_code == 200
    assert client.post("/api/auth/logout").status_code == 204  # public, no cookie required
    _login(client)
    # state-changing call authenticated only by cookie, no header -> blocked
    r = client.delete("/api/branding/logo")
    assert r.status_code == 403 and r.json()["detail"] == "Missing CSRF header"
    r = client.delete("/api/branding/logo", headers={"X-Requested-With": "sic"})
    assert r.status_code != 403


def test_logout_clears_cookie(client):
    _login(client)
    r = client.post("/api/auth/logout", headers={"X-Requested-With": "sic"})
    assert r.status_code == 204
    client.cookies.clear()
    assert client.get("/api/auth/me").status_code == 401


def test_bearer_still_works_without_csrf_header(client):
    token = auth.create_access_token({"sub": client.username})
    r = client.delete("/api/branding/logo", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code != 403


def test_branding_rejects_mismatched_magic_bytes(client):
    _login(client)
    r = client.post(
        "/api/branding/logo",
        files={"file": ("x.png", b"<svg onload=alert(1)>", "image/png")},
        headers={"X-Requested-With": "sic"},
    )
    assert r.status_code == 400


def test_remember_me_cookie_is_long_lived_and_survives_mfa_challenge(client):
    r = client.post("/api/auth/login", data={"username": client.username, "password": PW, "remember_me": "true"})
    assert "max-age=34560000" in r.headers["set-cookie"].lower()  # 400 days
    tok = auth.create_mfa_challenge_token(client.username, remember=True)
    assert auth.verify_mfa_challenge_token(tok) == (client.username, True)
    assert auth.verify_mfa_challenge_token(auth.create_mfa_challenge_token("x")) == ("x", False)
