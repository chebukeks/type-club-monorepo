"""Environment settings take precedence over the owner's encrypted SMTP profile."""
import base64
import re
from typing import Literal

from cryptography.fernet import Fernet, InvalidToken
from pydantic import BaseModel, EmailStr, Field, SecretStr, field_validator
from sqlalchemy import select

from app.config import settings
from app.models import MailConfig


class Profile(BaseModel):
    host: str = Field(min_length=1, max_length=253)
    port: int = Field(ge=1, le=65535)
    mode: Literal["tls", "starttls", "relay"]
    sender: EmailStr
    username: str = Field(default="", max_length=255)
    password: SecretStr = SecretStr("")

    @field_validator("host")
    @classmethod
    def hostname(cls, value):
        if not all(re.fullmatch(r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?", label)
                   for label in value.split(".")):
            raise ValueError("Invalid SMTP hostname")
        return value.lower()

    def public(self):
        return self.model_dump(exclude={"password"})

    def destination(self):
        return self.host, self.port, self.mode, self.username


def cipher():
    if not re.fullmatch(r"[0-9a-fA-F]{64}", settings.smtp_encryption_key):
        return None
    return Fernet(base64.urlsafe_b64encode(bytes.fromhex(settings.smtp_encryption_key)))


def seal(profile: Profile) -> str:
    import json
    key = cipher()
    if not key:
        raise ValueError("Missing SMTP encryption key")
    data = dict(profile.public(), password=profile.password.get_secret_value())
    return key.encrypt(json.dumps(data).encode()).decode()


def unseal(row: MailConfig) -> Profile:
    key = cipher()
    if not key:
        raise ValueError("Missing SMTP encryption key")
    try:
        return Profile.model_validate_json(key.decrypt(row.encrypted.encode()))
    except (InvalidToken, ValueError):
        raise ValueError("Cannot load SMTP profile") from None


async def enabled(db) -> bool:
    return bool(settings.smtp_host or (cipher() and await db.scalar(
        select(MailConfig.id).where(MailConfig.id == 1)
    )))
