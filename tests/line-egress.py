"""Local-only tests. Never signal a live system service."""
import importlib.util
import io
import json
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("agent", Path(__file__).resolve().parents[1]/"scripts"/"line-egress.py")
agent = importlib.util.module_from_spec(spec)
spec.loader.exec_module(agent)


class Rules:
    def open(self, req, timeout):
        if req.full_url.endswith("/git/ref/heads/meta"):
            return io.BytesIO(json.dumps({"object": {"sha": "a"*40}}).encode())
        assert "/"+"a"*40+"/geo/geosite/" in req.full_url
        return io.BytesIO(b"+.example.org\n")


snapshot = agent.snapshot(Rules())
assert len(snapshot["sources"]) == 9 and "category-ai-!cn" in snapshot["sources"]

config = {"inbounds": [], "outbounds": [
    {"tag": "isp-out-a", "type": "socks", "tcp_fast_open": True},
    {"tag": "isp-out-b", "type": "socks"}, {"tag": "direct", "type": "direct"}]}
target = dict(ip="1.1.1.1", port=443, username="sample", password="example", protocol="https",
              server_name="test.example.org")
job = dict(line="a", lease=int(time.time()), target=target)
for scheme in ("socks5", "http", "https"):
    cfg, node = agent.patch(config, dict(job, target=dict(target, protocol=scheme)), ["a"])
    assert cfg["outbounds"][1:] == config["outbounds"][1:]
    assert node["type"] == ("socks" if scheme == "socks5" else "http")
    assert node["tcp_fast_open"] and ("tls" in node) == (scheme == "https")
    if "tls" in node:
        assert node["tls"] == {"enabled": True, "server_name": target["server_name"]}
for change in [dict(ip="127.0.0.1"), dict(ip="10.0.0.1"), dict(ip="169.254.169.254"), dict(ip="::1"),
               dict(ip="::ffff:127.0.0.1"), dict(protocol="bad"), dict(port=True), dict(password="")]:
    try:
        agent.outbound("isp-out-a", dict(target, **change))
        raise AssertionError("accepted an invalid proxy")
    except agent.Failure:
        pass
for line in ["tx", "b", "direct", "unknown", "../path"]:
    try:
        agent.patch(config, dict(job, line=line), ["a"])
        raise AssertionError("unexpected line")
    except agent.Failure:
        pass
with tempfile.TemporaryDirectory() as work:
    root = Path(work)
    path = root / "config.json"
    path.write_text(json.dumps(config))
    settings = dict(binary="check", config=str(path), lines=["a"], service="test.service")
    with patch.object(agent, "run", return_value=True), patch.object(agent, "probe") as probe, \
            patch.object(agent, "reload_service", return_value=False) as reload:
        probe.side_effect = agent.Failure("preflight")
        for name in ("preflight", "reload"):
            try:
                agent.apply_job(settings, job, root)
                raise AssertionError("expected error")
            except agent.Failure as error:
                assert str(error) == name
            assert json.loads(path.read_bytes()) == config
            probe.side_effect = None
        reload.return_value = True
        agent.apply_job(settings, job, root)
        agent.apply_job(settings, job, root)
        assert reload.call_count == 2
        assert json.loads((root / "previous.json").read_bytes()) == config
        assert json.loads(path.read_bytes())["outbounds"][0]["server"] == target["ip"]
print("Line selection, upstream validation, rollback, retry and idempotency passed.")
