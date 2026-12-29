"""Cold backup and restore for docker-compose.selfhost.yml. Requires Python 3.10+."""
import argparse
import gzip
import sys
import os
from pathlib import Path
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parents[1]
VOLUMES = {"pgdata", "database_keys", "backend_keys", "shared_keys", "uploads", "collabdata"}
REQUIRED = {"pgdata/PG_VERSION", "pgdata/global/pg_control", "database_keys/password",
            "backend_keys/jwt", "backend_keys/setup", "shared_keys/service"}


def verify(stream):
    found = set()
    smtp = "backend_keys/smtp"
    with gzip.GzipFile(fileobj=stream, mode="rb") as source, tarfile.open(fileobj=source, mode="r|") as archive:
        for member in archive:
            parts = member.name.split("/")
            if parts[0] not in VOLUMES or ".." in parts or not (member.isdir() or member.isfile()):
                raise ValueError("Invalid archive entry")
            if member.name in REQUIRED or member.name in VOLUMES or member.name == smtp:
                if member.name in found or member.isdir() != (member.name in VOLUMES):
                    raise ValueError("Invalid backup entry")
                if member.isfile() and not member.size:
                    raise ValueError("Empty backup entry")
                if member.name == smtp and member.size != 64:
                    raise ValueError("Invalid SMTP key size")
                found.add(member.name)
            if member.name == "pgdata/PG_VERSION" and archive.extractfile(member).read(16).strip() != b"16":
                raise ValueError("Expected PostgreSQL 16")
        # tar stops at its end marker. Read through the gzip trailer to validate the CRC.
        while source.read(1024 * 1024):
            pass
    if not (REQUIRED | VOLUMES) <= found:
        raise ValueError("Incomplete backup")
    if smtp not in found:
        print("Warning: no SMTP key in backup. Older installations may not have one. "
              "Encrypted SMTP settings require the original key.", file=sys.stderr)
    stream.seek(0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("backup", "verify", "restore"))
    parser.add_argument("path", type=Path)
    parser.add_argument("-p", "--project", help="Same Compose project name used at startup")
    args = parser.parse_args()
    path = args.path.resolve()
    if args.action == "verify":
        with path.open("rb") as stream:
            verify(stream)
        print("Archive structure verified")
        return
    compose = ["docker", "compose", "-f", str(ROOT / "docker-compose.selfhost.yml")]
    if args.project:
        compose.extend(["-p", args.project])
    if subprocess.check_output(compose + ["ps", "--status", "running", "--quiet"]).strip():
        raise SystemExit("Stop the instance before backup or restore.")
    run = compose + ["run", "--rm", "--no-deps", "-T", "archive"]
    folders = " ".join(sorted(VOLUMES))
    if args.action == "backup":
        if path.is_relative_to(ROOT):
            raise SystemExit("Choose a protected location outside the source tree.")
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_RDWR | getattr(os, "O_BINARY", 0), 0o600)
        try:
            with os.fdopen(fd, "w+b") as stream:
                subprocess.run(run + ["cd /data && test ! -f pgdata/postmaster.pid && "
                                      "test -s pgdata/PG_VERSION && tar czf - " + folders],
                               stdout=stream, check=True)
                stream.seek(0)
                verify(stream)
        except BaseException:
            path.unlink(missing_ok=True)
            raise
        print("Created and checked", path)
    else:
        with path.open("rb") as stream:
            verify(stream)
            subprocess.run(run + [
                'cd /data; for volume in ' + folders + '; do '
                'test -z "$(ls -A "$volume")" || { echo "Target not empty" >&2; exit 1; }; '
                'done; tar xzpf -'
            ], stdin=stream, check=True)
        print("Restored into empty volumes. Start Compose to check the installation.")


if __name__ == "__main__":
    main()
