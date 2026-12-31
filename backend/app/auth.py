import asyncio
from concurrent.futures import ThreadPoolExecutor
import datetime
import secrets

import bcrypt
import jwt

from app.config import settings


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, hashed: str) -> bool:
    return bcrypt.checkpw(password.encode(), hashed.encode())


# Keep CPU-heavy password work off the event loop and out of the default
# executor used by other requests for filesystem and network operations.
_password_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="bcrypt")


async def hash_password_async(password: str) -> str:
    return await asyncio.get_running_loop().run_in_executor(_password_pool, hash_password, password)


async def verify_password_async(password: str, hashed: str) -> bool:
    return await asyncio.get_running_loop().run_in_executor(_password_pool, verify_password, password, hashed)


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
