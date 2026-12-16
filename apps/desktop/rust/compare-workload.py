"""Windows release stress test for a local folder of Markdown examples."""
import json
import argparse
import os
from pathlib import Path
import runpy
import shutil
import statistics
import subprocess
import tempfile
import time
import urllib.request

from websockets.sync.client import connect

bench = runpy.run_path(str(Path(__file__).with_name("compare-windows.py")))
APPS = bench["APPS"]
SPRING = "spring-tests-explanation-v2.md"
LARGE = "Курсовая_полная.md"


def cpu_times(pid):
    psutil = bench["psutil"]
    app = psutil.Process(pid)
    sample = {}
    for process in [app, *app.children(recursive=True)]:
        try:
            times = process.cpu_times()
            sample[(process.pid, process.create_time())] = times.user + times.system
        except psutil.NoSuchProcess:
            continue
    return sample


def evaluate(profile, settings, pid):
    deadline = time.monotonic() + 40
    mode = settings["mode"]
    startup = mode in ("notification", "migration")
    script = Path(__file__).with_name(mode + ".js" if startup else "workload.js").read_text(encoding="utf-8")
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    while time.monotonic() < deadline:
        for port_file in (profile / "DevToolsActivePort", profile / "EBWebView/DevToolsActivePort"):
            if not port_file.exists():
                continue
            try:
                port = int(port_file.read_text().splitlines()[0])
                with client.open(f"http://127.0.0.1:{port}/json/list", timeout=2) as response:
                    pages = json.load(response)
            except (OSError, ValueError, IndexError):
                continue
            for page in pages:
                if page["type"] != "page" or not page["url"].startswith(
                    ("file:///", "http://tauri.localhost", "https://tauri.localhost")
                ):
                    continue
                with connect(f"ws://127.0.0.1:{port}/devtools/page/{page['id']}", proxy=None) as ws:
                    if startup:
                        # Inject before TitleBar's first check, only in the isolated Preview.
                        for seq, method, params in [
                            (20, "Page.enable", {}),
                            (21, "Page.addScriptToEvaluateOnNewDocument", {"source": script}),
                            (22, "Page.reload", {}),
                        ]:
                            ws.send(json.dumps(dict(id=seq, method=method, params=params)))
                            while True:
                                event = json.loads(ws.recv(timeout=20))
                                if "error" in event:
                                    raise RuntimeError(event["error"])
                                if event.get("id") == seq:
                                    break
                        while json.loads(ws.recv(timeout=20)).get("method") != "Page.loadEventFired":
                            pass
                        if mode == "migration":
                            script = "() => window.testMigration()"
                        else:
                            script = "() => window.testUpdateNotification()"
                    ws.send(json.dumps(dict(id=2, method="Runtime.addBinding", params=dict(name="benchStep"))))
                    ws.send(json.dumps(dict(id=1, method="Runtime.evaluate", params=dict(
                        expression=f"({script})({json.dumps(settings)})",
                        awaitPromise=True, returnByValue=True))))
                    checkpoints = []
                    cpu = {}
                    while True:
                        message = json.loads(ws.recv(timeout=45))
                        if message.get("method") == "Runtime.bindingCalled":
                            step = message["params"]["payload"]
                            print(step, flush=True)
                            if mode == "burst" and step in ("start", "opened", "closed"):
                                cpu[step] = cpu_times(pid)
                            if settings["mode"] == "soak" and step.startswith("Cycle "):
                                for i, method in enumerate(["HeapProfiler.collectGarbage", "Runtime.getHeapUsage",
                                                            "Memory.getDOMCounters"], 10):
                                    ws.send(json.dumps(dict(id=i, method=method)))
                                    while (reply := json.loads(ws.recv(timeout=30))).get("id") != i:
                                        pass
                                    if i == 11:
                                        heap = round(reply["result"]["usedSize"] / 2**20, 1)
                                sample = dict(bench["memory"](pid), heapMiB=heap, **reply["result"])
                                checkpoints.append(sample)
                                print(sample, flush=True)
                                ws.send(json.dumps(dict(id=13, method="Runtime.evaluate",
                                                        params=dict(expression="window.resumeBenchmark()"))))
                        if message.get("id") != 1:
                            continue
                        if "error" in message:
                            raise RuntimeError(message["error"])
                        result = message["result"]
                        if "exceptionDetails" in result:
                            raise RuntimeError(result["exceptionDetails"]["exception"]["description"])
                        data = result["result"]["value"]
                        if mode == "burst":
                            for name, start, end in [("open", "start", "opened"), ("close", "opened", "closed")]:
                                data[name + "CpuMs"] = round(1000 * sum(
                                    cpu[end][key] - cpu[start][key] for key in cpu[start].keys() & cpu[end].keys()))
                        if checkpoints:
                            data["checkpoints"] = checkpoints
                        return data
        time.sleep(.1)
    raise TimeoutError("Test renderer unavailable")


def run(name, folder, tree, notes, mode):
    profile = folder / name
    profile.mkdir()
    env = os.environ.copy()
    flags = ["--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0"]
    command = [APPS[name]]
    if name == "Electron":
        (profile / "config.json").write_text(json.dumps({"lastFolderPath": str(tree)} if tree else {}))
        command.extend([f"--user-data-dir={profile}", *flags])
    else:
        env["WEBVIEW2_USER_DATA_FOLDER"] = str(profile)
        env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = " ".join(flags)
        history = Path(env["LOCALAPPDATA"]) / "ru.type-club.desktop.benchmark/history.json"
        history.parent.mkdir(exist_ok=True)
        previous = history.read_bytes() if history.exists() else None
        history.write_text(json.dumps(dict(last=dict(path=str(tree), target="\\\\?\\" + str(tree)) if tree else None,
                                           files=[], folders=[])))
    try:
        app = subprocess.Popen(command + notes, cwd=bench["ROOT"], env=env)
        try:
            deadline = time.monotonic() + 30
            while not bench["main_window"](app.pid):
                if app.poll() is not None or time.monotonic() > deadline:
                    raise RuntimeError("Missing test window")
                time.sleep(.1)
            time.sleep(2)
            data = evaluate(profile, dict(root=str(tree) if tree else None, count=len(notes), mode=mode,
                                          total=2000 + len(list(notes[0].parent.glob("*.md"))),
                                          spring=SPRING, large=LARGE), app.pid)
            samples = []
            for _ in range(5):
                samples.append(bench["memory"](app.pid))
                time.sleep(1)
            data.update(bench["median"](samples))
            return data
        finally:
            window = bench["main_window"](app.pid)
            if window:
                bench["win32gui"].PostMessage(window, 0x0010, 0, 0)
            try:
                app.wait(timeout=12)
            except subprocess.TimeoutExpired:
                app.kill()
                app.wait()
                raise RuntimeError("Test app failed to close")
            time.sleep(2)
    finally:
        if name == "Preview":
            if previous is None:
                history.unlink(missing_ok=True)
            else:
                history.write_bytes(previous)


def main(source, mode):
    bench["ctypes"].windll.user32.SetProcessDPIAware()
    if b"ru.type-club.desktop.benchmark" not in APPS["Preview"].read_bytes():
        raise RuntimeError("Build with the benchmark identifier first")
    for p in bench["psutil"].process_iter(["name"]):
        if p.info["name"] in ("TypeClub.exe", "type-club-tauri.exe", "type-club-benchmark.exe"):
            raise RuntimeError("Close existing clients before measuring")
    folder = Path(tempfile.mkdtemp(dir=bench["TARGET"], prefix="load-"))
    print(folder.name, flush=True)
    results = {}
    if mode in ("quickclose", "quickclose-raw"):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temp:
            sample = Path(temp) / "pending.md"
            sample.write_text("Test paragraph. " * 100, encoding="utf-8")
            data = run("Preview", Path(temp), None, [sample], mode)
            if "pendingedit" not in sample.read_text(encoding="utf-8"):
                raise RuntimeError("Last edit was lost")
            print(data, flush=True)
        return
    if mode == "burst":
        # Use the real parent workspace read-only. Never create test files in it.
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temp:
            data = run("Preview", Path(temp), source.parent, [source / SPRING], mode)
            print(data, flush=True)
            (folder / "results.json").write_text(json.dumps(data, indent=2))
        return
    with tempfile.TemporaryDirectory(dir=folder, ignore_cleanup_errors=True) as temp:
        tree = Path(temp) / "notes"
        tree.mkdir()
        for note in source.glob("*.md"):
            if note.is_file() and not note.is_symlink():
                shutil.copyfile(note, tree / note.name)
        notes = sorted(tree.glob("*.md"))
        notes.remove(tree / SPRING)
        notes.append(tree / SPRING)
        if tree / LARGE not in notes:
            raise ValueError("Missing large sample")
        if mode != "tabs":
            parent = tree / "group" if mode in ("nested", "grouped", "soak") else tree
            for i in range(40):
                sub = parent / str(i)
                sub.mkdir(parents=True)
                for j in range(50):
                    (sub / f"{j}.md").write_text("# Test")
        for name in reversed(APPS):
            if mode in ("notification", "migration") and name != "Preview":
                continue
            print(name, flush=True)
            shutil.copyfile(source / SPRING, tree / SPRING)
            data = run(name, Path(temp), None if mode == "tabs" else tree,
                       [tree / SPRING] if mode in ("tree", "grouped", "notification", "migration") else notes, mode)
            results[name] = data
            print(name, {k: round(statistics.median(v), 1) if isinstance(v, list) and v else v
                         for k, v in data.items() if k != "checkpoints"}, flush=True)
            (folder / "results.json").write_text(json.dumps(results, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("mode", choices=["tabs", "tree", "nested", "grouped", "expanded", "soak",
                                         "notification", "migration", "burst", "quickclose", "quickclose-raw"])
    args = parser.parse_args()
    main(args.source, args.mode)
