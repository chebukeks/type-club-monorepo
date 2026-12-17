"""Package the previously built Tauri UI on a Linux or macOS runner."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import plistlib
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from release_tools import map_packages


def run(*args):
    subprocess.run(args, check=True, cwd=ROOT)


def check_mac_app(app, arch, version, identifier):
    contents = app / "Contents"
    binary = contents / "MacOS/TypeClub"
    with (contents / "Info.plist").open("rb") as stream:
        info = plistlib.load(stream)
    if (info["CFBundleShortVersionString"] != version
            or info["CFBundleIdentifier"] != identifier
            or info["CFBundleExecutable"] != binary.name):
        raise ValueError(f"Unexpected macOS application identity in {app}")
    if not os.access(binary, os.X_OK) or (contents / "Frameworks/Electron Framework.framework").exists():
        raise ValueError(f"Unexpected application payload in {app}")
    run("lipo", binary, "-verify_arch", "arm64" if arch == "arm64" else "x86_64")
    if os.environ.get("APPLE_CERTIFICATE"):
        run("codesign", "--verify", "--deep", "--strict", app)
        run("xcrun", "stapler", "validate", app)
    digest = hashlib.sha256()
    with binary.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.digest()


def package_mac(bundle, output, names, arch, version, identifier):
    app = bundle / "macos/TypeClub.app"
    dmg, = (bundle / "dmg").glob("*.dmg")
    expected = check_mac_app(app, arch, version, identifier)
    run("hdiutil", "verify", dmg)
    with TemporaryDirectory(dir=output) as temp:
        archive = Path(temp) / names["zip"]
        extracted = Path(temp) / "unpacked"
        mount = Path(temp) / "volume"
        run("ditto", "-c", "-k", "--keepParent", app, archive)
        run("ditto", "-x", "-k", archive, extracted)
        if check_mac_app(extracted / app.name, arch, version, identifier) != expected:
            raise ValueError("ZIP executable differs from the built application")
        mount.mkdir()
        run("hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, dmg)
        try:
            if check_mac_app(mount / app.name, arch, version, identifier) != expected:
                raise ValueError("DMG executable differs from the built application")
        finally:
            run("hdiutil", "detach", mount)
        shutil.copy2(dmg, output / names["dmg"])
        archive.replace(output / names["zip"])


def main():
    native = {"x86_64": "x64", "arm64": "arm64", "aarch64": "arm64"}[platform.machine()]
    parser = argparse.ArgumentParser()
    parser.add_argument("--arch", choices=["x64", "arm64"], default=native)
    arch = parser.parse_args().arch
    mac = sys.platform == "darwin"
    if not mac and sys.platform != "linux":
        parser.error("Use a Linux or macOS runner")

    package = json.loads((ROOT / "package.json").read_text())
    version = package["version"]
    names = map_packages(version, str)["macos" if mac else "linux"]["architectures"][arch]
    output = ROOT / "release" / version
    output.mkdir(parents=True, exist_ok=True)
    windows = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text())["app"]["windows"]
    windows[0]["title"] = "TypeClub"
    config = {
        "productName": "TypeClub",
        "mainBinaryName": "TypeClub" if mac else "type-club",
        "identifier": "com.type-club.app",
        "version": version,
        "app": {"windows": windows},
        "bundle": {
            "category": "Productivity",
            "publisher": "Type Club",
            "shortDescription": package["description"],
            "homepage": package["homepage"],
            "targets": ["app", "dmg"] if mac else ["deb", "rpm", "appimage"],
            # Tauri embeds the window PNG even when the app bundle uses ICNS.
            "icon": ["../build/icons/icon.png"],
            "resources": None,
            "fileAssociations": [{"ext": ["md", "markdown"], "name": "Markdown",
                                  "mimeType": "text/markdown", "role": "Editor"}],
        },
    }
    target = []
    directory = ROOT / "src-tauri/target"
    if mac:
        config["bundle"]["icon"].insert(0, "../build/icon.icns")
        config["bundle"]["macOS"] = {"minimumSystemVersion": "11.0"}
        cpu = "aarch64" if arch == "arm64" else "x86_64"
        triple = f"{cpu}-apple-darwin"
        target = ["--target", triple]
        directory /= triple
        run("rustup", "target", "add", triple)
        if os.environ.get("APPLE_CERTIFICATE"):
            # Tauri imports the base64 PKCS#12 certificate into a temporary keychain.
            import base64
            subject = subprocess.check_output(
                ["openssl", "pkcs12", "-clcerts", "-nokeys", "-passin", "env:APPLE_CERTIFICATE_PASSWORD"],
                input=base64.b64decode(os.environ["APPLE_CERTIFICATE"]),
            )
            identity = subprocess.check_output(
                ["openssl", "x509", "-noout", "-subject", "-nameopt", "sep_multiline"],
                input=subject,
            ).decode()
            common_name, = (line.split("=", 1)[1].strip() for line in identity.splitlines()
                            if line.strip().startswith("CN="))
            os.environ["APPLE_SIGNING_IDENTITY"] = common_name
    else:
        os.environ["APPIMAGE_EXTRACT_AND_RUN"] = "1"
        if arch != native:
            cpu = "aarch64" if arch == "arm64" else "x86_64"
            triple = f"{cpu}-unknown-linux-gnu"
            target = ["--target", triple]
            directory /= triple
    bundle = directory / "release/bundle"
    # A previous build for this architecture must never supply a missing package.
    for kind in names:
        if kind != "zip":
            for old in (bundle / kind).glob("*.AppImage" if kind == "appimage" else f"*.{kind}"):
                old.unlink()
    run("npm", "exec", "--yes", "--package=@tauri-apps/cli@2.13.0", "--",
        "tauri", "build", *target, "--config", json.dumps(config), "--", "--locked")
    if mac:
        return package_mac(bundle, output, names, arch, version, config["identifier"])
    for kind, name in names.items():
        ext = "AppImage" if kind == "appimage" else kind
        artifact, = (bundle / kind).glob(f"*.{ext}")
        if kind == "deb":
            actual = subprocess.check_output(["dpkg-deb", "-f", artifact, "Architecture"], text=True).strip()
            if actual != ("arm64" if arch == "arm64" else "amd64"):
                raise ValueError(f"Unexpected DEB architecture {actual}")
        elif kind == "rpm":
            actual = subprocess.check_output(["rpm", "-qp", "--qf", "%{ARCH}", artifact], text=True).strip()
            if actual != ("aarch64" if arch == "arm64" else "x86_64"):
                raise ValueError(f"Unexpected RPM architecture {actual}")
        elif kind == "appimage":
            with artifact.open("rb") as stream:
                header = stream.read(20)
            if header[:4] != b"\x7fELF" or int.from_bytes(header[18:20], "little") != (183 if arch == "arm64" else 62):
                raise ValueError("Unexpected AppImage architecture")
        shutil.copy2(artifact, output / name)


if __name__ == "__main__":
    main()
