#!/usr/bin/env bash
# 校验 Claude / Anthropic 全域名是否稳定走同一个美国 ISP 出口。
#
# 用法:
#   scripts/check-claude-exit.sh <期望出口IP> [Clash混合端口]
#
# 期望出口 IP 从出口台账或网关配置的 isp-out-<line> 读取，不要写死在本脚本里。
# 通过本机 Clash 的混合端口发起请求，走的是真实分流路径（进程/域名 → 个人线路 → isp-out）。
set -uo pipefail

EXPECT="${1:-}"
PORT="${2:-7897}"

if [ -z "$EXPECT" ]; then
  cat >&2 <<'USAGE'
用法: scripts/check-claude-exit.sh <期望出口IP> [Clash混合端口]
示例: scripts/check-claude-exit.sh 203.0.113.10 7897
USAGE
  exit 2
fi

PX="http://127.0.0.1:${PORT}"
DOMAINS=(claude.ai api.anthropic.com console.anthropic.com)
fail=0

echo "== 1. 各 Anthropic 域名出口 IP（期望 ${EXPECT}）=="
for h in "${DOMAINS[@]}"; do
  ip=$(curl -s --max-time 20 -x "$PX" "https://$h/cdn-cgi/trace" 2>/dev/null | awk -F= '/^ip=/{print $2}')
  if [ "$ip" = "$EXPECT" ]; then
    printf "  %-22s %s  OK\n" "$h" "$ip"
  else
    printf "  %-22s %s  <-- 不一致或失败\n" "$h" "${ip:-无响应}"
    fail=1
  fi
done

echo "== 2. Cloudflare 视角（claude.ai）=="
curl -s --max-time 20 -x "$PX" https://claude.ai/cdn-cgi/trace 2>/dev/null \
  | grep -E '^(ip|loc|colo|http|tls|warp)=' | sed 's/^/  /'

echo "== 3. 连续 6 次（间隔 1s，模拟正常交互）=="
ok=0; bad=0
for i in $(seq 1 6); do
  c=$(curl -s -o /dev/null --max-time 15 -w '%{http_code}' -x "$PX" https://claude.ai/cdn-cgi/trace)
  [ "$c" = "200" ] && ok=$((ok+1)) || { bad=$((bad+1)); echo "  第 $i 次 -> $c"; }
  sleep 1
done
echo "  成功 $ok / 失败 $bad"
[ "$bad" -gt 0 ] && fail=1

echo "== 4. 6 路并发（模拟页面并行加载）=="
tmp=$(mktemp); pids=()
for i in $(seq 1 6); do
  curl -s -o /dev/null --max-time 20 -w "%{http_code}\n" -x "$PX" https://claude.ai/cdn-cgi/trace >>"$tmp" & pids+=($!)
done
for p in "${pids[@]}"; do wait "$p"; done
okc=$(grep -c '^200$' "$tmp" 2>/dev/null || true)
okc=${okc:-0}
echo "  成功 $okc / 6"
rm -f "$tmp"
[ "$okc" -lt 6 ] && fail=1

echo
if [ "$fail" -eq 0 ]; then
  echo "结果: 全部通过，出口 ${EXPECT} 稳定。"
else
  echo "结果: 存在异常，检查 isp-out-<line> 或改用同一 IP 的其他代理端口后重试。"
fi
exit "$fail"
