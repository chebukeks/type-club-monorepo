#!/usr/bin/env python3
"""CI wrapper for the detach calls made by Tauri and package-unix.py."""
import os
import plistlib
import re
import subprocess
import sys
import time

HDIUTIL = "/usr/bin/hdiutil"


def report_holders(target):
    # Print process names and PIDs only. Diagnostics must never block cleanup.
    try:
        if target.startswith("/dev/"):
            info = subprocess.check_output([HDIUTIL, "info", "-plist"], timeout=5)
            images = plistlib.loads(info)["images"]
            mounts = [part["mount-point"] for image in images for part in image["system-entities"]
                      if "mount-point" in part and
                      re.fullmatch(re.escape(target) + r"(?:s\d+)*", part.get("dev-entry", ""))]
        else:
            mounts = [target]
        for mount in mounts:
            result = subprocess.run(["/usr/sbin/lsof", "-nP", "-Fpc", "+f", "--", mount],
                                    stdout=subprocess.PIPE, timeout=5)
            print("DMG holders (p=PID, c=command):", result.stdout[:2000].decode(errors="replace"),
                  file=sys.stderr)
    except (OSError, ValueError, KeyError, subprocess.SubprocessError, plistlib.InvalidFileException) as exc:
        print("DMG diagnostics unavailable:", exc, file=sys.stderr)


def main(args):
    if len(args) != 2 or args[0] != "detach":
        os.execv(HDIUTIL, [HDIUTIL, *args])
    for delay in (4, 8, 0):
        result = subprocess.run([HDIUTIL, *args], stderr=subprocess.PIPE)
        sys.stderr.buffer.write(result.stderr)
        if not result.returncode or b"resource busy" not in result.stderr.lower():
            return result.returncode
        if delay == 4:
            report_holders(args[1])
        if not delay:
            return result.returncode
        print(f"DMG busy, retrying detach in {delay}s", file=sys.stderr, flush=True)
        time.sleep(delay)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
