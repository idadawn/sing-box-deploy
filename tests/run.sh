#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

file_mode() {
  local path="$1"
  if stat -c '%a' "${path}" >/dev/null 2>&1; then
    stat -c '%a' "${path}"
  else
    stat -f '%Lp' "${path}"
  fi
}

for script in install.sh manage.sh migrate.sh setup-ssh.sh sync-clash-rules.sh tx-direct.sh; do
  bash -n "${ROOT_DIR}/${script}"
done

python3 "${ROOT_DIR}/tests/deploy-skill.py"

(
  source "${ROOT_DIR}/sync-clash-rules.sh"
  ENV_FILE="${TMP_DIR}/retired.env"
  printf '%s\n' 'SUB_LEGACY_RETIRED=true' 'SUB_PORTAL_REDIRECT_URL=https://new.example' 'SUB_DOMAIN=old.example' 'SUB_AUTH_ENABLED=false' > "${ENV_FILE}"
  unset SUB_LEGACY_RETIRED SUB_PORTAL_REDIRECT_URL SUB_DOMAIN SUB_AUTH_ENABLED
  load_env_file
  [[ "${SUB_LEGACY_RETIRED}" == true && "${SUB_PORTAL_REDIRECT_URL}" == https://new.example && "${SUB_DOMAIN}" == old.example && "${SUB_AUTH_ENABLED}" == false ]]
)
(
  source "${ROOT_DIR}/install.sh"
  SUB_LEGACY_RETIRED=true
  if update_cloudflare_pages >/dev/null 2>&1; then
    echo 'Retired site must not enter the ordinary public publisher' >&2
    exit 1
  fi
)

INSTALL_HELP="$("${ROOT_DIR}/install.sh" --help)"
grep -Fq -- '--skip-egress-preflight' <<< "${INSTALL_HELP}"
grep -Fq -- '--skip-pages' <<< "${INSTALL_HELP}"
grep -Fq -- '--pages-only' <<< "${INSTALL_HELP}"
grep -Fq 'preflight_isp_egress' "${ROOT_DIR}/install.sh"
grep -Fq 'LimitNOFILE=1048576' "${ROOT_DIR}/install.sh"

(
  source "${ROOT_DIR}/install.sh"
  call_trace=""
  require_supported_os() { :; }
  load_env() {
    CF_API_TOKEN="test-token"
    CF_ACCOUNT_ID="test-account"
    SUB_DOMAIN="sub.example.com"
  }
  validate_config() { :; }
  require_root() { :; }
  curl() { :; }
  flock() { :; }
  git() { :; }
  jq() { :; }
  wrangler() { :; }
  build_isp_json() { call_trace="${call_trace}build,"; }
  update_cloudflare_pages() { call_trace="${call_trace}pages,"; }
  install_dependencies() {
    echo "pages-only unexpectedly entered the data-plane install path" >&2
    return 99
  }
  setup_clash_rules_sync_timer() {
    echo "pages-only unexpectedly modified the systemd timer" >&2
    return 99
  }

  main --pages-only
  [[ "${call_trace}" == "build,pages," ]]

  PAGES_STAGE_ROOT="${TMP_DIR}/pages-activation"
  mkdir -p "${PAGES_STAGE_ROOT}/staged" "${PAGES_STAGE_ROOT}/live"
  printf '%s\n' staged > "${PAGES_STAGE_ROOT}/staged/version"
  printf '%s\n' live > "${PAGES_STAGE_ROOT}/live/version"
  activate_staged_pages "${PAGES_STAGE_ROOT}/staged" "${PAGES_STAGE_ROOT}/live"
  grep -Fxq staged "${PAGES_STAGE_ROOT}/live/version"
  grep -Fxq live "${PAGES_STAGE_ROOT}/previous-pages/version"
  discard_pages_stage
  [[ ! -e "${TMP_DIR}/pages-activation" ]]
)

if (
  source "${ROOT_DIR}/install.sh"
  parse_args --pages-only --validate-only
) >/dev/null 2>&1; then
  echo "Expected --pages-only and --validate-only to be mutually exclusive" >&2
  exit 1
fi

(
  source "${ROOT_DIR}/install.sh"
  ISP_PUBLIC_LIST_JSON='[{"id":"pilot","trojan_port":64689,"hysteria_port":64690},{"id":"untouched","trojan_port":443,"hysteria_port":8443}]'
  ISP_INGRESS_OVERRIDES='{"pilot":{"server":"new.example.com","sni":"cert.example.com"}}'
  apply_isp_ingress_overrides
  jq -e '.[0].ingress.server == "new.example.com" and .[0].trojan_port == 64689 and (.[1] | has("ingress") | not)' <<< "${ISP_PUBLIC_LIST_JSON}" >/dev/null
  for invalid in \
    '{"unknown":{"server":"new.example.com","sni":"cert.example.com"}}' \
    '{"pilot":{"server":"new.example.com","sni":"cert.example.com","trojan_port":22}}' \
    '{"pilot":{"server":"bad host","sni":"cert.example.com"}}'; do
    if (ISP_INGRESS_OVERRIDES="${invalid}"; apply_isp_ingress_overrides) >/dev/null 2>&1; then
      echo "Expected invalid ingress override to be rejected" >&2
      exit 1
    fi
  done
)

if stat -c '%a' "${ROOT_DIR}/install.sh" >/dev/null 2>&1; then
(
  source "${ROOT_DIR}/install.sh"
  ISP_LIST_FILE="${TMP_DIR}/case-collision.tsv"
  printf 'dawn\t203.0.113.1\t3128\t1080\tuser\tpass\tnever\nDAWN\t203.0.113.2\t3128\t1080\tuser\tpass\tnever\n' > "${ISP_LIST_FILE}"
  TROJAN_PORT=443
  HYSTERIA_PORT=8443
  ISP_PORT_STEP=1000
  ISP_PORT_OVERRIDES='{}'
  if (load_isp_list) >"${TMP_DIR}/case-collision.log" 2>&1; then
    echo 'Expected uppercase display-name collision to be rejected' >&2
    exit 1
  fi
  grep -Fq 'Duplicate uppercase client ID: DAWN' "${TMP_DIR}/case-collision.log"
)
fi

extract_heredoc() {
  local start="$1"
  local end="$2"
  local destination="$3"
  awk -v start="${start}" -v end="${end}" '
    $0 == start { copying = 1; next }
    $0 == end { copying = 0; exit }
    copying { print }
  ' "${ROOT_DIR}/install.sh" > "${destination}"
}

render_js_template() {
  local source="$1"
  local destination="$2"
  sed \
    -e 's|ISP_PUBLIC_LIST_BASE64_PLACEHOLDER|W3siaWQiOiJkZW1vIiwiZXhwaXJlcyI6IjIwOTktMTItMzEiLCJ0cm9qYW5fcG9ydCI6NDQzLCJoeXN0ZXJpYV9wb3J0Ijo4NDQzfSx7ImlkIjoiYmFja3VwIiwiZXhwaXJlcyI6IjIwOTktMTItMzEiLCJ0cm9qYW5fcG9ydCI6MTQ0MywiaHlzdGVyaWFfcG9ydCI6OTQ0M31d|g' \
    -e 's/AI_ISP_DOMAINS_BASE64_PLACEHOLDER/YWkuZXhhbXBsZQ==/g' \
    -e 's/DIRECT_BULK_DOMAINS_BASE64_PLACEHOLDER/YnVsay5leGFtcGxl/g' \
    -e 's/CLIENT_DIRECT_IP_CIDRS_BASE64_PLACEHOLDER/MjAzLjAuMTEzLjQyLzMy/g' \
    -e 's|AI_ISP_DOMAINS_JSON_PLACEHOLDER|["ai.example"]|g' \
    -e 's|PAYPAL_ISP_DOMAINS_JSON_PLACEHOLDER|["paypal.com","paypalobjects.com","paypal.me","paypal.cn","paypal.com.cn"]|g' \
    -e 's|DIRECT_BULK_DOMAINS_JSON_PLACEHOLDER|["bulk.example"]|g' \
    -e 's/DIRECT_BULK_APPS_JSON_PLACEHOLDER/[]/g' \
    -e 's|CLIENT_DIRECT_IP_CIDRS_JSON_PLACEHOLDER|["203.0.113.42/32"]|g' \
    -e 's|CLASH_FORCE_TCP_DOMAINS_BASE64_PLACEHOLDER|Z2l0aHViLmNvbSxnb29nbGUuY29tLHguY29t|g' \
    -e 's|CLASH_FORCE_TCP_DOMAINS_JSON_PLACEHOLDER|["github.com","google.com","x.com"]|g' \
    -e 's/CLASH_FORCE_TCP_ENABLED_PLACEHOLDER/true/g' \
    -e 's/DIRECT_BULK_ENABLED_PLACEHOLDER/true/g' \
    -e 's/HYSTERIA_USE_BBR_PLACEHOLDER/true/g' \
    -e 's/HYSTERIA_UP_PLACEHOLDER/100/g' \
    -e 's/HYSTERIA_DOWN_PLACEHOLDER/100/g' \
    -e 's|CLASH_RULESET_BASE_URL_PLACEHOLDER|https://rules.example.test|g' \
    -e 's/[A-Z][A-Z0-9_]*_PLACEHOLDER/test/g' \
    "${source}" > "${destination}"
}

if command -v node >/dev/null 2>&1; then
  node "${ROOT_DIR}/tests/tx-direct.mjs"
  extract_heredoc "  cat > \"\${functions_dir}/v2.js\" <<'V2JS'" "V2JS" "${TMP_DIR}/v2.template"
  extract_heredoc "  cat > \"\${functions_dir}/sr.js\" <<'SRJS'" "SRJS" "${TMP_DIR}/sr.template"
  extract_heredoc "  cat > \"\${functions_dir}/c.js\" <<'CJS'" "CJS" "${TMP_DIR}/c.template"
  extract_heredoc "  cat > \"\${pages_dir}/global-extension.js\" <<'GLOBALJS'" "GLOBALJS" "${TMP_DIR}/global.template"
  render_js_template "${TMP_DIR}/v2.template" "${TMP_DIR}/v2.mjs"
  render_js_template "${TMP_DIR}/sr.template" "${TMP_DIR}/sr.mjs"
  render_js_template "${TMP_DIR}/c.template" "${TMP_DIR}/c.mjs"
  render_js_template "${TMP_DIR}/global.template" "${TMP_DIR}/global.mjs"
  sed 's/const forceTcpEnabled = true;/const forceTcpEnabled = false;/' \
    "${TMP_DIR}/c.mjs" > "${TMP_DIR}/c-disabled.mjs"
  sed 's/const FORCE_TCP_ENABLED = true;/const FORCE_TCP_ENABLED = false;/' \
    "${TMP_DIR}/global.mjs" > "${TMP_DIR}/global-disabled.mjs"
  node --check "${TMP_DIR}/v2.mjs"
  node --check "${TMP_DIR}/sr.mjs"
  node --check "${TMP_DIR}/c.mjs"
  node --check "${TMP_DIR}/global.mjs"
  node --check "${TMP_DIR}/c-disabled.mjs"
  node --check "${TMP_DIR}/global-disabled.mjs"
  node "${ROOT_DIR}/tests/non-expiring.mjs" "${TMP_DIR}/v2.mjs" "${TMP_DIR}/c.mjs" "${TMP_DIR}/global.mjs"
  node "${ROOT_DIR}/tests/ingress-overrides.mjs" "${TMP_DIR}/v2.mjs" "${TMP_DIR}/c.mjs" "${TMP_DIR}/global.mjs"
  node "${ROOT_DIR}/tests/auth.mjs" "${TMP_DIR}/v2.mjs" "${TMP_DIR}/c.mjs" "${TMP_DIR}/global.mjs"
  node "${ROOT_DIR}/tests/captive-portal.mjs" "${TMP_DIR}/c.mjs" "${TMP_DIR}/global.mjs"
  node "${ROOT_DIR}/tests/usage.mjs"
  node "${ROOT_DIR}/tests/retired.mjs"
  node "${ROOT_DIR}/tests/isp-credentials.mjs"
  python3 "${ROOT_DIR}/tests/metering.py"
  python3 "${ROOT_DIR}/tests/migration.py"
  python3 "${ROOT_DIR}/tests/sync-acl4ssr.py"
  python3 "${ROOT_DIR}/tests/clash-verge-redir-host.py"
  node --input-type=module - "${TMP_DIR}/v2.mjs" "${TMP_DIR}/c.mjs" "${TMP_DIR}/sr.mjs" "${TMP_DIR}/global.mjs" "${TMP_DIR}/c-disabled.mjs" "${TMP_DIR}/global-disabled.mjs" <<'NODE'
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { pathToFileURL } from "node:url";

const v2Module = await import(pathToFileURL(process.argv[2]));
const clashModule = await import(pathToFileURL(process.argv[3]));
const shadowrocketModule = await import(pathToFileURL(process.argv[4]));
const clashDisabledModule = await import(pathToFileURL(process.argv[6]));

const v2Response = await v2Module.onRequest({
  request: new Request("https://sub.example/v2?isp=demo&raw=1"),
});
const v2Body = await v2Response.text();
assert.equal(v2Response.status, 200);
assert.equal(v2Response.headers.get("profile-title"), "DEMO");
assert.equal(v2Response.headers.get("profile-update-interval"), "24");
assert.match(v2Response.headers.get("content-disposition"), /filename=DEMO/);
assert.match(v2Response.headers.get("content-disposition"), /filename\*=UTF-8''DEMO/);
assert.match(v2Body, /#DEMO-TJ/);
assert.match(v2Body, /#DEMO-HY2/);

const clashResponse = await clashModule.onRequest({
  request: new Request("https://sub.example/c?isp=demo"),
});
const clashBody = await clashResponse.text();
assert.equal(clashResponse.status, 200);
assert.equal(clashResponse.headers.get("profile-title"), "DEMO");
assert.equal(clashResponse.headers.get("profile-update-interval"), "24");
assert.match(clashBody, /name: "DEMO-TJ"/);
assert.match(clashBody, /name: "DEMO-HY2"/);
assert.match(clashBody, /name: "📦 大流量直出"\n    type: fallback/);
assert.match(clashBody, /name: "♻️ 自动选择"\n    type: fallback/);
assert.match(clashBody, /name: "🛡️ ISP 出口自动"\n    type: fallback/);
assert.match(clashBody, /name: "🤖 AI 自动"\n    type: fallback/);
assert.match(
  clashBody,
  /name: "🚀 节点选择"\n    type: select\n    proxies:\n      - "🛡️ 自动容灾"\n      - "♻️ 自动选择"/,
);
assert.match(clashBody, /respect-rules: true/);
assert.match(clashBody, /https:\/\/1\.1\.1\.1\/dns-query#🛡️ 自动容灾/);
// Domains outside the domestic/private allowlist must never be sent to a
// direct resolver, even if a proxied fallback would eventually win the race.
const dnsBlock = clashBody.split("\ndns:\n")[1].split("\nrule-providers:")[0];
const defaultResolvers = dnsBlock.split("\n  nameserver:\n")[1].split("\n  nameserver-policy:")[0];
assert.match(defaultResolvers, /https:\/\/1\.1\.1\.1\/dns-query#🛡️ 自动容灾/);
assert.match(defaultResolvers, /https:\/\/8\.8\.8\.8\/dns-query#🛡️ 自动容灾/);
assert.doesNotMatch(defaultResolvers, /doh\.pub|alidns|DIRECT/);
assert.match(dnsBlock, /"geosite:cn,private":\n      - "https:\/\/doh\.pub\/dns-query#DIRECT"\n      - "https:\/\/dns\.alidns\.com\/dns-query#DIRECT"/);
assert.match(dnsBlock, /\n  fallback: \[\]/);
assert.doesNotMatch(dnsBlock, /fallback-filter:|geosite:gfw/);
const paypalDomains = ['paypal.com', 'paypalobjects.com', 'paypal.me', 'paypal.cn', 'paypal.com.cn'];
for (const domain of paypalDomains) {
  const rule = `- 'DOMAIN-SUFFIX,${domain},🛡️ ISP 出口自动'`;
  assert.ok(clashBody.includes(rule));
  assert.ok(clashBody.indexOf(rule) < clashBody.indexOf("DOMAIN-SUFFIX,bulk.example,📦 大流量直出"));
  assert.ok(clashBody.indexOf(rule) < clashBody.indexOf('RULE-SET,loyalsoldier-applications,DIRECT'));
  assert.ok(dnsBlock.includes(`"+.${domain}":\n      - "https://1.1.1.1/dns-query#🛡️ ISP 出口自动"`));
}
assert.match(clashBody, /tun:\n  mtu: 1400/);
assert.doesNotMatch(clashBody, /type: url-test/);
assert.doesNotMatch(clashBody, /tls:\/\/1\.1\.1\.1|tls:\/\/8\.8\.4\.4/);
assert.doesNotMatch(clashBody, /\n    up: "100 Mbps"/);
assert.doesNotMatch(clashBody, /\n    down: "100 Mbps"/);
const clientDirectRule = "IP-CIDR,203.0.113.42/32,DIRECT,no-resolve";
const clashClientDirectRuleIndex = clashBody.indexOf(`- '${clientDirectRule}'`);
assert.ok(clashClientDirectRuleIndex >= 0);
assert.ok(clashClientDirectRuleIndex < clashBody.indexOf("- 'RULE-SET,loyalsoldier-applications,DIRECT'"));
assert.ok(clashClientDirectRuleIndex < clashBody.indexOf("- 'MATCH,🐟 漏网之鱼'"));
const clashForceTcpRule = "AND,((NETWORK,UDP),(DST-PORT,443),(DOMAIN-SUFFIX,github.com)),REJECT";
const clashForceTcpRuleIndex = clashBody.indexOf(`- '${clashForceTcpRule}'`);
assert.ok(clashForceTcpRuleIndex > clashClientDirectRuleIndex);
assert.ok(clashForceTcpRuleIndex < clashBody.indexOf("- 'RULE-SET,loyalsoldier-applications,DIRECT'"));
assert.ok(clashForceTcpRuleIndex < clashBody.indexOf("DOMAIN-SUFFIX,ai.example,🤖 AI 服务"));
assert.ok(clashForceTcpRuleIndex < clashBody.indexOf("DOMAIN-SUFFIX,bulk.example,📦 大流量直出"));

const allClashResponse = await clashModule.onRequest({
  request: new Request("https://sub.example/c"),
});
const allClashBody = await allClashResponse.text();
const expectedInteractiveNodes = ["DEMO-HY2", "DEMO-TJ", "BACKUP-HY2", "BACKUP-TJ"];
const expectedBulkNodes = ["DEMO-TJ", "DEMO-HY2", "BACKUP-TJ", "BACKUP-HY2"];
function groupBlock(body, name) {
  const start = body.indexOf(`  - name: "${name}"`);
  assert.ok(start >= 0, `missing group ${name}`);
  const next = body.indexOf("\n\n  - name:", start + 1);
  return body.slice(start, next >= 0 ? next : body.length);
}
for (const name of ["🛡️ 自动容灾", "♻️ 自动选择", "🛡️ ISP 出口自动", "🤖 AI 自动"]) {
  const block = groupBlock(allClashBody, name);
  assert.match(block, /type: fallback/);
  assert.doesNotMatch(block, /tolerance:/);
  let previous = -1;
  for (const node of expectedInteractiveNodes) {
    const current = block.indexOf(`- "${node}"`);
    assert.ok(current > previous, `${name} proxy order for ${node}`);
    previous = current;
  }
}
const bulkBlock = groupBlock(allClashBody, "📦 大流量直出");
assert.match(bulkBlock, /type: fallback/);
assert.doesNotMatch(bulkBlock, /tolerance:/);
let previousBulkNode = -1;
for (const node of expectedBulkNodes) {
  const current = bulkBlock.indexOf(`- "${node}"`);
  assert.ok(current > previousBulkNode, `📦 大流量直出 proxy order for ${node}`);
  previousBulkNode = current;
}
const appleBlock = groupBlock(allClashBody, "🍎 苹果服务");
const appleDirectIndex = appleBlock.indexOf("- DIRECT");
const appleProxyIndex = appleBlock.indexOf('- "🚀 节点选择"');
assert.ok(appleDirectIndex >= 0);
assert.ok(appleProxyIndex > appleDirectIndex);
for (const domain of ["github.com", "google.com", "x.com"]) {
  assert.ok(
    allClashBody.includes(
      `AND,((NETWORK,UDP),(DST-PORT,443),(DOMAIN-SUFFIX,${domain})),REJECT`,
    ),
    `missing force-TCP rule for ${domain}`,
  );
}
const disabledClashResponse = await clashDisabledModule.onRequest({
  request: new Request("https://sub.example/c"),
});
assert.doesNotMatch(await disabledClashResponse.text(), /AND,\(\(NETWORK,UDP\),\(DST-PORT,443\),\(DOMAIN-SUFFIX,/);

const globalScript = await readFile(process.argv[5], "utf8");
const globalMain = vm.runInNewContext(`${globalScript}\nmain`, { atob });
const globalConfig = globalMain({
  proxies: [],
  "proxy-groups": [],
  "proxy-providers": {},
  "rule-providers": {},
  dns: {
    enable: true,
    nameserver: ["https://resolver.example/dns-query"],
    "nameserver-policy": {"custom.example": "192.0.2.53", "+.paypal.cn": "192.0.2.53"},
  },
  tun: {enable: true, stack: "system", mtu: 1500},
  rules: ["DOMAIN-SUFFIX,paypal.com,DIRECT", "DOMAIN-SUFFIX,airport.example,DIRECT", "MATCH,DIRECT"],
});
const plain = (value) => JSON.parse(JSON.stringify(value));
const globalClientDirectRuleIndex = globalConfig.rules.indexOf(clientDirectRule);
assert.ok(globalClientDirectRuleIndex >= 0);
assert.ok(globalClientDirectRuleIndex < globalConfig.rules.indexOf("DOMAIN-SUFFIX,airport.example,DIRECT"));
assert.ok(globalClientDirectRuleIndex < globalConfig.rules.indexOf("RULE-SET,loyalsoldier-lancidr,DIRECT,no-resolve"));
assert.ok(globalClientDirectRuleIndex < globalConfig.rules.indexOf("MATCH,🛡️ ISP 最终出口"));
assert.equal(globalConfig["proxy-groups"][0].type, "fallback");
assert.equal(globalConfig["proxy-groups"][1].type, "fallback");
assert.deepEqual(plain(globalConfig["proxy-groups"][0].proxies), expectedBulkNodes);
assert.deepEqual(plain(globalConfig["proxy-groups"][1].proxies), expectedBulkNodes);
assert.equal(globalConfig.dns.enable, true);
assert.deepEqual(plain(globalConfig.dns.nameserver), ["https://resolver.example/dns-query"]);
assert.equal(globalConfig.dns["respect-rules"], true);
assert.equal(globalConfig.dns["nameserver-policy"]["custom.example"], "192.0.2.53");
for (const domain of paypalDomains) {
  const rule = `DOMAIN-SUFFIX,${domain},🛡️ ISP 最终出口`;
  assert.ok(globalConfig.rules.includes(rule));
  assert.ok(globalConfig.rules.indexOf(rule) < globalConfig.rules.indexOf('RULE-SET,loyalsoldier-applications,DIRECT'));
  assert.ok(globalConfig.rules.indexOf(rule) < globalConfig.rules.indexOf('DOMAIN-SUFFIX,paypal.com,DIRECT'));
  assert.deepEqual(plain(globalConfig.dns['nameserver-policy'][`+.${domain}`]), [
    'https://1.1.1.1/dns-query#🛡️ ISP 最终出口', 'https://8.8.8.8/dns-query#🛡️ ISP 最终出口',
  ]);
}
assert.deepEqual(plain(globalConfig.dns["nameserver-policy"]["geosite:gfw"]), [
  "https://1.1.1.1/dns-query#🛡️ ISP 最终出口",
  "https://8.8.8.8/dns-query#🛡️ ISP 最终出口",
]);
assert.deepEqual(plain(globalConfig.dns["proxy-server-nameserver"]), [
  "https://doh.pub/dns-query",
  "https://dns.alidns.com/dns-query",
]);
assert.deepEqual(plain(globalConfig.dns.fallback), [
  "https://1.1.1.1/dns-query#🛡️ ISP 最终出口",
  "https://8.8.8.8/dns-query#🛡️ ISP 最终出口",
]);
assert.equal(globalConfig.tun.enable, true);
assert.equal(globalConfig.tun.stack, "system");
assert.equal(globalConfig.tun.mtu, 1400);
const globalForceTcpRuleIndex = globalConfig.rules.indexOf(clashForceTcpRule);
assert.ok(globalForceTcpRuleIndex > globalClientDirectRuleIndex);
assert.ok(globalForceTcpRuleIndex < globalConfig.rules.indexOf("RULE-SET,loyalsoldier-applications,DIRECT"));
assert.ok(globalForceTcpRuleIndex < globalConfig.rules.indexOf("DOMAIN-SUFFIX,ai.example,🛡️ ISP 最终出口"));
assert.ok(globalForceTcpRuleIndex < globalConfig.rules.indexOf("DOMAIN-SUFFIX,bulk.example,📦 大流量直出"));

const preservedDnsConfig = globalMain({
  proxies: [],
  "proxy-groups": [],
  dns: {"proxy-server-nameserver": ["https://resolver.example/bootstrap"]},
  rules: [],
});
assert.deepEqual(plain(preservedDnsConfig.dns["proxy-server-nameserver"]), [
  "https://resolver.example/bootstrap",
]);

// Reapplying either legacy display label preserves bulk destinations and avoids
// treating an old direct-egress group as an airport transit source.
for (const legacyName of ['📦 TX 大流量', '📦 LA 大流量']) {
  const legacyOverlay = JSON.parse(JSON.stringify(globalConfig).replaceAll('📦 大流量直出', legacyName));
  legacyOverlay.rules.unshift(`IP-CIDR,198.51.100.0/24,${legacyName},no-resolve`);
  const renamedOverlay = globalMain(legacyOverlay);
  assert.equal(renamedOverlay["proxy-groups"].filter(g => g.name === '📦 大流量直出').length, 1);
  assert.equal(renamedOverlay["proxy-groups"].some(g => g.name === legacyName), false);
  assert.ok(renamedOverlay.rules.includes('IP-CIDR,198.51.100.0/24,📦 大流量直出,no-resolve'));
  assert.equal(renamedOverlay.rules.some(r => r.includes(legacyName)), false);
  assert.deepEqual(plain(renamedOverlay.proxies), plain(globalConfig.proxies));
  assert.deepEqual(plain(renamedOverlay["proxy-groups"].find(g => g.name === '📦 大流量直出').proxies), expectedBulkNodes);
}

const globalDisabledScript = await readFile(process.argv[7], "utf8");
const globalDisabledMain = vm.runInNewContext(`${globalDisabledScript}\nmain`, { atob });
const disabledGlobalConfig = globalDisabledMain({
  proxies: [],
  "proxy-groups": [],
  rules: [],
});
assert.equal(
  disabledGlobalConfig.rules.some((rule) => rule.startsWith("AND,((NETWORK,UDP),(DST-PORT,443),(DOMAIN-SUFFIX,")),
  false,
);

const shadowrocketResponse = await shadowrocketModule.onRequest({
  request: new Request("https://sub.example/sr"),
});
const shadowrocketBody = await shadowrocketResponse.text();
assert.equal(shadowrocketResponse.status, 200);
assert.equal(shadowrocketResponse.headers.get("profile-title"), "Shadowrocket-Telegram");
assert.match(shadowrocketResponse.headers.get("content-disposition"), /shadowrocket-telegram\.module/);
assert.match(shadowrocketBody, /^#!name=Telegram via PROXY/m);
assert.match(shadowrocketBody, /^\[Rule\]$/m);
assert.match(shadowrocketBody, /^IP-CIDR,91\.108\.0\.0\/16,PROXY,no-resolve$/m);
assert.match(
  shadowrocketBody,
  /^RULE-SET,https:\/\/sub\.example\/rules\/shadowrocket-telegram\.list,PROXY$/m,
);
assert.doesNotMatch(shadowrocketBody, /^(DOMAIN|DOMAIN-SUFFIX|IP-CIDR).*,DIRECT$/m);
NODE
fi

# The production TSV loader requires Bash 4+ and GNU date/stat (Linux CI).
if (( BASH_VERSINFO[0] >= 4 )) && date -u -d '2099-01-01' +%F >/dev/null 2>&1; then
  (
    source "${ROOT_DIR}/install.sh"
    ISP_LIST_FILE="${TMP_DIR}/expiry.tsv"
    TROJAN_PORT=443
    HYSTERIA_PORT=8443
    ISP_PORT_STEP=1000
    printf 'expired\t203.0.113.1\t3128\t1080\tuser\tpass\t2000-01-01\npermanent\t203.0.113.2\t3128\t1080\tuser\tpass\tnever\ndated\t203.0.113.3\t3128\t1080\tuser\tpass\t2099-12-31\n' > "${ISP_LIST_FILE}"
    chmod 600 "${ISP_LIST_FILE}"
    load_isp_list
    [[ "${ISP_IDS[*]}" == "permanent dated" ]]
    [[ "${ISP_TROJAN_PORTS[*]}" == "1443 2443" ]]
    [[ "${ISP_EXPIRES[*]}" == "never 2099-12-31" ]]
    for invalid_expiry in forever 2026-99-99; do
      printf 'invalid\t203.0.113.1\t3128\t1080\tuser\tpass\t%s\n' "${invalid_expiry}" > "${ISP_LIST_FILE}"
      if (load_isp_list) >/dev/null 2>&1; then
        echo "Expected invalid expiry to be rejected: ${invalid_expiry}" >&2
        exit 1
      fi
    done

    # A sixth historical slot exceeds the UDP port range. Explicit ports must
    # fix that slot without renumbering earlier active or expired entries.
    TROJAN_PORT=14687
    HYSTERIA_PORT=19623
    ISP_PORT_STEP=10000
    : > "${ISP_LIST_FILE}"
    for id in retired-a retired-b retired-c dawn zw new-isp; do
      expiry=never
      [[ "${id}" != retired-* ]] || expiry=2000-01-01
      printf '%s\t203.0.113.1\t3128\t1080\tuser\tpass\t%s\n' "${id}" "${expiry}" >> "${ISP_LIST_FILE}"
    done
    ISP_PORT_OVERRIDES='{}'
    if (load_isp_list) >/dev/null 2>&1; then
      echo 'Expected sequential port overflow to be rejected' >&2
      exit 1
    fi
    ISP_PORT_OVERRIDES='{"new-isp":{"trojan":64687,"hysteria":64688}}'
    load_isp_list
    [[ "${ISP_IDS[*]}" == 'dawn zw new-isp' ]]
    [[ "${ISP_TROJAN_PORTS[*]}" == '44687 54687 64687' ]]
    [[ "${ISP_HYSTERIA_PORTS[*]}" == '49623 59623 64688' ]]
    build_isp_json
    jq -e 'map(select(.id == "new-isp"))[0] | .trojan_port == 64687 and .hysteria_port == 64688' <<< "${ISP_PUBLIC_LIST_JSON}" >/dev/null
    for invalid_overrides in \
      'not-json' \
      '[]' \
      '{"new-isp":{"trojan":64687}}' \
      '{"new-isp":{"trojan":"64687","hysteria":64688}}' \
      '{"new-isp":{"trojan":0,"hysteria":64688}}' \
      '{"new-isp":{"trojan":65536,"hysteria":64688}}' \
      '{"new-isp":{"trojan":64687.5,"hysteria":64688}}' \
      '{"new-isp":{"trojan":64687,"hysteria":64687}}' \
      '{"new-isp":{"trojan":44687,"hysteria":64688}}' \
      '{"new-isp":{"trojan":64687,"hysteria":64688},"unknown":{"trojan":62000,"hysteria":62001}}'; do
      ISP_PORT_OVERRIDES="${invalid_overrides}"
      if (load_isp_list) >/dev/null 2>&1; then
        echo 'Expected invalid/colliding port override to be rejected' >&2
        exit 1
      fi
    done
    ISP_PORT_OVERRIDES='{"new-isp":{"trojan":64687,"hysteria":64688}}'
    load_isp_list
    LOG_LEVEL=error
    TROJAN_DOMAIN=tj.example.com
    HYSTERIA_DOMAIN=hy.example.com
    ACME_EMAIL=test@example.com
    CF_DNS_EDIT_TOKEN=test-token
    TROJAN_PASSWORD=test-trojan
    HYSTERIA_PASSWORD=test-hysteria
    HYSTERIA_OBFS_PASSWORD=test-obfs
    AI_ISP_DOMAINS=ai.example
    DIRECT_BULK_ENABLED=true
    DIRECT_BULK_DOMAINS=paypal.com,bulk.example
    DIRECT_BULK_IP_CIDRS=''
    HYSTERIA_CC_MODE=bbr
    HYSTERIA_UP_MBPS=100
    HYSTERIA_DOWN_MBPS=100
    ENABLE_TCP_FAST_OPEN=true
    generate_config
    for id in dawn zw new-isp; do
      for protocol in trojan hy2; do
        for domain in paypal.com paypalobjects.com paypal.me paypal.cn paypal.com.cn; do
          jq -e --arg inbound "${protocol}-${id}-in" --arg outbound "isp-out-${id}" --arg domain "${domain}" '
            [.route.rules[] | select(((.inbound // []) | index($inbound)) and ((.domain_suffix // []) | index($domain)))][0].outbound == $outbound
          ' "${TMP_CONFIG}" >/dev/null
        done
      done
    done
  )
fi

grep -Fq 'shadowrocket_module: "/sr"' "${ROOT_DIR}/install.sh"
grep -Fq 'ISP_PUBLIC_LIST_JSON=$(jq -c '\''map({id, host, expires, trojan_port, hysteria_port})'\''' "${ROOT_DIR}/install.sh"
grep -Fq 'elements.host.textContent = entry.host' "${ROOT_DIR}/cloudflare-pages-sub/index.html"
grep -Fq 'DEFAULT_TELEGRAM_IP_CIDRS="5.28.192.0/18,91.105.192.0/23,91.108.0.0/16' "${ROOT_DIR}/install.sh"
grep -Fq 'DEFAULT_DIRECT_BULK_DOMAINS+=",rou.video,rn221.xyz,rn227.xyz,rn248.xyz"' "${ROOT_DIR}/install.sh"
grep -Fq 'shadowrocket-telegram.list' "${ROOT_DIR}/sync-clash-rules.sh"
grep -Fq "const homepageHiddenIds = new Set(['dawn', 'crj']);" "${ROOT_DIR}/cloudflare-pages-sub/index.html"

(
  source "${ROOT_DIR}/install.sh"

  for video_domain in youtube.com googlevideo.com rou.video rn221.xyz rn227.xyz rn248.xyz; do
    csv_list_contains "${DEFAULT_DIRECT_BULK_DOMAINS}" "${video_domain}"
  done

  CLIENT_DIRECT_IP_CIDRS=""
  normalize_client_direct_ip_cidrs
  [[ -z "${CLIENT_DIRECT_IP_CIDRS}" ]]

  CLIENT_DIRECT_IP_CIDRS="203.0.113.42,10.0.0.0/8,2001:DB8::1,2001:db8::/48"
  CLIENT_DIRECT_IP_CIDRS_FILE=""
  normalize_client_direct_ip_cidrs
  [[ "${CLIENT_DIRECT_IP_CIDRS}" == "203.0.113.42/32,10.0.0.0/8,2001:db8::1/128,2001:db8::/48" ]]

  cat > "${TMP_DIR}/client-direct-cidrs.txt" <<'EOF'
# 跟踪的 tx 直连规则
192.129.0.251/32
192.129.228.39
192.129.228.101/32
192.132.0.0/16
EOF
  CLIENT_DIRECT_IP_CIDRS="192.129.0.251/32"
  CLIENT_DIRECT_IP_CIDRS_FILE="${TMP_DIR}/client-direct-cidrs.txt"
  normalize_client_direct_ip_cidrs
  [[ "${CLIENT_DIRECT_IP_CIDRS}" == "192.129.0.251/32,192.129.228.39/32,192.129.228.101/32,192.132.0.0/16" ]]

  CLIENT_DIRECT_IP_CIDRS=""
  CLIENT_DIRECT_IP_CIDRS_FILE="config/tx-client-direct-cidrs.txt"
  normalize_client_direct_ip_cidrs
  [[ "${CLIENT_DIRECT_IP_CIDRS}" == "10.0.0.0/8,100.64.0.0/10,127.0.0.0/8,169.254.0.0/16,172.16.0.0/12,192.168.0.0/16,192.129.0.0/16,192.132.0.0/16,::1/128,fc00::/7,fe80::/10" ]]

  CLIENT_DIRECT_IP_CIDRS=""
  CLIENT_DIRECT_IP_CIDRS_FILE="${TMP_DIR}/missing-client-direct-cidrs.txt"
  if normalize_client_direct_ip_cidrs 2>/dev/null; then
    echo "Expected missing CLIENT_DIRECT_IP_CIDRS_FILE validation failure" >&2
    exit 1
  fi

  for invalid in \
    "999.0.0.1/32" \
    "203.0.113.42/33" \
    "203.0.113.42/" \
    "2001:db8::1/129" \
    "2001:db8::1::2/128" \
    "203.0.113.42/32,MATCH,DIRECT"; do
    if CLIENT_DIRECT_IP_CIDRS_FILE="" CLIENT_DIRECT_IP_CIDRS="${invalid}" normalize_client_direct_ip_cidrs 2>/dev/null; then
      echo "Expected CLIENT_DIRECT_IP_CIDRS validation failure: ${invalid}" >&2
      exit 1
    fi
  done

  CLASH_FORCE_TCP_DOMAINS="GitHub.com, google.com github.com,x.com"
  normalize_domain_suffix_csv "CLASH_FORCE_TCP_DOMAINS"
  [[ "${CLASH_FORCE_TCP_DOMAINS}" == "github.com,google.com,x.com" ]]

  for invalid_domain in \
    "github" \
    "-github.com" \
    "github-.com" \
    "github..com" \
    "github.com/path" \
    "github.com)),REJECT"; do
    if CLASH_FORCE_TCP_DOMAINS="${invalid_domain}" \
      normalize_domain_suffix_csv "CLASH_FORCE_TCP_DOMAINS" 2>/dev/null; then
      echo "Expected CLASH_FORCE_TCP_DOMAINS validation failure: ${invalid_domain}" >&2
      exit 1
    fi
  done
)

SHADOWROCKET_RULE_FIXTURE="${TMP_DIR}/shadowrocket-telegram.list"
printf '%s\n' \
  '# NAME: Telegram test fixture' \
  'DOMAIN-SUFFIX,telegram.org' \
  'IP-CIDR,5.28.192.0/18,no-resolve' \
  'IP-CIDR,91.108.0.0/16,no-resolve' \
  'IP-CIDR,149.154.160.0/20,no-resolve' > "${SHADOWROCKET_RULE_FIXTURE}"
for index in $(seq 1 26); do
  printf 'DOMAIN-SUFFIX,test%s.example\n' "${index}" >> "${SHADOWROCKET_RULE_FIXTURE}"
done
(
  source "${ROOT_DIR}/sync-clash-rules.sh"
  validate_shadowrocket_telegram_file "${SHADOWROCKET_RULE_FIXTURE}"
)

SOURCE_DIR="${TMP_DIR}/source"
TARGET_DIR="${TMP_DIR}/target"
mkdir -p "${SOURCE_DIR}" "${TARGET_DIR}"
install -m 700 "${ROOT_DIR}/migrate.sh" "${SOURCE_DIR}/migrate.sh"
install -m 700 "${ROOT_DIR}/migrate.sh" "${TARGET_DIR}/migrate.sh"

printf '%s\n' \
  'TROJAN_DOMAIN=tj.example.com' \
  'HYSTERIA_DOMAIN=hy2.example.com' \
  'ISP_LIST_FILE=private/custom.tsv' \
  'TROJAN_PASSWORD=test-secret' > "${SOURCE_DIR}/.env"
mkdir -p "${SOURCE_DIR}/private"
printf '编号\tIP\tHTTP端口\tSOCKS5端口\tuser\tpwd\t到期时间\n' > "${SOURCE_DIR}/private/custom.tsv"
printf 'demo\t203.0.113.10\t3128\t1080\ttest-user\ttest-password\t2099-12-31\n' >> "${SOURCE_DIR}/private/custom.tsv"
printf '%s\n' 'migration-test-password' > "${TMP_DIR}/password"
chmod 600 "${SOURCE_DIR}/.env" "${SOURCE_DIR}/private/custom.tsv" "${TMP_DIR}/password"

MIGRATION_PASSWORD_FILE="${TMP_DIR}/password" \
  "${SOURCE_DIR}/migrate.sh" export "${TMP_DIR}/bundle.tar.gz.enc"

printf '%s\n' 'OLD=true' > "${TARGET_DIR}/.env"
printf '%s\n' 'old-list' > "${TARGET_DIR}/isp-list.tsv"
chmod 600 "${TARGET_DIR}/.env" "${TARGET_DIR}/isp-list.tsv"
MIGRATION_PASSWORD_FILE="${TMP_DIR}/password" \
  "${TARGET_DIR}/migrate.sh" import "${TMP_DIR}/bundle.tar.gz.enc"

grep -Fxq 'ISP_LIST_FILE=isp-list.tsv' "${TARGET_DIR}/.env"
cmp "${SOURCE_DIR}/private/custom.tsv" "${TARGET_DIR}/isp-list.tsv"
[[ "$(find "${TARGET_DIR}" -maxdepth 1 -name '.env.bak.*' | wc -l | tr -d ' ')" == "1" ]]
[[ "$(find "${TARGET_DIR}" -maxdepth 1 -name 'isp-list.tsv.bak.*' | wc -l | tr -d ' ')" == "1" ]]
[[ "$(file_mode "${TARGET_DIR}/.env")" == "600" ]]
[[ "$(file_mode "${TARGET_DIR}/isp-list.tsv")" == "600" ]]

echo "All tests passed."
