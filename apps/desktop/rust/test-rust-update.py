"""Windows x64. Exercise the real updater against two isolated Rust packages."""
import hashlib
import http.server
import json
import os
from pathlib import Path
import runpy
import secrets
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
import urllib.request
import winreg

import psutil
import win32gui
from websockets.sync.client import connect

ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / "src-tauri/target"
OLD, NEW = "0.9.25", "0.9.26"
tag = secrets.token_hex(6)
product = "ClubTest" + tag
identifier = "ru.type-club.test." + tag
guid = str(uuid.uuid5(uuid.UUID("50e065bc-3134-11e6-9bab-38c9862bdaf3"), identifier))
filename = product + ".exe"
bench = runpy.run_path(str(ROOT / "rust/compare-windows.py"))
requests = []
responses = {}


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = responses.get(self.path)
        if body is None:
            self.send_error(404)
            return
        requests.append(self.path)
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def build(version, port, public):
    print("Building isolated", version, flush=True)
    config = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
    config["app"]["windows"][0]["title"] = product
    override = dict(identifier=identifier, productName=product, version=version,
                    app=dict(windows=config["app"]["windows"]),
                    plugins=dict(updater=dict(pubkey=public, dangerousInsecureTransportProtocol=True,
                                              windows=dict(installMode="quiet"))))
    env = dict(os.environ, TAURI_CONFIG=json.dumps(override), TYPECLUB_TEST_PORT=str(port),
               TYPECLUB_TEST_GUID=guid, TYPECLUB_TEST_ID=identifier)
    subprocess.run(["cargo", "rustc", "--release", "--offline", "--locked", "--manifest-path",
                    "src-tauri/Cargo.toml", "--", "--cfg", "update_e2e"], cwd=ROOT, env=env, check=True)
    out = TARGET / "release/transition" / version / ("test-" + tag)
    stage = out / "app"
    stage.mkdir(parents=True)
    exe = TARGET / "release/type-club-tauri.exe"
    data = exe.read_bytes()
    if identifier.encode() not in data or guid.encode() not in data or public.encode() not in data:
        raise RuntimeError("Not an isolated updater build")
    shutil.copyfile(exe, stage / filename)
    shutil.copyfile(TARGET / "release/WebView2Loader.dll", stage / "WebView2Loader.dll")
    (out / "version.txt").write_text(version)
    subprocess.run(["node", "rust/package-transition.cjs", version, tag, "upgrade"], cwd=ROOT, check=True)
    if "APP_ASSOCIATE" in (out / "builder-debug.yml").read_text(encoding="utf-8"):
        raise RuntimeError("Test package must not register file associations")
    return out / f"{product}-Windows-{version}.exe"


def prepare(port):
    signer = ["npm.cmd", "exec", "--yes", "--package=@tauri-apps/cli@2.13.0", "--", "tauri", "signer"]
    with tempfile.TemporaryDirectory() as temp:
        key = Path(temp) / "test.key"
        subprocess.run([*signer, "generate", "--ci", "-w", key], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
        public = key.with_suffix(".key.pub").read_text().strip()
        old = build(OLD, port, public)
        new = build(NEW, port, public)
        subprocess.run([*signer, "sign", "-f", key, "--app-version", NEW, new],
                       cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
    path = f"/downloads/TypeClub-Windows-{NEW}.exe"
    responses[path] = new.read_bytes()
    platform = dict(url=f"http://127.0.0.1:{port}{path}", signature=Path(str(new) + ".sig").read_text().strip())
    responses["/downloads/rust/latest.json"] = json.dumps(
        dict(version=NEW, size=len(responses[path]), platforms={"windows-x86_64": platform})).encode()
    return old, new


def registration(hive):
    try:
        with winreg.OpenKey(hive, "Software\\" + guid) as key:
            return winreg.QueryValueEx(key, "InstallLocation")[0]
    except FileNotFoundError:
        return None


def wait_for(check, label, timeout=60):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = check()
        if value:
            return value
        time.sleep(.25)
    raise RuntimeError(f"Timeout: {label}, server requests: {requests}")


def find_app(exe):
    for proc in psutil.process_iter(["name"]):
        if proc.info["name"] == filename:
            try:
                if Path(proc.exe()) == exe:
                    return proc
            except psutil.NoSuchProcess:
                continue


def click_update(profile):
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def page():
        try:
            port = int((profile / "EBWebView/DevToolsActivePort").read_text().splitlines()[0])
            with client.open(f"http://127.0.0.1:{port}/json/list", timeout=2) as reply:
                for target in json.load(reply):
                    if target["type"] == "page" and target["url"].startswith(("http://tauri.localhost", "https://tauri.localhost")):
                        return f"ws://127.0.0.1:{port}/devtools/page/{target['id']}"
        except (OSError, ValueError, IndexError):
            pass

    script = """
    (async () => {
      async function waitFor(find, name) {
        for (let i=0; i<300; i++) {
          const item = find()
          if (item) return item
          await new Promise(resolve => setTimeout(resolve, 100))
        }
        throw Error('Missing ' + name)
      }
      const byText = re => [...document.querySelectorAll('button')].find(b => re.test(b.innerText.trim()))
      const notice = await waitFor(() => document.querySelector('button[title*="VERSION"]'), 'notification')
      notice.click()
      const download = await waitFor(() => byText(/^(Download & update|Скачать и обновить)$/i), 'download')
      download.click()
      const restart = await waitFor(() => byText(/^(Restart & update|Перезапустить и обновить)$/i), 'restart')
      // Force the last keystroke into the editor's 200 ms buffer. Keep the
      // signed download ready while the UI protects the unsaved document.
      const view = await waitFor(() => document.querySelector('.ProseMirror[contenteditable=true]'), 'editor')
      view.focus()
      getSelection().collapse(view.querySelector('p').firstChild, 0)
      if (!document.execCommand('insertText', false, 'pendingedit')) throw Error('Input rejected')
      await new Promise(resolve => setTimeout(resolve, 10))
      const alert = window.alert
      let blocked = false
      window.alert = () => { blocked = true }
      try { restart.click() } finally { window.alert = alert }
      if (!blocked) throw Error('Restart allowed with pending input')
      await new Promise(resolve => setTimeout(resolve, 2500))
      setTimeout(() => restart.click(), 250)
      return true
    })()
    """.replace("VERSION", NEW)
    with connect(wait_for(page, "test WebView"), proxy=None) as ws:
        ws.send(json.dumps(dict(id=1, method="Runtime.evaluate",
                                params=dict(expression=script, awaitPromise=True, returnByValue=True))))
        while (reply := json.loads(ws.recv(timeout=65))).get("id") != 1:
            pass
        if reply.get("result", {}).get("result", {}).get("value") is not True:
            raise RuntimeError(f"UI failed: {reply}, requests: {requests}")


def exercise(old, new):
    work = old.parent
    dest = work / "Custom Install" / product
    exe = dest / filename
    if dest.exists() or registration(winreg.HKEY_CURRENT_USER) or registration(winreg.HKEY_LOCAL_MACHINE):
        raise RuntimeError("Test identity already present")
    try:
        subprocess.run(f'"{old}" /S /currentuser /D={dest}', timeout=90, check=True)
        if registration(winreg.HKEY_CURRENT_USER) != str(dest):
            raise RuntimeError("Missing test installation")
        profile = work / "WebView"
        env = dict(os.environ, WEBVIEW2_USER_DATA_FOLDER=str(profile),
                   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-address=127.0.0.1 --remote-debugging-port=0")
        note = work / "sample.md"
        note.write_text("Test paragraph.", encoding="utf-8")
        app = subprocess.Popen([exe, note], env=env)
        click_update(profile)
        if "pendingedit" not in note.read_text(encoding="utf-8"):
            raise RuntimeError("Last edit not saved")
        print("Verified notification, signed download and pending edit protection", flush=True)
        app.wait(timeout=45)
        next_app = wait_for(lambda: find_app(exe), "automatic restart")
        wait_for(lambda: bench["main_window"](next_app.pid), "restarted window")
        wait_for(lambda: requests.count("/downloads/rust/latest.json") >= 2, "new client update check")
        for name in [filename, "WebView2Loader.dll"]:
            if hashlib.sha256((dest / name).read_bytes()).digest() != hashlib.sha256((new.parent / "app" / name).read_bytes()).digest():
                raise RuntimeError("Unexpected payload")
        if registration(winreg.HKEY_LOCAL_MACHINE) or registration(winreg.HKEY_CURRENT_USER) != str(dest):
            raise RuntimeError("Changed scope or directory")
        print("Verified restart, binary hashes, scope and location", flush=True)
    finally:
        current = find_app(exe)
        if current:
            window = bench["main_window"](current.pid)
            if window:
                win32gui.PostMessage(window, 0x0010, 0, 0)
            try:
                current.wait(10)
            except psutil.TimeoutExpired:
                current.kill()
                current.wait(10)
        remove = dest / ("Uninstall " + product + ".exe")
        if remove.exists() and registration(winreg.HKEY_CURRENT_USER) == str(dest):
            shutil.copyfile(remove, work / "remove.exe")
            subprocess.run(f'"{work / "remove.exe"}" /S /currentuser _?={dest}', timeout=90, check=True)
    if dest.exists() or registration(winreg.HKEY_CURRENT_USER):
        raise RuntimeError("Test installation not removed")
    print("Verified uninstall", flush=True)


def main():
    print("Update test", tag, flush=True)
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        old, new = prepare(server.server_port)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            exercise(old, new)
        finally:
            server.shutdown()


if __name__ == "__main__":
    main()
