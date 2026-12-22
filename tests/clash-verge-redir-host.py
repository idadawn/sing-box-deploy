#!/usr/bin/env python3
"""Black-box tests for scripts/clash-verge-redir-host.py using temporary Clash Verge layouts."""

import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "clash-verge-redir-host.py"
TEMPLATE = (ROOT / "config" / "clash-verge-redir-host-merge.yaml").read_text(encoding="utf-8")


def remote(uid, name, merge):
    return [
        "- uid: " + uid,
        "  type: remote",
        "  name: " + name,
        "  file: " + uid + ".yaml",
        "  url: https://example.invalid/sub?token=fixture",
        "  selected:",
        "  - name: 🚀 节点选择",
        "    now: DIRECT",
        "  option:",
        "    update_interval: 720",
        "    allow_auto_update: true",
        "    merge: " + merge,
        "    script: s-" + uid,
    ]


def make_config(root, lines):
    cfg = root / "clash-verge"
    (cfg / "profiles").mkdir(parents=True)
    head = ["# Profiles Config for Clash Verge", "current: r-dawn", "items:", "- uid: Merge", "  type: merge", "  file: Merge.yaml"]
    (cfg / "profiles.yaml").write_text("\n".join(head + lines + [""]), encoding="utf-8")
    (cfg / "profiles" / "Merge.yaml").write_text("# global merge\nprofile:\n  store-selected: true\n", encoding="utf-8")
    return cfg


def run(cfg, *extra):
    return subprocess.run([sys.executable, str(SCRIPT), "--dir", str(cfg), *extra], capture_output=True, text=True)


def blank_merge(parent, uid):
    path = parent / "profiles" / (uid + ".yaml")
    path.write_text("# Profile Enhancement Merge Template for Clash Verge\n", encoding="utf-8")
    return path


def test_fresh_install_and_idempotence():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        cfg = make_config(root, ["- uid: m-dawn", "  type: merge", "  file: m-dawn.yaml", "- uid: m-zw", "  type: merge", "  file: m-zw.yaml", "- uid: m-other", "  type: merge", "  file: m-other.yaml"] + remote("r-dawn", "DAWN", "m-dawn") + remote("r-zw", "ZW", "m-zw"))
        dawn = blank_merge(cfg, "m-dawn")
        zw = blank_merge(cfg, "m-zw")
        other = blank_merge(cfg, "m-other")
        other_text = other.read_text(encoding="utf-8")
        before = run(cfg, "--check")
        assert before.returncode == 1, before.stdout + before.stderr
        assert dawn.read_text(encoding="utf-8") == "# Profile Enhancement Merge Template for Clash Verge\n"
        first = run(cfg)
        assert first.returncode == 0, first.stdout + first.stderr
        assert "Subscriptions: 2; merge files changed: 2" in first.stdout, first.stdout
        assert dawn.read_text(encoding="utf-8") == TEMPLATE
        assert zw.read_text(encoding="utf-8") == TEMPLATE
        assert other.read_text(encoding="utf-8") == other_text
        assert (cfg / "profiles" / "Merge.yaml").read_text(encoding="utf-8").startswith("# global merge")
        second = run(cfg)
        assert second.returncode == 0 and "merge files changed: 0" in second.stdout, second.stdout
        assert dawn.read_text(encoding="utf-8") == TEMPLATE
        after = run(cfg, "--check")
        assert after.returncode == 0 and after.stdout.count("ok  ") == 2, after.stdout


def test_custom_merge_is_preserved_and_backed_up():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        cfg = make_config(root, ["- uid: m-deep", "  type: merge", "  file: m-deep.yaml"] + remote("r-deep", "DEEP", "m-deep"))
        custom = "profile:\n  store-selected: true\ndns:\n  nameserver:\n    - 1.1.1.1\n  enhanced-mode: fake-ip\nrules:\n  - MATCH,DIRECT\n"
        deep = root / "clash-verge" / "profiles" / "m-deep.yaml"
        deep.write_text(custom, encoding="utf-8")
        result = run(cfg)
        assert result.returncode == 0, result.stdout + result.stderr
        updated = deep.read_text(encoding="utf-8")
        assert "profile:\n  store-selected: true" in updated
        assert "  nameserver:\n    - 1.1.1.1" in updated
        assert updated.count("enhanced-mode: redir-host") == 1 and "fake-ip" not in updated
        assert "rules:\n  - MATCH,DIRECT" in updated
        backups = list((cfg / ".redir-host-backups").glob("*/m-deep.yaml"))
        assert len(backups) == 1 and backups[0].read_text(encoding="utf-8") == custom
        # A dns mapping without enhanced-mode gets one inserted, keeping sibling keys.
        deep.write_text("profile:\n  store-selected: true\ndns:\n  nameserver:\n    - 1.1.1.1\n# keep this comment\nrules: []\n", encoding="utf-8")
        second = run(cfg)
        assert second.returncode == 0, second.stdout + second.stderr
        updated = deep.read_text(encoding="utf-8")
        assert updated.count("dns:") == 1 and updated.count("enhanced-mode: redir-host") == 1
        assert "  nameserver:\n    - 1.1.1.1\n  enhanced-mode: redir-host\n# keep this comment\nrules: []" in updated, updated
        # A merge without a dns block gets one appended.
        deep.write_text("profile:\n  store-selected: true\n", encoding="utf-8")
        third = run(cfg)
        assert third.returncode == 0, third.stdout + third.stderr
        assert deep.read_text(encoding="utf-8") == "profile:\n  store-selected: true\ndns:\n  enhanced-mode: redir-host\n"


def test_missing_merge_fails_without_partial_writes():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        cfg = make_config(root, ["- uid: m-dawn", "  type: merge", "  file: m-dawn.yaml"] + remote("r-dawn", "DAWN", "m-dawn") + ["- uid: r-broken", "  type: remote", "  name: Broken", "  file: r-broken.yaml", "  option:", "    update_interval: 720"])
        dawn = blank_merge(cfg, "m-dawn")
        original = dawn.read_text(encoding="utf-8")
        result = run(cfg)
        assert result.returncode == 2 and "Broken" in result.stderr and "no local merge template" in result.stderr, (result.returncode, result.stdout, result.stderr)
        assert dawn.read_text(encoding="utf-8") == original
        assert not (cfg / ".redir-host-backups").exists()


def test_shared_merge_and_unsupported_flow_style():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        cfg = make_config(root, ["- uid: m-shared", "  type: merge", "  file: m-shared.yaml"] + remote("r-a", "A", "m-shared") + remote("r-b", "B", "m-shared"))
        shared = blank_merge(cfg, "m-shared")
        result = run(cfg)
        assert result.returncode == 0 and "Subscriptions: 2; merge files changed: 1" in result.stdout, result.stdout
        assert shared.read_text(encoding="utf-8") == TEMPLATE
        shared.write_text("dns: {nameserver: [1.1.1.1]}\n", encoding="utf-8")
        bad = run(cfg)
        assert bad.returncode == 2 and "flow-style" in bad.stderr, (bad.returncode, bad.stderr)


test_fresh_install_and_idempotence()
test_custom_merge_is_preserved_and_backed_up()
test_missing_merge_fails_without_partial_writes()
test_shared_merge_and_unsupported_flow_style()
print("Clash Verge redir-host merge installer passed.")
