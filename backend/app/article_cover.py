import re
from functools import lru_cache
from urllib.parse import unquote, urlsplit

from markdown_it import MarkdownIt

from app.config import settings
from app.models import Article
from app.publication import reader_content


ARTICLE_MARKDOWN = MarkdownIt("commonmark", {"html": True}).disable("code").enable("table")
ARTICLE_UPLOAD_PATH = re.compile(r"/uploads/articles/[0-9]+/[a-z0-9_-]+\.(?:jpe?g|png|gif|webp)", re.IGNORECASE)


def opening_image(source: str) -> str | None:
    # List requests only need the opening blocks. Bound both parser work and cache keys.
    prefix = source[:4096]
    start = prefix.find("![")
    if start < 0:
        return None
    end = prefix.find("\n\n", start)
    if end >= 0 and "](" in prefix[start:end]:
        prefix = prefix[:end]
    return _parse_opening(prefix)


@lru_cache(maxsize=512)
def _parse_opening(source: str) -> str | None:
    tokens = ARTICLE_MARKDOWN.parse(source)
    if tokens and tokens[0].type == "heading_open":
        # A heading contributes its opening, inline and closing tokens.
        tokens = tokens[3:]
    if not tokens or tokens[0].type != "paragraph_open":
        return None
    inline = tokens[1].children
    if inline and inline[0].type == "image":
        return inline[0].attrGet("src")
    return None


def cover_url(source: str) -> str | None:
    image_url = opening_image(source)
    if not image_url:
        return None
    try:
        url = urlsplit(image_url)
    except ValueError:
        return None
    if url.scheme or url.netloc:
        # The web editor also saves absolute upload URLs from the configured frontend.
        origins = (urlsplit(settings.site_url), urlsplit(settings.frontend_url))
        if not any((url.scheme, url.netloc) == (origin.scheme, origin.netloc) for origin in origins):
            # External images go directly to the browser or social crawler.
            if url.scheme == "https" and url.hostname and not url.username and not url.password:
                return image_url
            return None
    path = unquote(url.path)
    return path if ARTICLE_UPLOAD_PATH.fullmatch(path) else None


def published_cover_url(article: Article) -> str | None:
    if article.access_state in ("public", "link"):
        return cover_url(reader_content(article))
    return None
