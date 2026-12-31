"""Run with Python Playwright after npm run build:web. Uses only local build artifacts."""
import gzip
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

dist = Path(__file__).resolve().parents[1] / "dist"


def run(browser):
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    page.set_default_timeout(10000)
    errors, scripts = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != "localhost":
            return route.abort()
        if url.path == "/api/instance":
            return route.fulfill(json={"name": "Type Club", "registration_open": True, "mail": True})
        if url.path == "/api/auth/me":
            return route.fulfill(json={"id": 1, "nickname": "user", "email": "user@example.com", "email_verified": True})
        if url.path == "/api/articles/lookup/user/read":
            return route.fulfill(json={
                "id": 1, "author_id": 1, "author_nickname": "user", "slug": "read",
                "title": "Published", "access_state": "public", "updated_at": "2026-01-01",
                "content": "~~~js\nconst value = 42\n~~~", "view_count": 1, "like_count": 0, "comment_count": 0,
            })
        if url.path == "/api/articles" and route.request.method == "POST":
            return route.fulfill(json={"id": 5})
        if url.path.startswith("/api/"):
            return route.fulfill(json=[], headers={"X-Total-Count": "0"})
        if url.path.startswith("/assets/"):
            path = (dist / url.path[1:]).resolve()
            assert path.is_relative_to(dist) and path.is_file()
            if path.suffix == ".js":
                scripts.append(path)
                return route.fulfill(path=path, content_type="application/javascript")
            return route.fulfill(path=path)
        return route.fulfill(path=dist / "index.html", content_type="text/html")

    page.route("**/*", serve)
    page.goto("http://localhost/home")
    search = page.locator("main form input").first
    search.wait_for()
    initial = sum(len(gzip.compress(path.read_bytes())) for path in set(scripts))
    assert initial < 300_000, (initial, scripts)
    search.fill("draft")
    search.press("Enter")
    page.wait_for_url("**/articles?q=draft")
    page.locator("main input").first.wait_for()
    page.goto("http://localhost/editor")
    page.wait_for_url("**/login")
    page.locator('input[type="password"]').first.wait_for()
    page.goto("http://localhost/user/read")
    page.get_by_role("heading", name="Published").wait_for()
    keyword = page.locator(".ProseMirror .hljs-keyword").first
    keyword.wait_for()
    assert keyword.inner_text() == "const"
    page.goto("http://localhost/landing")
    page.locator("#editor").scroll_into_view_if_needed()
    demo = page.locator("#editor .ProseMirror").first
    demo.wait_for()
    demo.click()
    page.keyboard.insert_text("demo-test")
    page.get_by_text("demo-test", exact=False).first.wait_for()
    page.evaluate("localStorage.setItem('access_token', 'test-session')")
    page.goto("http://localhost/editor")
    editor = page.locator(".ProseMirror[contenteditable=true]").first
    editor.wait_for()
    editor.click()
    page.keyboard.insert_text("editor-test")
    page.get_by_text("editor-test", exact=False).first.wait_for()
    page.goto("http://localhost/home")
    page.locator("main form input").first.wait_for()
    with page.expect_request(lambda r: r.url.endswith("/api/articles") and r.method == "POST") as upload:
        page.evaluate("""() => {
            const dataTransfer = new DataTransfer()
            dataTransfer.items.add(new File(["# Markdown"], "Note.md", {type: "text/markdown"}))
            window.dispatchEvent(new DragEvent("drop", {dataTransfer}))
        }""")
    draft = upload.value.post_data_json
    assert re.fullmatch("[a-z0-9]{1,8}", draft.pop("slug"))
    assert draft == {"title": "Note", "content": "# Markdown", "access_state": "private"}
    page.wait_for_url("**/editor/5")
    assert not errors, errors
    print(f"Home JS {initial} bytes gzip. Search, login redirect, reader, demo, editing and Markdown drop passed.")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        run(playwright.chromium.launch(channel=os.getenv("TC_BROWSER", "chrome"), headless=True))
