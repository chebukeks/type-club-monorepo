import asyncio
import io
import os
import unittest
from html import escape
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import AsyncMock, Mock, patch

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://localhost/test")
os.environ.setdefault("JWT_SECRET_KEY", "local-test-placeholder-not-for-production")

from app.article_cover import ARTICLE_MARKDOWN, opening_image, published_cover_url
from app.models import Article, User
from app.routers import og, og_image
from app.site_previews import PAGES


class SitePreviews(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(TemporaryDirectory())
        index = Path(temp) / "index.html"
        index.write_text(
            '<html><head><title>Type Club</title></head><body><div id="root"></div>'
            '<script type="module" src="/assets/index.js"></script></body></html>',
            encoding="utf-8",
        )
        self.enterContext(patch.object(og.settings, "web_index_path", str(index)))
        self.enterContext(patch.object(og.settings, "frontend_url", "https://example.com"))
        app = FastAPI()
        app.include_router(og.router)
        app.include_router(og_image.router)
        self.session = AsyncMock()
        app.dependency_overrides[og.get_session] = lambda: self.session
        self.client = TestClient(app)

    def test_site_previews_match_spa_crawlers_and_images(self):
        self.session.execute.return_value = Mock(all=Mock(return_value=[]))
        for key, preview in PAGES.items():
            path = f"/api/og/site/page/{key}"
            for lang, (title, description) in (("ru", preview.ru), ("en", preview.en)):
                with self.subTest(key=key, lang=lang):
                    image_path = f"/api/og-image/site/page/{key}?lang={lang}"
                    if key == "landing":
                        image_path += "&v=2"
                    for spa in (True, False):
                        response = self.client.get(path, params={"spa": spa, "token": "private-value"},
                                                   headers={"Accept-Language": lang})
                        self.assertEqual(response.status_code, 200)
                        self.assertEqual('id="root"' in response.text, spa)
                        self.assertNotIn("private-value", response.text)
                        head = response.text.split("</head>")[0]
                        self.assertEqual(head.count("<title>"), 1)
                        self.assertIn(f'property="og:title" content="{title}"', head)
                        self.assertIn(f'property="og:description" content="{description}"', head)
                        self.assertIn(f'property="og:url" content="https://example.com{preview.path}"', head)
                        self.assertIn(f'name="description" content="{description}"', head)
                        self.assertIn(f'name="twitter:description" content="{description}"', head)
                        self.assertIn(f'property="og:image" content="https://example.com{escape(image_path)}"', head)
                        self.assertIn(f'name="twitter:image" content="https://example.com{escape(image_path)}"', head)
                        self.assertEqual("noindex" in head, not preview.indexable)
                    image = self.client.get(image_path)
                    self.assertEqual(image.headers["content-type"], "image/png")
                    with Image.open(io.BytesIO(image.content)) as card:
                        self.assertEqual(card.size, (1200, 630))
                        if key == "landing":
                            expected = og_image.ASSETS_DIR / f"landing-{lang}.png"
                            self.assertEqual(image.content, expected.read_bytes())
                        else:
                            self.assertEqual(card.getpixel((0, 0)), (99, 123, 229))

    def test_explicit_language_overrides_bot_header_for_every_site_card(self):
        self.session.execute.return_value = Mock(all=Mock(return_value=[]))
        for key, preview in PAGES.items():
            for lang, header, copy in (("ru", "en-US", preview.ru), ("en", "ru", preview.en)):
                for spa in (True, False):
                    with self.subTest(key=key, lang=lang, spa=spa):
                        response = self.client.get(f"/api/og/site/page/{key}",
                            params={"lang": lang, "spa": spa, "token": "private-value"},
                            headers={"Accept-Language": header})
                        self.assertEqual(response.status_code, 200)
                        self.assertNotIn("private-value", response.text)
                        self.assertIn(f'property="og:title" content="{copy[0]}"', response.text)
                        self.assertIn(f'name="twitter:description" content="{copy[1]}"', response.text)
                        self.assertIn(f'property="og:url" content="https://example.com{preview.path}?lang={lang}"', response.text)
                        self.assertIn(f'/api/og-image/site/page/{key}?lang={lang}', response.text)

    def test_invalid_language_falls_back_to_header(self):
        for header, lang in (("en-US", "en"), ("de", "ru"), ("", "ru")):
            page = self.client.get("/api/og/site/page/download?lang=unknown",
                                   headers={"Accept-Language": header})
            self.assertIn(f'/api/og-image/site/page/download?lang={lang}', page.text)
            self.assertNotIn("unknown", page.text)

    def test_localized_profiles_use_separate_image_caches(self):
        author = User(id=1, nickname="author", bio="Мой текст")
        keys = set()
        for lang, label in (("en", "1 publication"), ("ru", "1 публикация")):
            self.session.execute.side_effect = [
                Mock(scalar_one_or_none=Mock(return_value=author)),
                Mock(all=Mock(return_value=[("Example", "story")])),
                Mock(scalar_one_or_none=Mock(return_value=author)),
                Mock(scalars=Mock(return_value=Mock(all=Mock(return_value=[Article()])))),
            ]
            response = self.client.get(f"/api/og/author?lang={lang}")
            self.assertIn(f"{label}. Мой текст", response.text)
            self.assertIn(f"/api/og-image/author?lang={lang}", response.text)
            with patch.object(og_image, "_get_cached", return_value=None), \
                 patch.object(og_image, "_set_cached") as cache, \
                 patch.object(og_image, "_render_profile_card", return_value=b"png") as render:
                self.assertEqual(self.client.get(f"/api/og-image/author?lang={lang}").status_code, 200)
                self.assertEqual(render.call_args.kwargs["lang"], lang)
                keys.add(cache.call_args.args[0])
        self.assertEqual(len(keys), 2)

    def test_missing_page_uses_localized_public_fallback(self):
        self.session.execute.return_value = Mock(scalar_one_or_none=Mock(return_value=None))
        response = self.client.get("/api/og/missing?lang=en&token=private-value")
        self.assertEqual(response.status_code, 404)
        self.assertIn("/api/og-image/site/page/home?lang=en", response.text)
        self.assertNotIn("private-value", response.text)

    def test_article_language_keeps_author_text(self):
        self.session.execute.side_effect = [
            Mock(scalar_one_or_none=Mock(return_value=User(id=1, nickname="author"))),
            Mock(scalar_one_or_none=Mock(return_value=Article(
                access_state="public", published_title="Заметка", published_content="Текст $x$"))),
        ]
        page = self.client.get("/api/og/author/story?lang=en")
        self.assertIn('property="og:title" content="Заметка"', page.text)
        self.assertIn("Текст [formula]", page.text)
        self.assertIn('By <a href="/author">author</a>', page.text)

    def test_site_preview_routes_and_pagination(self):
        for prefix in ("og", "og-image"):
            self.assertEqual(self.client.head(f"/api/{prefix}/site/page/home").status_code, 200)
            self.assertEqual(self.client.get(f"/api/{prefix}/site/page/unknown").status_code, 404)
        self.session.execute.return_value = Mock(all=Mock(return_value=[("Story", "story", "author")] * 21))
        listing = self.client.get("/api/og/site/page/articles?page=2")
        self.assertIn('href="/author/story"', listing.text)
        self.assertIn('href="/articles?page=3"', listing.text)
        self.assertIn('href="https://example.com/articles?page=2"', listing.text)
        listing = self.client.get("/api/og/site/page/articles?page=2&lang=en")
        self.assertIn('href="/articles?page=3&amp;lang=en">Next page', listing.text)
        self.assertIn('href="https://example.com/articles?page=2&amp;lang=en"', listing.text)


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
    async def test_external_opening_image_in_cards_and_metadata(self):
        url = "https://images.example.com/cover.jpeg?x=1&y=2"
        article = Article(access_state="link", published_title="Story", published_content=f"\n![]({url})\n\n> Intro")
        self.assertEqual(published_cover_url(article), url)
        session = AsyncMock()
        session.execute.side_effect = [
            Mock(scalar_one_or_none=Mock(return_value=User(id=1, nickname="author"))),
            Mock(scalar_one_or_none=Mock(return_value=article)),
        ]
        response = await og.og_article("author", "story", Mock(query_params={}, headers={}), session)
        head = response.body.decode().split("</head>")[0]
        for tag in ("og:image", "twitter:image"):
            self.assertRegex(head, rf'"{tag}" content="[^"]+/api/og-image/author/story"')
        self.assertIn('property="og:image:width" content="1200"', head)

        source = io.BytesIO()
        Image.new("RGB", (800, 600), "white").save(source, format="PNG")
        session.execute.side_effect = [
            Mock(scalar_one_or_none=Mock(return_value=User(id=1, nickname="author"))),
            Mock(scalar_one_or_none=Mock(return_value=article)),
        ]
        with (
            patch.object(og_image, "_download_cover", return_value=source.getvalue()) as download,
            patch.object(og_image, "_get_cached", return_value=None),
            patch.object(og_image, "_set_cached") as cache,
        ):
            response = await og_image.og_image_article("author", "story", session)
        download.assert_awaited_once_with(url)
        cache.assert_called_once()
        with Image.open(io.BytesIO(response.body)) as card:
            self.assertEqual(card.size, (1200, 630))
            self.assertEqual(card.getpixel((0, 0)), og_image.BG_OUTER)
            self.assertEqual(card.getpixel((80, 260)), (89, 89, 89))
            for text_area in ((84, 84, 300, 184), (172, 478, 350, 540)):
                self.assertEqual(card.crop(text_area).getextrema(), ((89, 255),) * 3)

    def test_cover_parser_skips_article_body_and_reuses_opening(self):
        url = "/uploads/articles/8/cover.webp"
        opening = f"![Opening]({url})"
        with patch.object(ARTICLE_MARKDOWN, "parse", wraps=ARTICLE_MARKDOWN.parse) as parse:
            for body in ("first", "second"):
                self.assertEqual(opening_image(opening + "\n\n" + body * 10000), url)
            parse.assert_called_once_with(opening)

    async def test_uploaded_image_as_first_block_or_after_heading(self):
        image_url = "/uploads/articles/1/cover.png"
        image_md = f'![Cover]({image_url} "Title")'
        with TemporaryDirectory() as uploads, patch.object(og_image.settings, "uploads_dir", uploads):
            path = Path(uploads) / "articles" / "1" / "cover.png"
            path.parent.mkdir(parents=True)
            Image.new("RGB", (800, 600), (255, 255, 255)).save(path)

            for opening in ("", "## Heading\n\n", "Heading\n=======\n\n"):
                with self.subTest(opening=opening):
                    background = await og_image._load_article_background(published_cover_url(
                        Article(access_state='public', published_content=opening + image_md)))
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

    async def test_unavailable_cover_falls_back(self):
        self.assertIsNone(await og_image._load_article_background("/uploads/articles/1/missing.png"))
        with patch.object(og_image, "_download_cover", side_effect=httpx.ConnectError("unavailable")):
            self.assertIsNone(await og_image._load_article_background("https://example.com/cover.png"))

    async def test_cover_connection_uses_validated_address_and_blocks_private_dns(self):
        loop = asyncio.get_running_loop()
        with patch.object(loop, "getaddrinfo", return_value=[(0, 0, 0, "", ("127.0.0.1", 443))]):
            with self.assertRaises(ValueError):
                await og_image._public_cover_address(httpx.URL("https://images.example.com/a.png"))

        def serve(request):
            self.assertEqual(request.url.host, "93.184.215.14")
            self.assertEqual(request.headers["Host"], "images.example.com")
            self.assertEqual(request.extensions["sni_hostname"], "images.example.com")
            return httpx.Response(200, stream=httpx.ByteStream(b"image"))

        with (
            patch.object(loop, "getaddrinfo", return_value=[(0, 0, 0, "", ("93.184.215.14", 443))]),
            patch.object(og_image.httpx, "AsyncClient", return_value=httpx.AsyncClient(
                transport=httpx.MockTransport(serve))),
        ):
            self.assertEqual(await og_image._download_cover("https://images.example.com/a.png"), b"image")

    def test_published_cover_from_configured_web_origin(self):
        path = "/uploads/articles/26/cover.png"
        article = Article(access_state="public", published_content=f"![Cover](http://localhost:5173{path})")
        with patch.object(og_image.settings, "frontend_url", "http://localhost:5173"):
            self.assertEqual(published_cover_url(article), path)
            article.published_content = f"![Cover](http://localhost:5174{path})"
            self.assertIsNone(published_cover_url(article))
