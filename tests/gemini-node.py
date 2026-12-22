"""Exercise the Gemini launcher without an account or external requests."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


launcher = Path(__file__).resolve().parents[1] / "scripts" / "gemini-node.py"
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    script = root / "gemini"
    script.write_text("""#!/usr/bin/env node
const child = require("node:child_process");
const exec = child.execFileSync(process.execPath, ["-p", "process.execPath"], {encoding: "utf8"});
console.log(JSON.stringify([process.execPath, exec.trim(), process.argv.slice(2), process.umask()]));
""")
    script.chmod(0o700)
    env = dict(os.environ, HOME=tmp, PATH=tmp+os.pathsep+os.environ["PATH"])
    args = ["--version", "two words", "$HOME", ""]
    command = [sys.executable, str(launcher), *args]
    for _ in range(2):
        result = subprocess.check_output(command, env=env, text=True, umask=0o022)
        name, child, passed, mask = json.loads(result)
        assert name == child and Path(name).name == "gemini-node"
        assert root.resolve() in Path(name).parents and passed == args and mask == 0o022
    assert len(list(root.rglob("bin/gemini-node"))) == 1
    script.write_text("#!/bin/sh\nexit 0\n")
    assert subprocess.run(command, env=env, capture_output=True).returncode != 0
print("Gemini CLI and its Node child share a dedicated executable. Arguments and umask preserved.")
