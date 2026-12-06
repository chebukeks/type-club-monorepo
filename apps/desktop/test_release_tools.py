import importlib.util
from pathlib import Path
import tempfile
import unittest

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

        def create_package(name):
            path = self.assets / name
            path.write_text(name, encoding="utf-8")
            return release.inspect_package(path)

        self.manifest = {
            "version": "0.9.21",
            "releaseDate": "2026-01-01",
            "releaseNotes": ["Desktop update"],
            "releaseNotesByLocale": {"en": ["Desktop update"], "ru": ["Обновление"]},
            "platforms": release.map_packages("0.9.21", create_package),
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

    def test_refuses_to_replace_a_newer_release(self):
        release.write_json(self.current, {"version": "0.9.22"})

        with self.assertRaisesRegex(ValueError, "newer site release"):
            release.sync("v0.9.21", self.destination, self.assets)

        self.assertEqual(release.read_json(self.current), {"version": "0.9.22"})
