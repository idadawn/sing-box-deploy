#!/usr/bin/env python3
"""Keep a server-side snapshot of ACL4SSR rule data."""

import fcntl
import json
import os
import re
import shutil
import tarfile
import tempfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from urllib.request import Request, urlopen


REPOSITORY = "ACL4SSR/ACL4SSR"
BRANCH = "master"
REQUIRED_FILES = (
    "LICENCE",
    "Acl/banAD.acl",
    "Clash/Providers/ProxyGFWlist.yaml",
    "Clash/mrs/ProxyGFWlist_domain.mrs",
)


def download(url):
    request = Request(url, headers={"User-Agent": "sing-box-deploy-acl4ssr-sync"})
    return urlopen(request, timeout=30)


def extract_rules(archive, destination, sha):
    with tarfile.open(archive, "r:gz") as source:
        for member in source:
            if not member.isfile():
                continue
            path = PurePosixPath(member.name)
            if path.parts[:1] != (f"ACL4SSR-{sha}",) or ".." in path.parts:
                raise ValueError(f"Unexpected archive path: {member.name}")
            relative = PurePosixPath(*path.parts[1:])
            if not relative.parts or relative.parts[0] not in {"Acl", "Clash", "README.md", "LICENCE"}:
                continue
            output = destination / relative
            output.parent.mkdir(parents=True, exist_ok=True)
            with source.extractfile(member) as contents, output.open("xb") as target:
                shutil.copyfileobj(contents, target)

    if not complete_snapshot(destination):
        raise ValueError("Archive is missing required ACL4SSR rule files")


def complete_snapshot(snapshot):
    return all(
        (snapshot / name).is_file() and (snapshot / name).stat().st_size > 0
        for name in REQUIRED_FILES
    )


def sync(state):
    with download(f"https://api.github.com/repos/{REPOSITORY}/git/ref/heads/{BRANCH}") as response:
        sha = json.load(response)["object"]["sha"]
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise ValueError(f"Invalid ACL4SSR commit: {sha!r}")

    current = state / "current"
    previous_sha = os.readlink(current) if current.is_symlink() else None
    snapshot = state / sha
    if previous_sha == sha and complete_snapshot(snapshot):
        print(f"ACL4SSR already current at {sha}")
        return

    with tempfile.TemporaryDirectory(prefix=".staging-", dir=state) as temporary:
        staging = Path(temporary)
        if not complete_snapshot(snapshot):
            archive = staging / "upstream.tar.gz"
            with download(f"https://codeload.github.com/{REPOSITORY}/tar.gz/{sha}") as response:
                archive.write_bytes(response.read())
            rules = staging / "rules"
            extract_rules(archive, rules, sha)
            metadata = {
                "repository": f"https://github.com/{REPOSITORY}",
                "branch": BRANCH,
                "commit": sha,
                "synced_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            }
            (rules / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
            if snapshot.is_dir():
                snapshot.rename(staging / "incomplete")
            rules.rename(snapshot)

        candidate = staging / "current"
        candidate.symlink_to(sha, target_is_directory=True)
        candidate.replace(current)

    for path in state.iterdir():
        if path.name not in {sha, previous_sha} and re.fullmatch(r"[0-9a-f]{40}", path.name):
            shutil.rmtree(path)
    print(f"ACL4SSR snapshot is ready at {sha}")


if __name__ == "__main__":
    state_directory = Path(os.environ["STATE_DIRECTORY"])
    with (state_directory / ".sync.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        sync(state_directory)
