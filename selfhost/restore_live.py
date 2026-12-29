"""Restore a trusted admin export into a new Compose project, without starting the web app."""
import argparse
import gzip
from pathlib import Path
import re
import shutil
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parents[1]


def verify(stream):
    required = {"database.dump", "uploads", "collabdata"}
    with gzip.GzipFile(fileobj=stream, mode="rb") as source, tarfile.open(fileobj=source, mode="r|") as archive:
        for entry in archive:
            parts = entry.name.split("/")
            if entry.name == "database.dump":
                if "database.dump" not in required or not entry.isfile() or archive.extractfile(entry).read(5) != b"PGDMP":
                    raise ValueError("Invalid database dump")
            elif (parts[0] not in {"uploads", "collabdata"} or ".." in parts
                  or not (entry.isfile() or entry.isdir()) or (len(parts) == 1 and not entry.isdir())):
                raise ValueError("Invalid asset path")
            required.discard(entry.name)
        while source.read(1024 * 1024):
            pass
    if required:
        raise ValueError("Incomplete export")
    stream.seek(0)


def restore(stream, project):
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", project):
        raise ValueError("Invalid project name")
    compose = ["docker", "compose", "-p", project, "-f", str(ROOT / "docker-compose.selfhost.yml")]
    if (subprocess.check_output(compose + ["ps", "-aq"]).strip()
            or subprocess.check_output(["docker", "volume", "ls", "-q", "--filter", "name=^" + project + "_"]).strip()):
        raise SystemExit("Choose a new project with no containers or volumes.")
    verify(stream)
    subprocess.run(compose + ["run", "--rm", "--no-deps", "-T", "archive",
                   'cd /data; for d in uploads collabdata pgdata; do test -z "$(ls -A "$d")"; done; '
                   'tar xzpf - uploads collabdata'], stdin=stream, check=True)
    subprocess.run(compose + ["up", "-d", "--wait", "postgres"], check=True)
    stream.seek(0)
    with tarfile.open(fileobj=stream, mode="r|gz") as archive:
        for entry in archive:
            if entry.name == "database.dump":
                with subprocess.Popen(compose + ["exec", "-T", "postgres", "pg_restore", "-U", "typeclub",
                                      "-d", "typeclub", "--single-transaction", "--no-owner"], stdin=subprocess.PIPE) as proc:
                    with proc.stdin:
                        shutil.copyfileobj(archive.extractfile(entry), proc.stdin)
                    if proc.wait():
                        raise SystemExit("Database restore failed")
                break
    print("Restored. Check configuration and start the new project manually.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    parser.add_argument("-p", "--project", required=True)
    args = parser.parse_args()
    with args.path.open("rb") as stream:
        restore(stream, args.project)
