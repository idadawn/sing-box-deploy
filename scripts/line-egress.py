#!/usr/bin/env python3
"""Poll one approved line at a time. No inbound management port or shell commands."""
import argparse
import copy
from concurrent.futures import ThreadPoolExecutor
import fcntl
import ipaddress
import json
import os
import re
import socket
import subprocess
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path


class Failure(Exception):
    pass


def outbound(tag, target):
    """Only replace a named ISP outbound. Never accept a config/path from Pages."""
    ip = ipaddress.ip_address(target["ip"])
    if not ip.is_global or ip.is_multicast or getattr(ip, "ipv4_mapped", None) or "%" in str(ip):
        raise Failure("invalid")
    port, protocol = target["port"], target["protocol"]
    if type(port) is not int or not 1 <= port <= 65535 or protocol not in ("http", "https", "socks5"):
        raise Failure("invalid")
    out = dict(tag=tag, type="socks" if protocol == "socks5" else "http", server=str(ip), server_port=port)
    user, password = target.get("username", ""), target.get("password", "")
    if bool(user) != bool(password) or any(not isinstance(v, str) or len(v.encode()) > 255 or
                                          re.search(r"[\x00-\x1f\x7f]", v) for v in (user, password)):
        raise Failure("invalid")
    if user:
        out.update(username=user, password=password)
    if protocol == "socks5":
        out["version"] = "5"
    if protocol == "https":
        name = target.get("server_name") or str(ip)
        out["tls"] = dict(enabled=True, server_name=name)
    return out


def patch(config, job, lines):
    line = job["line"]
    if line not in lines or line == "tx" or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,31}", line):
        raise Failure("invalid")
    tag = "isp-out-" + line
    updated = copy.deepcopy(config)
    matched = [n for n in updated["outbounds"] if n.get("tag") == tag]
    if len(matched) != 1 or matched[0]["type"] not in ("http", "socks"):
        raise Failure("invalid")
    new = outbound(tag, job["target"])
    if 'tcp_fast_open' in matched[0]:
        new['tcp_fast_open'] = matched[0]['tcp_fast_open']
    matched[0].clear()
    matched[0].update(new)
    return updated, new


def run(command, timeout=15):
    return subprocess.run(command, timeout=timeout, stdin=subprocess.DEVNULL,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0


def probe(binary, node):
    """Exercise the actual sing-box transport, proxy login and HTTPS certificate."""
    with tempfile.TemporaryDirectory(prefix="egress-probe-") as root:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        cfg = Path(root) / "probe.json"
        cfg.write_text(json.dumps({
            "log": {"disabled": True},
            "inbounds": [{"type": "http", "listen": "127.0.0.1", "listen_port": port}],
            "outbounds": [node], "route": {"final": node["tag"]},
        }))
        process = subprocess.Popen([binary, "run", "-c", str(cfg)], cwd=root,
                                   stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(35):
                if process.poll() is not None:
                    raise Failure("config")
                try:
                    with socket.create_connection(("127.0.0.1", port), .1):
                        break
                except OSError:
                    time.sleep(.1)
            else:
                raise Failure("preflight")
            if not run(["curl", "-q", "-fsS", "--noproxy", "", "--proxy", "http://127.0.0.1:" + str(port),
                        "--max-time", "10", "https://www.cloudflare.com/cdn-cgi/trace"]):
                raise Failure("preflight")
        finally:
            process.terminate()
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def save(path, data, metadata=None):
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".pending-")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            if metadata:
                os.fchown(fd, metadata.st_uid, metadata.st_gid)
                os.fchmod(fd, metadata.st_mode & 0o777)
            os.fsync(fd)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def reload_service(settings, config):
    unit = settings["service"]
    if not run(["systemctl", "kill", "--kill-whom=main", "--signal=HUP", unit]):
        return False
    time.sleep(2)
    if not run(["systemctl", "is-active", "--quiet", unit]):
        return False
    for inbound in config["inbounds"]:
        if inbound["type"] == "trojan":
            try:
                with socket.create_connection(("127.0.0.1", inbound["listen_port"]), 1):
                    pass
            except OSError:
                return False
    return True


def apply_job(settings, job, root):
    path = Path(settings["config"])
    before = path.read_bytes()
    stat = path.stat()
    if path.is_symlink() or not path.is_file():
        raise Failure("config")
    config = json.loads(before)
    updated, candidate = patch(config, job, settings["lines"])
    after = (json.dumps(updated, ensure_ascii=False, indent=2) + "\n").encode()
    if time.time() - job["lease"] > 90:
        raise Failure("stale")
    with tempfile.TemporaryDirectory(dir=root) as stage:
        check = Path(stage) / "check.json"
        check.write_bytes(after)
        if not run([settings["binary"], "check", "-c", str(check)]):
            raise Failure("config")
    probe(settings["binary"], candidate)
    if updated == config:
        return
    if path.read_bytes() != before or time.time() - job["lease"] > 120:
        raise Failure("stale")
    save(root / "previous.json", before)
    save(path, after, stat)
    try:
        if not reload_service(settings, updated):
            raise Failure("reload")
    except Exception:
        if path.read_bytes() != after:
            raise Failure("rollback")
        save(path, before, stat)
        if not run(["systemctl", "restart", settings["service"]], timeout=35):
            raise Failure("rollback")
        raise Failure("reload")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise Failure("invalid")


AGENT = "sing-box-deploy/1.0 (line-egress)"
CATEGORIES = ("anthropic", "openai", "google-gemini", "cursor", "windsurf", "perplexity", "xai",
              "deepseek", "category-ai-!cn")


def snapshot(opener):
    def download(url):
        req = urllib.request.Request(url, headers={"User-Agent": AGENT})
        with opener.open(req, timeout=15) as response:
            raw = response.read(128001)
        if not raw or len(raw) > 128000:
            raise Failure("stale")
        return raw.decode("utf-8")

    repo = "MetaCubeX/meta-rules-dat"
    ref = json.loads(download("https://api.github.com/repos/" + repo + "/git/ref/heads/meta"))
    commit = ref["object"]["sha"]
    if not re.fullmatch("[0-9a-f]{40}", commit):
        raise Failure("invalid")

    def read(name):
        url = "https://raw.githubusercontent.com/" + repo + "/" + commit + "/geo/geosite/" + name + ".list"
        return name, download(url)

    with ThreadPoolExecutor(max_workers=4) as workers:
        return dict(commit=commit, sources=dict(workers.map(read, CATEGORIES)))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--settings", default="/etc/line-egress/settings.json")
    parser.add_argument("--refresh", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    settings = json.loads(Path(args.settings).read_text())
    root = Path(settings["state"])
    root.mkdir(mode=0o700, exist_ok=True)
    lock = (root / "lock").open("a")
    fcntl.flock(lock, fcntl.LOCK_EX)
    origin = settings["portal"]
    if not re.fullmatch(r"https://[A-Za-z0-9.-]+", origin):
        raise Failure("invalid")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def send(body, path="/api/agent/egress"):
        req = urllib.request.Request(origin + path, json.dumps(body).encode(), {
            "User-Agent": AGENT, "Content-Type": "application/json", "Authorization": "Bearer " + settings["key"]})
        with opener.open(req, timeout=25) as response:
            return json.loads(response.read(16384))

    if args.refresh:
        payload = snapshot(opener)
        result = send(payload, "/api/agent/meta")
        if not result.get("updated") or result.get("commit") != payload["commit"]:
            raise Failure("stale")
        print("MetaCubeX", result["commit"], result["count"])
        return
    pending = root / "ack.json"
    if pending.exists():
        try:
            send(json.loads(pending.read_bytes()))
        except urllib.error.HTTPError as err:
            if err.code != 409:
                raise
        pending.unlink()
    job = send({"action": "claim"})["job"]
    if not job:
        return
    report = {k: job[k] for k in ("line", "revision", "lease")}
    report.update(action="ack", state="failed", reason="config")
    try:
        apply_job(settings, job, root)
        report.update(state="applied", reason="")
    except Failure as err:
        report["reason"] = str(err)
    except Exception:
        pass
    save(pending, json.dumps(report).encode())
    send(report)
    pending.unlink()
    print("Egress update", report["revision"], report["state"], report["reason"])


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("Egress sync failed. Check the portal, settings and service health.")
