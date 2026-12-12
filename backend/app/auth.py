import datetime
import secrets

import bcrypt
import jwt

from app.config import settings


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, hashed: str) -> bool:
    return bcrypt.checkpw(password.encode(), hashed.encode())


def create_jwt(
    user_id: int, session_id: str, issued_at: datetime.datetime, expires_at: datetime.datetime
) -> str:
    payload = {
        "sub": str(user_id),
        "iat": issued_at,
        "exp": expires_at,
        "sid": session_id,
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm="HS256")


def decode_jwt(token: str) -> dict | None:
    try:
        return jwt.decode(
            token,
            settings.jwt_secret_key,
            algorithms=["HS256"],
            options={"require": ["sub", "iat", "exp"]},
        )
    except jwt.InvalidTokenError:
        return None


def generate_token() -> str:
    return secrets.token_hex(32)


def generate_verification_code() -> str:
    return f"{secrets.randbelow(900000) + 100000}"
