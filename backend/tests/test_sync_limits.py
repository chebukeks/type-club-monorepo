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
        used = SimpleNamespace(file_size=images.MAX_ARTICLE_STORAGE - images.MAX_IMAGE_SIZE)
        query = Mock()
        query.scalars.return_value.all.return_value = [used]
        db = SimpleNamespace(execute=AsyncMock(return_value=query), add=Mock(),
                             commit=AsyncMock(), refresh=AsyncMock())
        payload = b"\x89PNG\r\n\x1a\n".ljust(images.MAX_IMAGE_SIZE, b"\x00")

        async def upload(content):
            return await images.save_image_record(1, 1, "example.png", "image/png", content, db)

        with TemporaryDirectory() as folder, patch.object(images.settings, "uploads_dir", folder):
            result = await upload(payload)
            self.assertEqual(Path(result.file_path).stat().st_size, len(payload))
            with self.assertRaises(HTTPException) as size:
                await upload(payload + b"x")
            self.assertIn("File too large", size.exception.detail)
            used.file_size += 1
            with self.assertRaises(HTTPException) as quota:
                await upload(payload)
            self.assertIn("quota", quota.exception.detail)
            self.assertEqual(len(list(Path(folder).rglob("*.png"))), 1)
            db.commit.assert_awaited_once()
