import importlib.util
from pathlib import Path
import plistlib
import shutil
import tempfile
import unittest
from unittest.mock import patch
from subprocess import CalledProcessError

import release_tools as release


class MacPackageTest(unittest.TestCase):
    """Exercise packaging guards without requiring Apple tools on the test host."""

    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        path = Path(__file__).parent / "rust/package-unix.py"
        spec = importlib.util.spec_from_file_location("package_unix", path)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        self.output = root / "release"
        self.output.mkdir()
        self.bundle = root / "bundle"
        self.app = self.bundle / "macos/TypeClub.app"
        self.exe = Path("Contents/MacOS/TypeClub")
        (self.app / self.exe).parent.mkdir(parents=True)
        (self.app / self.exe).write_bytes(b"fixture")
        (self.app / self.exe).chmod(0o755)
        (self.app / "Contents/Info.plist").write_bytes(plistlib.dumps({
            "CFBundleShortVersionString": "1.0.0",
            "CFBundleExecutable": "TypeClub",
            "CFBundleIdentifier": "com.type-club.app",
        }))
        (self.bundle / "dmg").mkdir()
        (self.bundle / "dmg/test.dmg").touch()
        self.corrupt = None
        self.calls = []
        self.enterContext(patch.object(self.module, "run", self.apple_tool))

    def apple_tool(self, *args):
        self.calls.append(args)
        if args[:2] == ("ditto", "-c"):
            args[-1].touch()
        elif args[:2] in (("ditto", "-x"), ("hdiutil", "attach")):
            dest = args[-1] if args[0] == "ditto" else args[-2]
            app = dest / self.app.name
            shutil.copytree(self.app, app)
            if self.corrupt == args[0]:
                (app / self.exe).write_bytes(b"changed")

    def package(self, arch):
        names = release.map_packages("1.0.0", str)["macos"]["architectures"][arch]
        self.module.package_mac(self.bundle, self.output, names, arch, "1.0.0", "com.type-club.app")

    def test_verifies_both_copies_for_each_architecture(self):
        for arch, cpu in (("x64", "x86_64"), ("arm64", "arm64")):
            self.calls.clear()
            self.package(arch)
            self.assertEqual([c[-1] for c in self.calls if c[0] == "lipo"], [cpu] * 3)
        self.assertEqual(len(list(self.output.iterdir())), 4)

    def test_rejects_replaced_zip_before_mounting(self):
        self.corrupt = "ditto"
        with self.assertRaisesRegex(ValueError, "ZIP executable"):
            self.package("x64")
        self.assertFalse(any(c[:2] == ("hdiutil", "attach") for c in self.calls))
        self.assertEqual(list(self.output.iterdir()), [])

    def test_detaches_replaced_dmg_without_staging_files(self):
        self.corrupt = "hdiutil"
        with self.assertRaisesRegex(ValueError, "DMG executable"):
            self.package("arm64")
        self.assertEqual(self.calls[-1][:2], ("hdiutil", "detach"))
        self.assertEqual(list(self.output.iterdir()), [])


@unittest.skipUnless(importlib.util.find_spec("fcntl"), "Production sync requires POSIX file locking")
class ReleaseSyncTest(unittest.TestCase):
    def setUp(self):
        workspace = self.enterContext(tempfile.TemporaryDirectory())
        self.assets = Path(workspace) / "assets"
        self.assets.mkdir()
        self.destination = Path(workspace) / "site"
        self.destination.mkdir()
        self.current = self.destination / release.MANIFEST
        self.previous = {"version": "0.9.20"}
        release.write_json(self.current, self.previous)

        self.create_release("0.9.21")

    def create_release(self, version):
        def create_package(name):
            path = self.assets / name
            path.write_text(name, encoding="utf-8")
            return release.inspect_package(path)

        self.manifest = {
            "version": version,
            "releaseDate": "2026-01-01",
            "releaseNotes": ["Desktop update"],
            "releaseNotesByLocale": {"en": ["Desktop update"], "ru": ["Обновление"]},
            "platforms": release.map_packages(version, create_package),
        }
        release.write_json(self.assets / release.MANIFEST, self.manifest)

    def test_keeps_previous_manifest_if_a_package_is_corrupt(self):
        package = self.manifest["platforms"]["windows"]["portable"]["file"]
        (self.assets / package).write_bytes(b"invalid")

        with self.assertRaisesRegex(ValueError, "checksum mismatch"):
            release.sync("v0.9.21", self.destination, self.assets)

        self.assertEqual(release.read_json(self.current), self.previous)
        self.assertEqual(list(self.destination.glob("TypeClub-*")), [])

    def test_mirrors_all_packages_and_allows_retry(self):
        release.sync("v0.9.21", self.destination, self.assets)
        release.sync("v0.9.21", self.destination, self.assets)

        self.assertEqual(release.read_json(self.current), self.manifest)
        self.assertEqual(len(list(self.destination.glob("TypeClub-*"))), 12)
        self.assertFalse((self.destination / "rust").exists())

    def test_signed_feed_uses_installer_and_rechecks_signature_on_retry(self):
        self.create_release("0.9.27")
        installer = self.manifest["platforms"]["windows"]["installer"]
        name = installer["file"]
        for target, entry in release.update_targets(self.manifest):
            (self.assets / (entry["file"] + ".sig")).write_text(target + "-signature\n")
        with patch.object(release.subprocess, "run") as verify:
            for _ in range(2):
                release.sync("v0.9.27", self.destination, self.assets)
            self.assertEqual(verify.call_count, 12)
            args = verify.call_args_list[6].args[0]
            self.assertEqual(args[2:5], ["--installer", "0.9.27", str(self.destination / name)])
            self.assertTrue(verify.call_args.kwargs["check"])
        feed = release.read_json(self.destination / "rust/latest.json")
        self.assertEqual(feed["version"], "0.9.27")
        self.assertEqual(feed["size"], installer["size"])
        self.assertEqual(feed["releaseNotesByLocale"], self.manifest["releaseNotesByLocale"])
        self.assertEqual(set(feed["platforms"]), {"windows-x86_64", "portable-x86_64",
                         "linux-x86_64", "linux-aarch64", "darwin-x86_64", "darwin-aarch64"})
        for target, entry in release.update_targets(self.manifest):
            self.assertEqual(feed["sizes"][target], entry["size"])
            self.assertEqual(feed["platforms"][target]["signature"], target + "-signature")
            self.assertTrue(feed["platforms"][target]["url"].endswith("/" + entry["file"]))
        self.assertEqual(feed["platforms"]["windows-x86_64"], {
            "url": "https://type-club.ru/downloads/" + name,
            "signature": "windows-x86_64-signature",
        })
        self.assertEqual(release.read_json(self.current), self.manifest)

    def test_unsigned_or_invalid_installer_cannot_change_either_channel(self):
        self.create_release("0.9.27")
        feed = self.destination / "rust/latest.json"
        feed.parent.mkdir()
        release.write_json(feed, self.previous)
        with self.assertRaises(FileNotFoundError):
            release.sync("v0.9.27", self.destination, self.assets)
        (self.assets / "TypeClub-Windows-0.9.27.exe.sig").write_text("invalid")
        with patch.object(release.subprocess, "run", side_effect=CalledProcessError(1, "node")):
            with self.assertRaises(CalledProcessError):
                release.sync("v0.9.27", self.destination, self.assets)
        for channel in (self.current, feed):
            self.assertEqual(release.read_json(channel), self.previous)
        self.assertEqual(list(self.destination.glob("TypeClub-*")), [])

    def test_refuses_rollback_after_only_rust_feed_was_switched(self):
        feed = self.destination / "rust/latest.json"
        feed.parent.mkdir()
        release.write_json(feed, {"version": "0.9.27"})
        with self.assertRaisesRegex(ValueError, "newer site release"):
            release.sync("v0.9.21", self.destination, self.assets)

    def test_refuses_to_replace_a_newer_release(self):
        release.write_json(self.current, {"version": "0.9.22"})

        with self.assertRaisesRegex(ValueError, "newer site release"):
            release.sync("v0.9.21", self.destination, self.assets)

        self.assertEqual(release.read_json(self.current), {"version": "0.9.22"})
