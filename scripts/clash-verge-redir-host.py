#!/usr/bin/env python3
"""Apply a redir-host DNS override to every remote Clash Verge subscription on this Mac.

Clash Verge 2.6+ with TUN and fake-IP DNS replaces the system DNS servers with a fixed
placeholder while it is running. Setting dns.enhanced-mode: redir-host in each profile's
local merge keeps TUN and all routing rules, but stops that system DNS takeover.

Profile and merge identifiers are generated locally by Clash Verge, so this script reads
them from profiles.yaml and discovers the target merge files on each machine.
"""

from __future__ import annotations

import argparse
import re
import shutil
import sys
import os
import tempfile
import time
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = ROOT / "config" / "clash-verge-redir-host-merge.yaml"
DEFAULT_DIR = Path.home() / "Library" / "Application Support" / "io.github.clash-verge-rev.clash-verge-rev"


class ConfigError(Exception):
    pass


def scalar(value):
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        return value[1:-1]
    return value


def parse_profiles(text):
    """Read only the fields needed from Clash Verge's profiles.yaml (no PyYAML dependency)."""
    items = []
    current = None
    in_items = in_option = False
    for raw in text.lstrip("\ufeff").splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        indent = len(raw) - len(raw.lstrip(" "))
        if indent == 0:
            if raw.startswith("items:"):
                in_items, current, in_option = True, None, False
                continue
            if in_items and not raw.startswith("- "):
                in_items, current, in_option = False, None, False
                continue
            if in_items and raw.startswith("- "):
                current = {"option": {}}
                items.append(current)
                in_option = False
                rest = raw[2:].strip()
                if rest:
                    key, _, value = rest.partition(":")
                    current[key.strip()] = scalar(value)
                continue
        if not in_items or current is None:
            continue
        if indent == 2 and not raw.startswith("- "):
            in_option = False
            key, sep, value = raw.strip().partition(":")
            if not sep:
                continue
            if key.strip() == "option":
                in_option = True
            else:
                current[key.strip()] = scalar(value)
        elif indent == 4 and in_option:
            key, sep, value = raw.strip().partition(":")
            if sep and not value.strip().startswith("#"):
                current["option"][key.strip()] = scalar(value)
    return items


def has_config(text):
    return any(line.strip() and not line.lstrip().startswith("#") for line in text.splitlines())


def set_redir_host(text):
    """Return text with top-level dns.enhanced-mode set to redir-host, preserving other YAML."""
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    if not has_config(normalized):
        return TEMPLATE.read_text(encoding="utf-8"), "template"
    lines = normalized.splitlines()
    dns = [i for i, line in enumerate(lines) if re.match(r"^dns\s*:", line)]
    if len(dns) > 1:
        raise ConfigError("multiple top-level dns keys")
    if not dns:
        lines.extend(["dns:", "  enhanced-mode: redir-host"])
        return "\n".join(lines) + "\n", "updated"
    start = dns[0]
    tail = lines[start].split(":", 1)[1].strip()
    if tail and not tail.startswith("#"):
        raise ConfigError("flow-style dns mapping is not supported; edit this merge manually")
    end = start + 1
    children = []
    while end < len(lines):
        line = lines[end]
        if line.strip() and not line.lstrip().startswith("#") and not line.startswith((" ", "\t")):
            break
        if line.strip() and not line.lstrip().startswith("#"):
            children.append(end)
        end += 1
    existing = [i for i in children if re.match(r"^\s+enhanced-mode\s*:", lines[i])]
    if len(existing) > 1:
        raise ConfigError("multiple enhanced-mode keys under dns")
    if existing:
        index = existing[0]
        indent = lines[index][: len(lines[index]) - len(lines[index].lstrip(" \t"))]
        lines[index] = indent + "enhanced-mode: redir-host"
    else:
        indent = "  "
        if children:
            first = lines[children[0]]
            indent = first[: len(first) - len(first.lstrip(" \t"))]
        if "\t" in indent:
            raise ConfigError("tab indentation is not valid YAML for this editor")
        position = end
        while position > start + 1 and (not lines[position - 1].strip() or lines[position - 1].startswith("#")):
            position -= 1
        lines.insert(position, indent + "enhanced-mode: redir-host")
    updated = "\n".join(lines).rstrip("\n") + "\n"
    return updated, ("unchanged" if updated == normalized else "updated")


def atomic_write(path, text):
    mode = path.stat().st_mode & 0o777 if path.exists() else 0o600
    fd, temp = tempfile.mkstemp(dir=str(path.parent), prefix=".redir-host-")
    try:
        with open(fd, "w", encoding="utf-8", newline="\n") as stream:
            stream.write(text)
            stream.flush()
        os.chmod(temp, mode)
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def discover(config_dir):
    config_dir = Path(config_dir).expanduser().resolve()
    profiles_file = config_dir / "profiles.yaml"
    if not profiles_file.is_file():
        raise ConfigError("profiles.yaml not found in " + str(config_dir))
    items = parse_profiles(profiles_file.read_text(encoding="utf-8"))
    remotes = [item for item in items if str(item.get("type", "")).strip() == "remote"]
    if not remotes:
        raise ConfigError("no remote subscriptions found in profiles.yaml; import subscriptions first")
    merges = {str(item.get("uid", "")): item for item in items if str(item.get("type", "")).strip() == "merge"}
    profiles_dir = (config_dir / "profiles").resolve()
    plans, errors = {}, []
    for profile in remotes:
        name = profile.get("name") or profile.get("uid") or "(unnamed)"
        uid = profile.get("option", {}).get("merge")
        if not uid:
            errors.append(name + ": no local merge template is assigned; open the subscription in Clash Verge once, then retry")
            continue
        merge = merges.get(uid)
        filename = str(merge.get("file", "")) if merge else ""
        if not filename or Path(filename).name != filename or "\\" in filename:
            errors.append(name + ": merge template " + uid + " has no valid file in profiles.yaml")
            continue
        path = (profiles_dir / filename).resolve()
        if path.parent != profiles_dir or not path.is_file() or path.is_symlink():
            errors.append(name + ": merge file is missing or outside the profiles directory: " + filename)
            continue
        plan = plans.get(path)
        if plan is None:
            original = path.read_text(encoding="utf-8")
            try:
                updated, action = set_redir_host(original)
            except ConfigError as error:
                errors.append(name + " (" + filename + "): " + str(error))
                continue
            plan = {"path": path, "filename": filename, "original": original, "updated": updated,
                    "action": action, "profiles": []}
            plans[path] = plan
        plan["profiles"].append(str(name))
    if errors:
        raise ConfigError("\n".join(errors))
    return config_dir, list(plans.values())


def apply(config_dir, check=False):
    config_dir, plans = discover(config_dir)
    changed = [plan for plan in plans if plan["action"] != "unchanged"]
    if check:
        for plan in plans:
            print(("ok" if plan["action"] == "unchanged" else "needs-update") + "  " + ", ".join(plan["profiles"]) + " -> " + plan["filename"])
        return 0 if not changed else 1
    backups = None
    stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
    for plan in changed:
        existed = has_config(plan["original"])
        if existed:
            if backups is None:
                backups = config_dir / ".redir-host-backups" / stamp
                backups.mkdir(parents=True, exist_ok=True, mode=0o700)
            backup = backups / plan["filename"]
            shutil.copyfile(plan["path"], backup)
            os.chmod(backup, 0o600)
        atomic_write(plan["path"], plan["updated"])
        plan["backed_up"] = existed
    for plan in plans:
        print(("unchanged" if plan["action"] == "unchanged" else plan["action"]) + "  " + ", ".join(plan["profiles"]) + " -> " + plan["filename"])
    print("Subscriptions: %d; merge files changed: %d" % (sum(len(plan["profiles"]) for plan in plans), len(changed)))
    if changed:
        if backups is not None:
            print("Original custom merge files backed up in " + str(backups))
        print("Restart Clash Verge normally to apply the generated configuration.")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description="Set dns.enhanced-mode: redir-host in every remote Clash Verge subscription's local merge file.")
    parser.add_argument("--dir", default=str(DEFAULT_DIR), help="Clash Verge configuration directory (default: macOS Clash Verge Rev path)")
    parser.add_argument("--check", action="store_true", help="report whether all remote subscriptions already have the override; change nothing")
    args = parser.parse_args(argv)
    try:
        return apply(args.dir, check=args.check)
    except (ConfigError, OSError) as error:
        print("error: " + str(error), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
