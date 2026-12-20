"""Build the desktop release manifest and mirror a tagged GitHub release."""

import argparse
from datetime import date, datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import quote


ROOT = Path(__file__).resolve().parents[2]
REPOSITORY = "chebukeks/type-club-monorepo"
MANIFEST = "latest.json"
RUST_FIRST = (0, 9, 27)
VERSION = re.compile(r"(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)", re.ASCII)


def version_number(value):
    if not isinstance(value, str) or not VERSION.fullmatch(value):
        raise ValueError(f"Invalid version: {value!r}")
    return tuple(map(int, value.split(".")))


def release_version(tag):
    if not tag.startswith("v"):
        raise ValueError(f"Expected a release tag vX.Y.Z, got {tag!r}")
    version_number(tag[1:])
    return tag[1:]


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def validate_notes(notes):
    if not isinstance(notes, dict) or set(notes) != {"en", "ru"}:
        raise ValueError("Release notes must contain en and ru")
    for locale, entries in notes.items():
        if not isinstance(entries, list) or not 1 <= len(entries) <= 8 or any(
            not isinstance(item, str) or not item.strip() or len(item) > 250
            or len(item.splitlines()) != 1 for item in entries
        ):
            raise ValueError(f"{locale}: use 1 to 8 notes of up to 250 characters each")


def check_release(tag):
    version = release_version(tag)
    locked = read_json(ROOT / "package-lock.json")["packages"]
    for workspace in ("apps/desktop", "apps/web", "packages/editor"):
        declared = read_json(ROOT / workspace / "package.json")["version"]
        if declared != locked[workspace]["version"]:
            raise ValueError(f"Version for {workspace} differs from package-lock.json")
        if workspace == "apps/desktop" and declared != version:
            raise ValueError(f"Tag {tag} does not match the desktop version {declared}")

    directory = ROOT / "apps" / "desktop" / "release-notes" / version
    notes = {}
    for locale in ("en", "ru"):
        lines = (directory / f"{locale}.txt").read_text(encoding="utf-8-sig").splitlines()
        notes[locale] = [line.strip() for line in lines if line.strip()]
    validate_notes(notes)
    return notes


def map_packages(version, entry):
    linux = {}
    mac = {}
    for arch, appimage, deb, rpm in (
        ("x64", "x86_64", "amd64", "x86_64"),
        ("arm64", "arm64", "arm64", "aarch64"),
    ):
        linux[arch] = {
            "appimage": entry(f"TypeClub-Linux-{version}-{appimage}.AppImage"),
            "deb": entry(f"TypeClub-Linux-{version}-{deb}.deb"),
            "rpm": entry(f"TypeClub-Linux-{version}-{rpm}.rpm"),
        }
        mac[arch] = {ext: entry(f"TypeClub-Mac-{version}-{arch}.{ext}") for ext in ("dmg", "zip")}
    return {
        "windows": {
            "installer": entry(f"TypeClub-Windows-{version}.exe"),
            "portable": entry(f"TypeClub-Windows-{version}.zip"),
        },
        "linux": {"appimage": linux["x64"]["appimage"], "architectures": linux},
        "macos": {"architectures": mac},
    }


def inspect_package(path):
    size = path.stat().st_size
    if not size or not path.is_file():
        raise ValueError(f"Expected a nonempty package: {path}")
    with path.open("rb") as stream:
        digest = hashlib.sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return {"file": path.name, "size": size, "sha256": digest.hexdigest()}


def prepare(tag, assets, output, notes_file):
    version = release_version(tag)
    notes = check_release(tag)
    manifest = {
        "version": version,
        "releaseDate": datetime.now(timezone.utc).date().isoformat(),
        "releaseNotes": notes["en"],
        "releaseNotesByLocale": notes,
        "platforms": map_packages(version, lambda name: inspect_package(assets / name)),
    }
    expected = set(validate_manifest(manifest, version))
    actual = {path.name for path in assets.iterdir() if path != output}
    if actual != expected:
        raise ValueError(f"Unexpected release files: {', '.join(sorted(actual - expected))}")
    write_json(output, manifest)
    parts = []
    for locale, title in (("en", "English"), ("ru", "Русский")):
        parts.extend([f"## {title}", "", *[f"- {note}" for note in notes[locale]], ""])
    notes_file.write_text("\n".join(parts), encoding="utf-8")


def validate_manifest(manifest, version):
    if manifest["version"] != version:
        raise ValueError(f"Manifest version differs from v{version}")
    date.fromisoformat(manifest["releaseDate"])
    notes = manifest["releaseNotesByLocale"]
    validate_notes(notes)
    if manifest["releaseNotes"] != notes["en"]:
        raise ValueError("Legacy release notes must match the English notes")

    platforms = manifest["platforms"]
    files = {}
    groups = [platforms["windows"], *platforms["linux"]["architectures"].values(),
              *platforms["macos"]["architectures"].values()]
    for group in groups:
        for entry in group.values():
            name = entry["file"]
            if name in files or type(entry["size"]) is not int or entry["size"] <= 0 or not re.fullmatch(r"[a-f0-9]{64}", entry["sha256"]):
                raise ValueError(f"Invalid or duplicate package metadata for {name!r}")
            files[name] = entry

    if platforms != map_packages(version, files.__getitem__):
        raise ValueError("Unexpected release manifest package layout")
    return files


def download(tag, name, destination):
    url = f"https://github.com/{REPOSITORY}/releases/download/{tag}/{quote(name)}"
    subprocess.run(["curl", "--fail", "--silent", "--show-error", "--location",
                    "--proto", "=https", "--proto-redir", "=https", "--retry", "3",
                    "--connect-timeout", "15", "--max-time", "600", "--output", str(destination), url], check=True)


def update_targets(manifest):
    platforms = manifest["platforms"]
    yield "windows-x86_64", platforms["windows"]["installer"]
    yield "portable-x86_64", platforms["windows"]["portable"]
    for arch, cpu in (("x64", "x86_64"), ("arm64", "aarch64")):
        yield f"linux-{cpu}", platforms["linux"]["architectures"][arch]["appimage"]
        yield f"darwin-{cpu}", platforms["macos"]["architectures"][arch]["dmg"]


def rust_manifest(manifest, tag, staging, destination, local_assets):
    version = manifest["version"]
    platforms = {}
    sizes = {}
    for target, entry in update_targets(manifest):
        name = entry["file"]
        signature = staging / (name + ".sig")
        if local_assets is None:
            download(tag, signature.name, signature)
        else:
            shutil.copyfile(local_assets / signature.name, signature)
        if signature.stat().st_size > 8192:
            raise ValueError("Invalid package signature size")
        package = staging / name if (staging / name).exists() else destination / name
        subprocess.run(["node", str(ROOT / "apps/desktop/rust/verify-preview.mjs"), "--installer",
                        version, str(package), str(signature)], check=True)
        platforms[target] = {
            "url": "https://type-club.ru/downloads/" + name,
            "signature": signature.read_text(encoding="ascii").strip(),
        }
        sizes[target] = entry["size"]
    return {
        "version": version,
        "pub_date": manifest["releaseDate"] + "T00:00:00Z",
        "notes": "\n".join(manifest["releaseNotes"]),
        "releaseNotesByLocale": manifest["releaseNotesByLocale"],
        "size": sizes["windows-x86_64"],
        "sizes": sizes,
        "platforms": platforms,
    }


def sync(tag, destination, local_assets=None):
    # The production server is Linux. Lock the whole transaction across invocations.
    import fcntl

    version = release_version(tag)
    destination.mkdir(parents=True, exist_ok=True)
    current_path = destination / MANIFEST
    rust_path = destination / "rust" / MANIFEST
    with (destination / ".release.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        for channel in (current_path, rust_path):
            if channel.exists() and version_number(read_json(channel)["version"]) > version_number(version):
                raise ValueError(f"Refusing to replace a newer site release with {tag}")

        with TemporaryDirectory(prefix=".release-", dir=destination) as temporary:
            staging = Path(temporary)
            manifest_path = staging / MANIFEST
            if local_assets is None:
                download(tag, MANIFEST, manifest_path)
            else:
                manifest_path.write_bytes((local_assets / MANIFEST).read_bytes())
            manifest = read_json(manifest_path)
            files = validate_manifest(manifest, version)

            for name, entry in files.items():
                published = destination / name
                if published.exists():
                    if inspect_package(published) != entry:
                        raise ValueError(f"Published file differs from release: {name}")
                    continue
                staged = staging / name
                if local_assets is None:
                    download(tag, name, staged)
                else:
                    with (local_assets / name).open("rb") as source, staged.open("wb") as target:
                        shutil.copyfileobj(source, target)
                if inspect_package(staged) != entry:
                    raise ValueError(f"Size or checksum mismatch for {name}")

            rust_staged = staging / "rust.json"
            if version_number(version) >= RUST_FIRST:
                write_json(rust_staged, rust_manifest(manifest, tag, staging, destination, local_assets))
                rust_path.parent.mkdir(exist_ok=True)

            for name in files:
                staged = staging / name
                if staged.exists():
                    staged.chmod(0o644)
                    staged.replace(destination / name)
            # Switch feeds only after every package is available. If interrupted
            # between renames, both feeds still point at complete releases.
            if rust_staged.exists():
                rust_staged.chmod(0o644)
                rust_staged.replace(rust_path)
            manifest_path.chmod(0o644)
            manifest_path.replace(current_path)
    print(f"Published {tag} to {destination}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("check").add_argument("tag")
    build = commands.add_parser("prepare")
    build.add_argument("tag")
    build.add_argument("assets", type=Path)
    build.add_argument("manifest", type=Path)
    build.add_argument("notes", type=Path)
    mirror = commands.add_parser("sync")
    mirror.add_argument("tag")
    mirror.add_argument("destination", type=Path)
    mirror.add_argument("--assets", type=Path, help="Mirror a local release bundle for verification")
    args = parser.parse_args()
    try:
        if args.command == "check":
            check_release(args.tag)
        elif args.command == "prepare":
            prepare(args.tag, args.assets, args.manifest, args.notes)
        else:
            sync(args.tag, args.destination, args.assets)
    except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
