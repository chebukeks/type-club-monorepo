"""Time visible windows and painted paragraphs in isolated Windows release builds."""
import ctypes
import argparse
import json
import os
from pathlib import Path
import statistics
import subprocess
import tempfile
import time

import numpy as np
from PIL import ImageGrab
import psutil
import win32gui
import win32process


ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / "src-tauri/target"
APPS = {
    "Preview": TARGET / "release/type-club-benchmark.exe",
    "Electron": TARGET / "electron-benchmark/win-unpacked/TypeClub.exe",
}


def main_window(pid):
    windows = []

    def visit(handle, _):
        if win32gui.IsWindowVisible(handle) and win32process.GetWindowThreadProcessId(handle)[1] == pid:
            _, _, width, height = win32gui.GetClientRect(handle)
            if width >= 600 and height >= 400:
                windows.append(handle)

    win32gui.EnumWindows(visit, None)
    return next(iter(windows), None)


def painted(frame):
    # Look for repeated text lines inside the document, excluding chrome and sidebar.
    w, h = frame.size
    body = frame.crop((int(w * .32), int(h * .24), int(w * .85), int(h * .86)))
    pixels = np.asarray(body.convert("L"), dtype=np.int16)
    edges = (np.abs(np.diff(pixels, axis=1)) > 40).sum(axis=1)
    lines = edges > 25
    starts = np.flatnonzero(lines & ~np.roll(lines, 1))
    return len(starts) >= 5 and starts[-1] - starts[0] > body.height * .55


def memory(pid):
    root = psutil.Process(pid)
    tree = [root, *root.children(recursive=True)]
    sizes = []
    for process in tree:
        try:
            sizes.append(process.memory_info())
        except psutil.NoSuchProcess:
            continue
    if len(sizes) < 2:
        raise RuntimeError("Renderer missing")
    return dict(processes=len(sizes), privateMiB=sum(m.private for m in sizes) / 2**20,
                workingSetMiB=sum(m.rss for m in sizes) / 2**20)


def median(rows):
    return {k: round(statistics.median(row[k] for row in rows), 1) for k in rows[0]}


def measure(name, folder, note, sample_memory):
    env = os.environ.copy()
    command = [APPS[name]]
    profile = folder / name
    if name == "Electron":
        command.append(f"--user-data-dir={profile}")
    else:
        env["WEBVIEW2_USER_DATA_FOLDER"] = str(profile)
    command.append(note)
    start = time.perf_counter()
    app = subprocess.Popen(command, cwd=ROOT, env=env)
    window = None
    try:
        while time.perf_counter() - start < 20:
            if app.poll() is not None:
                raise RuntimeError(f"{name} exited with {app.returncode}")
            if not window:
                window = main_window(app.pid)
                if not window:
                    time.sleep(.01)
                    continue
                visible = time.perf_counter()
            # PrintWindow sometimes returns a black GPU surface. Sample actual
            # screen pixels only while the test window is in the foreground.
            if win32gui.GetForegroundWindow() != window:
                time.sleep(.01)
                continue
            frame = ImageGrab.grab(bbox=win32gui.GetWindowRect(window), all_screens=True)
            captured = time.perf_counter()
            if win32gui.GetForegroundWindow() == window and painted(frame):
                break
            time.sleep(.03)
        else:
            raise RuntimeError(f"{name}: no painted paragraphs within 20 seconds")
        result = dict(windowMs=round((visible-start)*1000), textMs=round((captured-start)*1000),
                      gapMs=round((captured-visible)*1000))
        print(name, frame.size, result, flush=True)
        if sample_memory:
            samples = []
            for second in range(15, 20):
                time.sleep(max(0, start + second - time.perf_counter()))
                samples.append(memory(app.pid))
            result.update(median(samples))
            print(name, median(samples), flush=True)
        return result
    finally:
        if window and app.poll() is None and win32gui.IsWindow(window):
            if win32process.GetWindowThreadProcessId(window)[1] == app.pid:
                win32gui.PostMessage(window, 0x0010, 0, 0)  # WM_CLOSE
                app.wait(timeout=15)
        time.sleep(1)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--document", type=Path, help="Local Markdown sample with several lines of visible text")
    args = parser.parse_args()
    ctypes.windll.user32.SetProcessDPIAware()
    if b"ru.type-club.desktop.benchmark" not in APPS["Preview"].read_bytes():
        raise RuntimeError("Build with the benchmark identifier first")
    for p in psutil.process_iter(["name"]):
        if p.info["name"] in ("TypeClub.exe", "type-club-tauri.exe", "type-club-benchmark.exe"):
            raise RuntimeError("Close existing clients before measuring")
    folder = Path(tempfile.mkdtemp(dir=TARGET, prefix="comparison-"))
    print(folder.name, flush=True)
    note = folder / "sample.md"
    if args.document:
        note.write_bytes(args.document.read_bytes())
    else:
        note.write_text("# Type Club\n\n" + "A paragraph with **bold** and *italic* words.\n\n" * 100,
                        encoding="utf-8")
    results = {name: [] for name in APPS}
    for i in range(7):
        print("Fresh profile" if not i else f"Repeat {i}", flush=True)
        for name in (reversed(APPS) if i % 2 else APPS):
            results[name].append(measure(name, folder, note, i in (2, 4, 6)))
            (folder / "results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    for name, rows in results.items():
        memory_stats = {k: v for k, v in median(rows[2::2]).items() if not k.endswith("Ms")}
        print(name, "repeat", median(rows[1:]), "memory", memory_stats)


if __name__ == "__main__":
    main()
