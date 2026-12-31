"""Exercise CI recovery without Apple tools or write access to GitHub."""
import importlib.util
import io
from pathlib import Path
import plistlib
import subprocess
import unittest
from unittest.mock import patch, call


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


desktop = Path(__file__).resolve().parent
dmg = load(desktop / "rust/retry_hdiutil.py")
workflow = load(desktop.parents[1] / ".github/scripts/retry_desktop.py")


class WorkflowTest(unittest.TestCase):
    def setUp(self):
        self.api = self.enterContext(patch.object(workflow, "api", side_effect=self.request))
        self.job = dict(name="macos-arm64", conclusion="cancelled", steps=[], runner_id=0,
                        check_run_url="https://api.github.com/repos/example/project/check-runs/55")
        self.jobs = [self.job, dict(name="release", conclusion="skipped"), dict(name="validate", conclusion="success")]
        self.run_state = dict(status="completed", conclusion="failure", run_attempt=1)
        self.message = workflow.NO_RUNNER
        self.posts = []

    def request(self, path, method="GET"):
        if method == "POST":
            self.posts.append(path)
        elif path == "actions/runs/42/attempts/1/jobs?per_page=100":
            return dict(jobs=self.jobs, total_count=len(self.jobs))
        elif path == "actions/runs/42":
            return self.run_state
        elif path == "check-runs/55/annotations?per_page=100":
            return [dict(annotation_level="failure", message=self.message)]
        else:
            self.fail(path)

    def test_two_unassigned_runners_one_request(self):
        self.jobs.append(dict(self.job, name="macos-x64"))
        self.assertTrue(workflow.retry(42))
        self.assertEqual(self.posts, ["actions/runs/42/rerun-failed-jobs"])

    def test_only_checkout_dns(self):
        self.job.update(conclusion="failure", runner_id=123,
                        steps=[dict(name="Run actions/checkout@v7", conclusion="failure")])
        self.message = "Git exited with code 128"
        self.assertFalse(workflow.retry(42))
        self.message = "Could not resolve host: github.com"
        self.assertTrue(workflow.retry(42))
        self.job["steps"][0]["name"] = "Package macOS"
        self.assertFalse(workflow.retry(42))
        self.assertEqual(len(self.posts), 1)

    def test_never_retry_manual_cancel_second_attempt_or_mixed_failure(self):
        self.message = "Cancelled by user"
        self.assertFalse(workflow.retry(42))
        self.message = workflow.NO_RUNNER
        self.run_state["run_attempt"] = 2
        self.assertFalse(workflow.retry(42))
        self.run_state["run_attempt"] = 1
        self.run_state["conclusion"] = "cancelled"
        self.assertFalse(workflow.retry(42))
        self.run_state["conclusion"] = "failure"
        for name in ("windows-x64", "release", "macos-x64"):
            self.jobs.append(dict(name=name, conclusion="failure"))
            self.assertFalse(workflow.retry(42))
            self.jobs.pop()
        self.assertFalse(self.posts)


class DetachTest(unittest.TestCase):
    def setUp(self):
        self.run = self.enterContext(patch.object(dmg.subprocess, "run"))
        self.sleep = self.enterContext(patch.object(dmg.time, "sleep"))
        self.enterContext(patch.object(dmg.sys, "stderr", io.TextIOWrapper(io.BytesIO())))
        self.busy = subprocess.CompletedProcess([], 16, stderr=b"Resource busy")
        self.ok = subprocess.CompletedProcess([], 0, stderr=b"")

    def test_busy_then_success_only_retries_same_device(self):
        with patch.object(dmg, "report_holders") as report:
            self.run.side_effect = [self.busy, self.busy, self.ok]
            self.assertEqual(dmg.main(["detach", "/dev/disk2"]), 0)
            report.assert_called_once_with("/dev/disk2")
        self.assertEqual(self.sleep.call_args_list, [call(4), call(8)])
        self.assertEqual(self.run.call_args_list,
                         [call(["/usr/bin/hdiutil", "detach", "/dev/disk2"], stderr=subprocess.PIPE)] * 3)

    def test_still_busy_or_unrelated_error_propagates(self):
        with patch.object(dmg, "report_holders"):
            self.run.return_value = self.busy
            self.assertEqual(dmg.main(["detach", "/Volumes/test"]), 16)
            self.assertEqual(self.run.call_count, 3)
            self.run.return_value = subprocess.CompletedProcess([], 5, stderr=b"Permission denied")
            self.assertEqual(dmg.main(["detach", "/Volumes/test"]), 5)
            self.assertEqual(self.run.call_count, 4)

    def test_diagnostics_do_not_match_different_disks(self):
        images = [{"system-entities": [{"dev-entry": "/dev/disk2s1", "mount-point": "/Volumes/test"},
                                       {"dev-entry": "/dev/disk20s1", "mount-point": "/Volumes/other"}]}]
        with patch.object(dmg.subprocess, "check_output", return_value=plistlib.dumps({"images": images})):
            self.run.return_value = subprocess.CompletedProcess([], 0, stdout=b"")
            dmg.report_holders("/dev/disk2")
            self.assertEqual(self.run.call_count, 1)
            self.assertEqual(self.run.call_args.args[0][-1], "/Volumes/test")

    def test_other_commands_pass_through(self):
        with patch.object(dmg.os, "execv", side_effect=SystemExit) as execute:
            with self.assertRaises(SystemExit):
                dmg.main(["verify", "example.dmg"])
            execute.assert_called_once_with(dmg.HDIUTIL, [dmg.HDIUTIL, "verify", "example.dmg"])
        self.run.assert_not_called()
