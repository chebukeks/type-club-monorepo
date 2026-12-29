"""Exercise upload limits using an isolated filesystem and simulated usage."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch

from fastapi import HTTPException

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://localhost/test")
os.environ.setdefault("JWT_SECRET_KEY", "local-test-placeholder-not-for-production")

from app.routers import images


class UploadBoundaries(unittest.IsolatedAsyncioTestCase):
    async def test_exact_limits_and_one_byte_over(self):
        limits = SimpleNamespace(image_mb=10, article_mb=500, user_mb=0, server_mb=0)
        used = (limits.article_mb - limits.image_mb) * images.MIB
        db = SimpleNamespace(execute=AsyncMock(), add=Mock(), get=AsyncMock(return_value=limits),
                             scalar=AsyncMock(return_value=used),
                             commit=AsyncMock(), refresh=AsyncMock())
        payload = b"\x89PNG\r\n\x1a\n".ljust(limits.image_mb * images.MIB, b"\x00")

        async def upload(content):
            return await images.save_image_record(1, 1, "example.png", "image/png", content, db)

        with TemporaryDirectory() as folder, patch.object(images.settings, "uploads_dir", folder):
            result = await upload(payload)
            self.assertEqual(Path(result.file_path).stat().st_size, len(payload))
            with self.assertRaises(HTTPException) as size:
                await upload(payload + b"x")
            self.assertEqual("image_limit", size.exception.detail)
            db.scalar.return_value = used + 1
            with self.assertRaises(HTTPException) as quota:
                await upload(payload)
            self.assertEqual("article_limit", quota.exception.detail)
            self.assertEqual(len(list(Path(folder).rglob("*.png"))), 1)
            db.commit.assert_awaited_once()
