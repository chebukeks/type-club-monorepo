"""Run with python -m unittest discover -s selfhost."""
import io
import tarfile
import unittest
from contextlib import redirect_stderr

from archive import REQUIRED, VOLUMES, verify
from restore_live import verify as verify_live


def fixture(smtp=True):
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w:gz") as archive:
        for folder in VOLUMES:
            entry = tarfile.TarInfo(folder)
            entry.type = tarfile.DIRTYPE
            archive.addfile(entry)
        for name in REQUIRED | ({"backend_keys/smtp"} if smtp else set()):
            entry = tarfile.TarInfo(name)
            content = b"16" if name == "pgdata/PG_VERSION" else bytes(64)
            entry.size = len(content)
            archive.addfile(entry, io.BytesIO(content))
    stream.seek(0)
    return stream


class BackupChecks(unittest.TestCase):
    def test_current(self):
        stream = fixture()
        verify(stream)
        self.assertEqual(stream.tell(), 0)

    def test_legacy_missing_smtp(self):
        with redirect_stderr(io.StringIO()) as warning:
            verify(fixture(smtp=False))
        self.assertIn("SMTP", warning.getvalue())

    def test_truncated_trailer(self):
        with self.assertRaises(EOFError):
            verify(io.BytesIO(fixture().getvalue()[:-4]))

    def test_bad_checksum(self):
        data = bytearray(fixture().getvalue())
        data[-8] ^= 1
        with self.assertRaises(OSError):
            verify(io.BytesIO(data))


class LiveChecks(unittest.TestCase):
    def test_reject_cold_archive(self):
        with self.assertRaises(ValueError):
            verify_live(fixture())

    def test_rewind_live_archive(self):
        stream = io.BytesIO()
        with tarfile.open(fileobj=stream, mode="w:gz") as archive:
            for name in ("uploads", "collabdata"):
                entry = tarfile.TarInfo(name)
                entry.type = tarfile.DIRTYPE
                archive.addfile(entry)
            entry = tarfile.TarInfo("database.dump")
            entry.size = 5
            archive.addfile(entry, io.BytesIO(b"PGDMP"))
        stream.seek(0)
        verify_live(stream)
        self.assertEqual(stream.tell(), 0)
