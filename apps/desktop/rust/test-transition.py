"""Exercise the actual NSIS upgrade with an isolated electron-builder registration."""
import hashlib
import re
import secrets
import shutil
import subprocess
import sys
import time
import uuid
import winreg
from pathlib import Path

import win32gui
import win32process

version = sys.argv[1]
assert re.fullmatch(r"\d+\.\d+\.\d+", version) and version != "0.9.22"
root = Path(__file__).resolve().parents[1]
release = root / "src-tauri/target/release/transition" / version
tag = secrets.token_hex(6)
product = "ClubTest" + tag
guid = uuid.uuid5(uuid.UUID("50e065bc-3134-11e6-9bab-38c9862bdaf3"), "ru.type-club.test." + tag)
key = "Software\\" + str(guid)
work = release / ("test-" + tag)
dest = work / "Custom Install" / product
binary = product + ".exe"
print("Test", tag, flush=True)


def read(name):
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as handle:
            return winreg.QueryValueEx(handle, name)[0]
    except FileNotFoundError:
        return None


def digest(path):
    return hashlib.sha256(path.read_bytes()).digest()


def run(file, args, reply=None):
    # NSIS requires /D= and _?= last and unquoted, including spaces.
    proc = subprocess.Popen(f'"{file}" ' + " ".join(args))
    deadline = time.monotonic() + 60
    clicked = False

    def choose(hwnd, _):
        nonlocal clicked
        if clicked or win32process.GetWindowThreadProcessId(hwnd)[1] != proc.pid:
            return
        if win32gui.GetClassName(hwnd) != "#32770":
            return
        labels = []
        win32gui.EnumChildWindows(hwnd, lambda h, _: labels.append(win32gui.GetWindowText(h)), None)
        if any("Electron" in label for label in labels):
            assert reply is not None, "Unexpected migration prompt"
            win32gui.PostMessage(hwnd, 0x111, 6 if reply else 7, 0)
            clicked = True

    try:
        while proc.poll() is None and time.monotonic() < deadline:
            win32gui.EnumWindows(choose, None)
            time.sleep(.1)
        assert proc.returncode == 0, (file.name, proc.returncode)
        assert clicked == (reply is not None)
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()


# The old fixture needs electron-builder's real uninstaller and app layout,
# not a running copy of Electron. Both old files are inert.
assert read("InstallLocation") is None
(work / "old-app/resources").mkdir(parents=True)
(work / "old-app/resources/app.asar").write_bytes(b"fixture")
(work / "old-app" / binary).write_bytes(b"fixture")
(work / "app").mkdir()
shutil.copyfile(release / "app/TypeClub.exe", work / "app" / binary)
shutil.copyfile(release / "app/WebView2Loader.dll", work / "app/WebView2Loader.dll")
for fixture in ["old", "new"]:
    subprocess.run(["node", "rust/package-transition.cjs", version, tag, fixture],
                   cwd=root, check=True, stdout=subprocess.DEVNULL)
    assert "APP_ASSOCIATE" not in (work / "builder-debug.yml").read_text(encoding="utf-8")

for reply in [None, True, False]:
    try:
        run(work / f"{product}-Windows-0.9.22.exe", ["/S", "/currentuser", "/D=" + str(dest)])
        assert read("InstallLocation") == str(dest)
        assert (dest / "resources/app.asar").exists()
        run(work / f"{product}-Windows-{version}.exe", ["--updated"] if reply is None else [], reply)
        assert read("InstallLocation") == str(dest)
        assert read("ImportElectronVersion") == (version if reply is not False else None)
        assert not (dest / "resources/app.asar").exists()
        assert digest(dest / binary) == digest(release / "app/TypeClub.exe")
        assert digest(dest / "WebView2Loader.dll") == digest(release / "app/WebView2Loader.dll")
        if reply is None:
            assert "restart=" + str(dest / binary) in (dest / "test.ini").read_text()
        print("Verified", "notification" if reply is None else f"manual consent={reply}", flush=True)
    finally:
        remove = dest / ("Uninstall " + product + ".exe")
        if remove.exists() and read("InstallLocation") == str(dest):
            shutil.copyfile(remove, work / "remove.exe")
            run(work / "remove.exe", ["/S", "/currentuser", "_?=" + str(dest)])
    assert read("InstallLocation") is None and not dest.exists()
