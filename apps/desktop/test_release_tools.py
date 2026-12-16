import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from subprocess import CalledProcessError

import release_tools as release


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
        (self.assets / (name + ".sig")).write_text("test-signature\n")
        with patch.object(release.subprocess, "run") as verify:
            for _ in range(2):
                release.sync("v0.9.27", self.destination, self.assets)
            self.assertEqual(verify.call_count, 2)
            args = verify.call_args.args[0]
            self.assertEqual(args[2:5], ["--installer", "0.9.27", str(self.destination / name)])
            self.assertTrue(verify.call_args.kwargs["check"])
        feed = release.read_json(self.destination / "rust/latest.json")
        self.assertEqual(feed["version"], "0.9.27")
        self.assertEqual(feed["size"], installer["size"])
        self.assertEqual(feed["platforms"]["windows-x86_64"], {
            "url": "https://type-club.ru/downloads/" + name,
            "signature": "test-signature",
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
