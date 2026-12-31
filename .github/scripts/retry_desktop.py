"""Retry one failed desktop attempt only for observed macOS infrastructure errors."""
import json
import os
import subprocess

MAC = {"macos-arm64", "macos-x64"}
NO_RUNNER = "The job was not acquired by Runner of type hosted even after multiple attempts"


def api(path, method="GET"):
    endpoint = "repos/" + os.environ["GITHUB_REPOSITORY"] + "/" + path
    raw = subprocess.check_output(["gh", "api", "--method", method, endpoint])
    return json.loads(raw) if raw.strip() else None


def transient(job):
    if job["name"] not in MAC:
        return False
    steps = job.get("steps") or []
    if job["conclusion"] == "cancelled" and not job.get("runner_id") and not steps:
        signature = NO_RUNNER
    elif (job["conclusion"] == "failure" and
          [s["name"] for s in steps if s["conclusion"] == "failure"] == ["Run actions/checkout@v7"]):
        signature = "Could not resolve host: github.com"
    else:
        return False
    check = int(job["check_run_url"].rsplit("/", 1)[1])
    annotations = api(f"check-runs/{check}/annotations?per_page=100")
    return any(a["annotation_level"] == "failure" and signature in a["message"] for a in annotations)


def retry(run_id):
    path = f"actions/runs/{run_id}"
    data = api(path + "/attempts/1/jobs?per_page=100")
    jobs = data["jobs"]
    if len(jobs) != data["total_count"]:
        return False
    failed = [j for j in jobs if j["conclusion"] != "success"
              and not (j["name"] == "release" and j["conclusion"] == "skipped")]
    if not failed or not all(transient(j) for j in failed):
        return False
    # A maintainer may already have rerun or cancelled the workflow.
    run = api(path)
    if run["run_attempt"] != 1 or run["status"] != "completed" or run["conclusion"] != "failure":
        return False
    print("Retrying", ", ".join(j["name"] for j in failed), flush=True)
    api(path + "/rerun-failed-jobs", "POST")
    return True


if __name__ == "__main__":
    if not retry(int(os.environ["RUN_ID"])):
        print("No eligible macOS infrastructure failure.")
