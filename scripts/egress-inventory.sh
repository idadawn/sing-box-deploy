#!/usr/bin/env bash
set -euo pipefail
exec python3 - "$@" <<'PY'
import argparse
import getpass
import http.cookiejar
import json
import os
from pathlib import Path
import sys
import tempfile
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, HTTPCookieProcessor, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, new_url):
        return None


def from_terminal(prompt):
    with open("/dev/tty", "r+", encoding="utf-8") as terminal:
        print(prompt, end="", file=terminal, flush=True)
        return terminal.readline().strip()


def export_file(path, value):
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=path.parent, prefix=".egress-inventory-", delete=False
    ) as output:
        temporary = Path(output.name)
        try:
            json.dump(value, output, ensure_ascii=False, indent=2)
            output.write("\n")
            output.flush()
            os.fsync(output.fileno())
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(prog="egress-inventory.sh", description="导出、预览或迁移管理员出口 IP 台账")
    parser.add_argument("action", choices=("export", "backup", "preview", "import"))
    parser.add_argument("origin", help="订阅门户 HTTPS 地址")
    parser.add_argument("file", type=Path)
    parser.add_argument("--username", help="门户管理员账号")
    parser.add_argument("--replace", action="store_true", help="用文件替换整份台账，默认合并")
    parser.add_argument("--yes", action="store_true", help="在打印迁移预览后直接保存")
    args = parser.parse_args()
    origin = args.origin.rstrip("/")
    url = urlsplit(origin)
    if url.scheme != "https" or not url.hostname or url.path or url.query or url.fragment or url.username or url.password:
        parser.error("请提供不带路径和凭据的门户 HTTPS 地址")

    source = None
    if args.action in ("preview", "import"):
        with args.file.open("rb") as file:
            raw = file.read(192 * 1024 + 1)
        if len(raw) > 192 * 1024:
            raise ValueError("台账文件超过 192 KiB")
        source = json.loads(raw)
        if not isinstance(source, dict) or source.get("version") not in (1, 2):
            raise ValueError("不支持这个台账文件版本")

    print("门户：" + origin)
    username = args.username or from_terminal("管理员账号：")
    password = getpass.getpass("门户密码：")
    jar = http.cookiejar.CookieJar()
    opener = build_opener(NoRedirect(), HTTPCookieProcessor(jar))

    def request(route, method="GET", payload=None):
        headers = {"Accept": "application/json"}
        body = None
        if payload is not None:
            headers.update({"Origin": origin, "Content-Type": "application/json"})
            body = json.dumps(payload).encode()
        try:
            with opener.open(Request(origin + route, data=body, headers=headers, method=method), timeout=15) as result:
                return json.load(result)
        except HTTPError as exc:
            status = exc.code
            try:
                error = json.loads(exc.read(8192))
                message = error.get("error") if isinstance(error, dict) else None
            except (UnicodeError, ValueError):
                message = None
            raise RuntimeError(message or f"门户返回 HTTP {status}") from None

    request("/api/login", "POST", {"username": username, "password": password})
    del password
    endpoint = "/api/admin/egress-inventory"
    try:
        if args.action == "export":
            data = request(endpoint)
            export_file(args.file, {"version": data["version"], "entries": data["entries"]})
            print(f"已导出 {len(data['entries'])} 个账号到 {args.file}")
            return
        if args.action == "backup":
            passphrase = getpass.getpass("加密备份口令（至少 12 个字符）：")
            if passphrase != getpass.getpass("再次输入备份口令："):
                raise ValueError("两次输入的备份口令不一致")
            data = request(endpoint, "POST", {"operation": "backup", "passphrase": passphrase})
            export_file(args.file, data)
            print(f"已导出含密码的加密备份到 {args.file}")
            return
        mode = "replace" if args.replace else "merge"
        if source.get("format") == "egress-inventory-encrypted":
            payload = {"mode": mode, "archive": source, "passphrase": getpass.getpass("备份口令：")}
        else:
            payload = {"version": source["version"], "entries": source.get("entries"), "mode": mode}
        preview = request(endpoint, "POST", payload)
        labels = {"added": "新增", "updated": "更新", "removed": "移除"}
        for change in preview["changes"]:
            print(f"{labels[change['kind']]} {change['account']}")
        print(f"迁移后 {len(preview['entries'])} 个账号，变更 {len(preview['changes'])} 个账号")
        if args.action == "preview" or not preview["changes"]:
            return
        if not args.yes and from_terminal("应用迁移？输入 yes 确认：").lower() != "yes":
            print("已取消")
            return
        data = request(endpoint, "PUT", {**payload, "revision": preview["revision"]})
        print(f"已保存 {len(data['entries'])} 个账号")
    finally:
        try:
            request("/api/logout", "POST", {})
        except (RuntimeError, OSError, ValueError):
            jar.clear()


try:
    main()
except (OSError, RuntimeError, ValueError) as exc:
    print(str(exc), file=sys.stderr)
    sys.exit(1)
PY
