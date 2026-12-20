import os
import unittest
from unittest.mock import patch

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://localhost/test")
os.environ.setdefault("JWT_SECRET_KEY", "local-test-placeholder-not-for-production")

from app.routers import og_image


class PreviewTitles(unittest.TestCase):
    def test_cjk_faces(self):
        for title, face in [("Type Club 한글", 1), ("かな", 0), ("中文", 2)]:
            with self.subTest(title=title), patch.object(og_image.ImageFont, "truetype") as load:
                og_image._title_font(title, 64)
                load.assert_called_once_with(
                    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc", 64, index=face)

    def test_unbroken_title_fits_three_lines(self):
        font = og_image._get_font(44)
        lines = og_image._title_lines("abcdefghij" * 20, font, 280)
        self.assertEqual(len(lines), 3)
        self.assertTrue(lines[-1].endswith("…"))
        for line in lines:
            self.assertLessEqual(font.getlength(line), 281)
