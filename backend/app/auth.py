import os
import secrets
from datetime import datetime, timedelta, timezone
import jwt
from jwt import PyJWTError as JWTError
from passlib.context import CryptContext
from fastapi import Depends, HTTPException, Request, Response, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session
from . import models
from .database import get_db
from .config import _is_production

_INSECURE_SECRET_VALUES = {
    "dev-secret-key-" + "CHANGE-in-production",
    "generate-a-long-random-string-here",
    "change-this-secret-key-in-production",
}


_DEV_KEY_FILE = os.path.join(os.path.dirname(__file__), "..", ".dev_secret_key")


def _load_secret_key() -> str:
    secret_key = os.getenv("SECRET_KEY")
    if secret_key and secret_key not in _INSECURE_SECRET_VALUES:
        return secret_key
    if _is_production():
        raise RuntimeError(
            "SECRET_KEY must be set to a strong unique value in production"
        )
    key_path = os.path.abspath(_DEV_KEY_FILE)
    if os.path.exists(key_path):
        with open(key_path) as f:
            stored = f.read().strip()
        if stored:
            return stored
    new_key = secrets.token_urlsafe(32)
    try:
        with open(key_path, "w") as f:
            f.write(new_key)
    except OSError:
        pass
    return new_key


SECRET_KEY = _load_secret_key()
ALGORITHM = "HS256"

# ---------------------------------------------------------------------------
# Password policy
# ---------------------------------------------------------------------------

_COMMON_PASSWORDS = frozenset({
    "password", "password1", "password123",
    "admin", "admin123", "admin@1234",
    "letmein", "welcome", "qwerty", "123456", "12345678",
    "changeme", "secret", "master", "dragon", "monkey",
})

_MIN_PASSWORD_LEN = 10


def validate_password(password: str, *, min_length: int = _MIN_PASSWORD_LEN) -> None:
    """Raise HTTPException 422 if password does not meet policy."""
    if len(password) < min_length:
        raise HTTPException(
            status_code=422,
            detail=f"Password must be at least {min_length} characters",
        )
    if password.lower() in _COMMON_PASSWORDS:
        raise HTTPException(
            status_code=422,
            detail="Password is too common — choose a unique password",
        )
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 8          # 8 hours (default)
# Remember me = ~forever. Browsers cap cookie lifetime at 400 days, so that is the real ceiling.
ACCESS_TOKEN_EXPIRE_REMEMBER = 60 * 24 * 400

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login", auto_error=False)

SESSION_COOKIE = "sic_session"
CSRF_HEADER = "x-requested-with"
_SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def set_session_cookie(request: Request, response: Response, token: str, remember: bool = False) -> None:
    """Browser session: HttpOnly so XSS cannot read the JWT; Strict so other sites cannot send it."""
    minutes = ACCESS_TOKEN_EXPIRE_REMEMBER if remember else ACCESS_TOKEN_EXPIRE_MINUTES
    response.set_cookie(
        SESSION_COOKIE, token, max_age=minutes * 60, httponly=True, samesite="strict",
        secure=request.url.scheme == "https", path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(SESSION_COOKIE, path="/")


def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def create_access_token(
    data: dict,
    expires_delta: timedelta | None = None,
    remember: bool = False,
) -> str:
    if expires_delta is None:
        expires_delta = timedelta(
            minutes=ACCESS_TOKEN_EXPIRE_REMEMBER if remember else ACCESS_TOKEN_EXPIRE_MINUTES
        )
    to_encode = {**data, "remember": remember}
    to_encode["exp"] = datetime.now(timezone.utc) + expires_delta
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)


MFA_CHALLENGE_EXPIRE_MINUTES = 5


def create_mfa_challenge_token(username: str, remember: bool = False) -> str:
    payload = {
        "sub": username,
        "remember": remember,
        "type": "mfa_challenge",
        "exp": datetime.now(timezone.utc) + timedelta(minutes=MFA_CHALLENGE_EXPIRE_MINUTES),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def verify_mfa_challenge_token(token: str) -> tuple[str, bool]:
    exc = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or expired MFA session",
    )
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        if payload.get("type") != "mfa_challenge":
            raise exc
        username: str = payload.get("sub", "")
        if not username:
            raise exc
        return username, bool(payload.get("remember"))
    except JWTError:
        raise exc


def get_current_user(
    request: Request,
    bearer: str | None = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> models.User:
    exc = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Not authenticated",
        headers={"WWW-Authenticate": "Bearer"},
    )
    token = bearer
    if not token:
        token = request.cookies.get(SESSION_COOKIE)
        # Cookie auth is ambient, so state-changing calls need a header a cross-site form cannot send.
        if token and request.method not in _SAFE_METHODS and not request.headers.get(CSRF_HEADER):
            raise HTTPException(status_code=403, detail="Missing CSRF header")
    if not token:
        raise exc
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        if payload.get("type") == "mfa_challenge":
            raise exc  # challenge tokens are not access tokens
        username: str = payload.get("sub", "")
        if not username:
            raise exc
    except JWTError:
        raise exc

    user = db.query(models.User).filter(models.User.username == username).first()
    if not user or not user.is_active:
        raise exc
    return user


def require_perm(feature: str, action: str):
    """
    Dependency factory for granular per-feature/action guards.
    Uses the additive-overlay permission system (role baseline + group + user grants).
    Back-compat: existing role strings satisfy the same access they did before.
    """
    from .permissions import has_perm  # local import to avoid circular

    def _dep(user: models.User = Depends(get_current_user)) -> models.User:
        if not has_perm(user, feature, action):
            raise HTTPException(
                status_code=403,
                detail=f"Permission required: {feature}:{action}",
            )
        return user

    _dep.__name__ = f"require_perm_{feature}_{action}"
    return _dep
