#!/usr/bin/env python3
"""Run an installed, Node-based Gemini CLI under its own macOS process name."""

import hashlib
import os
from pathlib import Path
import shutil
import sys
import tempfile


def executable(name):
    path = shutil.which(name)
    if not path:
        raise SystemExit(f"Cannot find {name} on PATH")
    return Path(path).resolve(strict=True)


def runtime(node, cache):
    # Include the installation path: Homebrew uses @loader_path/../lib.
    digest = hashlib.sha256(os.fsencode(node))
    with node.open("rb") as src:
        for block in iter(lambda: src.read(1024 * 1024), b""):
            digest.update(block)
    version = cache / digest.hexdigest()
    target = version / "bin" / "gemini-node"
    if not version.exists():
        cache.mkdir(parents=True, exist_ok=True, mode=0o700)
        with tempfile.TemporaryDirectory(dir=cache) as tmp:
            candidate = Path(tmp) / "runtime"
            (candidate / "bin").mkdir(parents=True)
            shutil.copy2(node, candidate / "bin" / target.name)
            (candidate / "lib").symlink_to(node.parent.parent / "lib", target_is_directory=True)
            try:
                candidate.rename(version)
            except OSError:
                # Another invocation may already have installed this version.
                if not target.is_file():
                    raise
    if target.is_symlink() or not target.is_file() or not os.access(target, os.X_OK):
        raise SystemExit("Invalid Gemini runtime")
    return target


def main():
    script = executable("gemini")
    with script.open("rb") as cli:
        first = cli.readline(256)
    if not first.startswith(b"#!") or b"node" not in first:
        raise SystemExit("Gemini is no longer a Node CLI. Check its process rule before launching.")
    cache = Path.home() / ".local" / "share" / "sing-box-deploy" / "gemini-node"
    previous = os.umask(0o077)
    try:
        node = runtime(executable("node"), cache)
    finally:
        os.umask(previous)
    os.execv(node, [str(node), str(script), *sys.argv[1:]])


if __name__ == "__main__":
    main()
