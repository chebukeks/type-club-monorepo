import io
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from PIL import Image

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://localhost/test")
os.environ.setdefault("JWT_SECRET_KEY", "local-test-placeholder-not-for-production")

from app.article_cover import opening_image, published_cover_url
from app.models import Article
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


class PreviewBackground(unittest.IsolatedAsyncioTestCase):
    async def test_uploaded_image_as_first_block_or_after_heading(self):
        image_url = "/uploads/articles/1/cover.png"
        image_md = f'![Cover]({image_url} "Title")'
        with TemporaryDirectory() as uploads, patch.object(og_image.settings, "uploads_dir", uploads):
            path = Path(uploads) / "articles" / "1" / "cover.png"
            path.parent.mkdir(parents=True)
            Image.new("RGB", (800, 600), (255, 255, 255)).save(path)

            for opening in ("", "## Heading\n\n", "Heading\n=======\n\n"):
                with self.subTest(opening=opening):
                    background = og_image._load_article_background(opening + image_md)
                    self.assertIsNotNone(background)
                    data = await og_image._render_article_card("Title", "author", background=background)
                    with Image.open(io.BytesIO(data)) as card:
                        self.assertEqual(card.size, (1200, 630))
                        self.assertEqual(card.getpixel((0, 0)), og_image.BG_OUTER)
                        self.assertEqual(card.getpixel((80, 260)), (89, 89, 89))
                        for text_area in ((84, 84, 300, 184), (172, 478, 350, 540)):
                            self.assertEqual(card.crop(text_area).getextrema(), ((89, 255),) * 3)

    def test_images_after_other_content_do_not_qualify(self):
        image_md = "![Cover](/uploads/articles/1/cover.png)"
        for opening in (
            "Paragraph\n\n",
            "# Heading\n\nParagraph\n\n",
            "# One\n\n## Two\n\n",
            "```\n",
            "> ",
        ):
            with self.subTest(opening=opening):
                self.assertIsNone(opening_image(opening + image_md))

    def test_missing_and_external_images_fall_back(self):
        for url in ("/uploads/articles/1/missing.png", "https://example.com/uploads/articles/1/cover.png"):
            with self.subTest(url=url):
                self.assertIsNone(og_image._load_article_background(f"![Cover]({url})"))

    def test_published_cover_from_configured_web_origin(self):
        path = "/uploads/articles/26/cover.png"
        article = Article(access_state="public", published_content=f"![Cover](http://localhost:5173{path})")
        with patch.object(og_image.settings, "frontend_url", "http://localhost:5173"):
            self.assertEqual(published_cover_url(article), path)
            article.published_content = f"![Cover](http://localhost:5174{path})"
            self.assertIsNone(published_cover_url(article))
