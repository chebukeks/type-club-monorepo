import unittest
from types import SimpleNamespace
from unittest.mock import patch

from app import storage_report as storage


class Capacity(unittest.TestCase):
    def scenario(self, mode="auto", quota=0, used=0, available=20, reason="local"):
        config = SimpleNamespace(storage_mode=mode, storage_warning=15, storage_critical=5, server_mb=quota)
        with patch.object(storage, "source", return_value=("ext4", reason)), patch.object(
            storage, "measure", return_value=dict(total=100, used=100-available, available=available)
        ):
            return storage.summarize(config, used, storage.probe("uploads", mode))

    def test_thresholds(self):
        for free, status in [(15,"ok"), (14,"warning"), (5,"warning"), (4,"critical"), (0,"critical")]:
            result = self.scenario(quota=100, used=(100-free)*1048576, available=free)
            self.assertEqual(result["disk_level"], status)
            self.assertEqual(result["quota_level"], status if free else "exhausted")

    def test_quota_and_disk_are_independent(self):
        result = self.scenario(quota=1, used=2*1048576)
        self.assertEqual((result["remaining"], result["quota_level"], result["disk_level"]), (0,"exhausted","ok"))
        self.assertFalse(result["disk_smaller"])
        result = self.scenario(quota=1, available=2)
        self.assertTrue(result["disk_smaller"])
        self.assertEqual((result["quota_level"], result["disk_level"]), ("ok","critical"))
        self.assertNotIn("remaining", self.scenario())
        self.assertIn("disk", self.scenario())

    def test_untrusted_and_manual(self):
        for reason in ("wsl", "virtual", "remote", "layered", "unknown"):
            for quota in (0, 100):
                auto = self.scenario(reason=reason, quota=quota)
                self.assertNotIn("disk", auto)
                self.assertNotIn("disk_level", auto)
                manual = self.scenario("filesystem", reason=reason, quota=quota)
                self.assertIn("disk", manual)
                self.assertEqual(manual["reason"], reason)

    def test_disabled_modes(self):
        for mode in ("quota", "hidden"):
            for quota in (0, 100):
                report = self.scenario(mode, quota=quota)
                self.assertNotIn("disk", report)
                self.assertEqual("remaining" in report, bool(quota and mode == "quota"))

    def test_failure(self):
        with patch.object(storage, "measure", side_effect=OSError):
            for mode in ("auto","filesystem"):
                self.assertEqual(storage.probe("missing",mode), {"reason":"unavailable"})
        with patch.object(storage, "measure", return_value={"total":100}), patch.object(storage,"source",side_effect=OSError):
            self.assertEqual(storage.probe("path","auto")["reason"], "unknown")

    def test_reserved_blocks(self):
        stats = SimpleNamespace(f_frsize=1024, f_blocks=100, f_bfree=10, f_bavail=4)
        with patch.object(storage.os, "statvfs", create=True, return_value=stats):
            self.assertEqual(storage.measure("."), dict(total=102400,used=92160,available=4096))

    @patch.object(storage.platform, "system", return_value="Linux")
    def test_desktop(self, _):
        for kernel in ("6.18-microsoft-standard-WSL2","6.12-linuxkit"):
            with patch.object(storage.platform, "release", return_value=kernel):
                self.assertIn(storage.source("uploads")[1], ("wsl","virtual"))

    @patch.object(storage.platform, "system", return_value="Linux")
    @patch.object(storage.platform, "release", return_value="6.8")
    def test_bind_mount(self, *_):
        hardware = storage.Path("/sys/devices/pci/ata1/host0/block/sda")
        mount = "9 1 8:0 /docker/volumes/test /uploads rw - ext4 /dev/sda rw"
        with patch.object(storage.os, "stat", return_value=SimpleNamespace(st_dev=1)), patch.object(
            storage.os, "major", create=True, return_value=8
        ), patch.object(storage.os, "minor", create=True, return_value=0), patch.object(
            storage.Path, "resolve", return_value=hardware
        ), patch.object(storage.Path, "exists", return_value=False), patch.object(
            storage.Path, "read_text", side_effect=[mount, "SATA SSD", mount.replace("ext4","nfs4")]
        ):
            self.assertEqual(storage.source("/uploads"), ("ext4","local"))
            self.assertEqual(storage.source("/uploads"), ("nfs4","remote"))
