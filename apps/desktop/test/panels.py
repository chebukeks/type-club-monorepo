"""Run from the repo root with Python Playwright and local npm dependencies."""
import os
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright

bundle = subprocess.check_output([
    "node", "-e", """require('esbuild').buildSync({
        entryPoints: [process.argv[1]], bundle: true, platform: 'browser', format: 'iife',
        jsx: 'automatic', define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' }
    })""", str(Path(__file__).with_suffix(".tsx")),
]).decode()

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel=os.getenv("TC_BROWSER", "chrome"), headless=True)
    page = browser.new_page()
    page.route("**/*", lambda route: route.fulfill(content_type="text/html", body="<body></body>"))
    page.goto("http://localhost/")
    errors = []
    page.on("pageerror", lambda error: errors.append(error.stack))
    page.evaluate("""() => {
        window.api = new Proxy({
            platform: 'win32', storeGetAll: async () => ({}),
            getCustomThemes: async () => [], getFilesToOpen: async () => []
        }, { get: (obj, key) => obj[key] ?? (key.startsWith('on') ? () => () => {} : async () => {}) })
    }""")
    page.add_script_tag(content=bundle)
    try:
        page.wait_for_function("document.body.dataset.result === 'passed'", timeout=5000)
    finally:
        assert not errors, errors
    print("100 edits and scrolling caused zero extra panel renders. Save, tab changes and language passed.")
