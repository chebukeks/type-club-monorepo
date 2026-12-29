"""Capacity visible to the uploads directory, never inferred host capacity."""
import asyncio
import os
import platform
import shutil
import tempfile
import threading
from pathlib import Path


def source(path: str) -> tuple[str | None, str]:
    """Only accept a known local filesystem on a directly identifiable block device."""
    if platform.system() != "Linux":
        return None, "unknown"
    kernel = platform.release().lower()
    if "wsl" in kernel or "microsoft" in kernel:
        return None, "wsl"
    if any(marker in kernel for marker in ("linuxkit", "docker-desktop", "orbstack", "lima")):
        return None, "virtual"
    dev = os.stat(path).st_dev
    number = f"{os.major(dev)}:{os.minor(dev)}"
    # st_dev also handles symlinks, submounts, and Docker bind mounts.
    mounts = Path("/proc/self/mountinfo").read_text(errors="replace").splitlines()
    types = {line.split(" - ", 1)[1].split()[0] for line in mounts if line.split()[2] == number}
    if len(types) != 1:
        return None, "unknown"
    fs = types.pop()
    if fs in {"nfs", "nfs4", "cifs", "smb3", "ceph", "9p", "virtiofs"}:
        return fs, "remote"
    if fs not in {"ext2", "ext3", "ext4", "xfs"}:
        return fs, "layered"
    device = Path("/sys/dev/block", number).resolve(strict=True)
    if (device / "partition").exists():
        device = device.parent
    if "virtual" in device.parts or any(part.startswith("virtio") for part in device.parts):
        return fs, "virtual"
    # Device mapper, software RAID, loop and virtual hardware may mask another limit.
    model = (device / "device/model").read_text(errors="replace").strip().lower()
    if not model:
        return fs, "unknown"
    if any(key in model for key in ("virtual", "qemu", "vmware", "vbox", "cloud", "elastic block", "persistentdisk")):
        return fs, "virtual"
    if not any(part.startswith(("ata", "nvme", "host")) for part in device.parts):
        return fs, "unknown"
    return fs, "local"


def measure(path):
    if hasattr(os, "statvfs"):
        info = os.statvfs(path)
        unit = info.f_frsize or info.f_bsize
        total = info.f_blocks * unit
        used = (info.f_blocks - info.f_bfree) * unit
        available = info.f_bavail * unit  # excludes blocks reserved for privileged writers
    else:
        total, used, available = shutil.disk_usage(path)
    if total <= 0 or used < 0 or available < 0 or used + available > total:
        raise ValueError("Invalid capacity")
    return dict(total=total, used=used, available=available)


def probe(path, mode):
    if mode in ("quota", "hidden"):
        return dict(reason="disabled")
    try:
        stats = measure(path)
    except (OSError, ValueError, OverflowError):
        return dict(reason="unavailable")
    try:
        fs, reason = source(path)
    except (OSError, ValueError, IndexError):
        fs, reason = None, "unknown"
    result = dict(reason=reason, filesystem=fs)
    if mode == "filesystem" or reason == "local":
        result["disk"] = stats
    return result


def writable(path):
    with tempfile.TemporaryFile(dir=path) as file:
        file.write(b"ok")
        file.seek(0)
        return file.read() == b"ok"


# A disconnected network mount can block statvfs indefinitely. Bound both wait time
# and outstanding probes, including after a caller times out.
_slots = threading.BoundedSemaphore(2)


async def bounded(operation, *args, fallback):
    if not _slots.acquire(blocking=False):
        return fallback
    loop = asyncio.get_running_loop()
    future = loop.create_future()

    def finish(result):
        if not future.done():
            future.set_result(result)

    def run():
        try:
            result = operation(*args)
        except Exception:
            result = fallback
        finally:
            _slots.release()
        try:
            loop.call_soon_threadsafe(finish, result)
        except RuntimeError:
            pass  # The worker may finish after application shutdown.

    try:
        threading.Thread(target=run, daemon=True).start()
    except RuntimeError:
        _slots.release()
        return fallback
    try:
        return await asyncio.wait_for(future, timeout=1.5)
    except asyncio.TimeoutError:
        return fallback


def summarize(config, images_bytes, observation):
    def level(remaining, capacity):
        if remaining * 100 < capacity * config.storage_critical:
            return "critical"
        if remaining * 100 < capacity * config.storage_warning:
            return "warning"
        return "ok"

    report = dict(mode=config.storage_mode, warning=config.storage_warning,
                  critical=config.storage_critical, **observation)
    quota = config.server_mb * 1024 ** 2
    if quota:
        remaining = max(0, quota - images_bytes)
        report["quota_level"] = level(remaining, quota) if remaining else "exhausted"
        if config.storage_mode != "hidden":
            report["remaining"] = remaining
    disk = observation.get("disk")
    if disk:
        report["disk_level"] = level(disk["available"], disk["total"])
        report["disk_smaller"] = bool(quota and disk["available"] < report["remaining"])
    return report


async def report(config, images_bytes, path):
    if config.storage_mode in ("hidden", "quota"):
        return summarize(config, images_bytes, {"reason": "disabled"})
    observation = await bounded(probe, path, config.storage_mode, fallback=dict(reason="unavailable"))
    return summarize(config, images_bytes, observation)
