# 2026-12-23 YouTube 恢复日本线路与 Google 分流验证记录

本记录归档一次分流调整：**普通 YouTube 流量（含浏览器）走日本节点，普通 Google 搜索/Gmail/API 等继续走美国节点**，以及上线后在 macOS Clash Verge 上的真实验证结果。以后调整 Google、YouTube 或服务规则顺序时先读本文，避免再次把 YouTube 归入美国 Google 组。

## 背景与根因

1. 2026-12-23 早些时候，为解决同一家 Google 被拆到日本与美国的问题，曾把 Google 的所有相关域名（包括 YouTube）放入 US-only 的 `🌐 谷歌服务`，并把该服务规则排在通用媒体规则之前。对应 PR #83 / main `4591b2b`。
2. 后续明确要求：**`youtube.com` 不应归入 Google 服务，需要使用日本节点**。如果只把 YouTube 显式域名挪回 `🌍 国外媒体` 但仍让 Google 规则排在前面，Google 的 `meta-google` 规则集仍会先命中 YouTube 并送往美国；因此必须同时恢复 YouTube 显式域名与媒体规则在 Google 之前的顺序。

## 代码改动（PR #87，已合并）

- 提交：`2194fea` `fix: YouTube 回归国外媒体组走日本节点`
- 合并：`97cc235` `Merge pull request #87 from idadawn/dawn/youtube-jp`
- 修改文件：
  - [gateway/travel.mjs](../../gateway/travel.mjs)：拆出 `youtubeDomains`，放回 `🌍 国外媒体`；把媒体服务条目排在 `🌐 谷歌服务` 之前；`googleDomains` 只保留 Google 非 YouTube 域名。
  - [tests/travel.mjs](../../tests/travel.mjs)：断言 YouTube 系列命中 `🌍 国外媒体`、该组默认为东京且不等于 Google 组；断言 Google 核心域名仍只含美国；断言规则顺序为 YouTube/媒体规则在 Google 之前。
  - [gateway/README.md](../../gateway/README.md)：同步路由表和说明。

### 当前规则归属

- **`🌍 国外媒体`（默认 `自动选择 · 东京`，可在组内手切美国）**：
  - 显式域名：`youtube.com`、`youtube-nocookie.com`、`youtu.be`、`ytimg.com`、`googlevideo.com`、`youtubei.googleapis.com`
  - 其后是原有其他媒体（Netflix、Spotify 等）与 `meta-category-entertainment` / `meta-category-media`
- **`🌐 谷歌服务`（US-only，选项仅 `自动选择 · 美国` 和该线路美国节点）**：
  - 显式域名：`google.com`、`googleapis.com`、`gstatic.com`、`googleusercontent.com`
  - 随后是 `meta-google`
- **`🤖 AI 服务`（US-only）**：本地/上游 AI 域名清单（含 Gemini API、Claude、OpenAI）与 AI 进程规则保持不变，仍走所选个人线路的美国 ISP。
- 线上订阅（实测 DAWN 与账号 DEEP 均如此）规则顺序：`DOMAIN-SUFFIX,youtube.com,🌍 国外媒体` 在 `RULE-SET,meta-category-media,🌍 国外媒体` 之前；二者都在 `DOMAIN-SUFFIX,google.com,🌐 谷歌服务` 和 `RULE-SET,meta-google,🌐 谷歌服务` 之前（新订阅中对应规则索引约为 94 / 108 / 109 / 113）。

> **不要再次把 YouTube 域名加入 `googleDomains` 或把 Google 服务整体挪到媒体之前**，否则 `meta-google` 会重新把 YouTube 送去美国。注意 `youtubei.googleapis.com` 是 YouTube 客户端 API，按 YouTube 规则处理；`youtubei.googleapis.com` 不是普通 Google API 流量。

## 上线记录

- 生产项目：Cloudflare Pages `free-flight-gw`
- 部署 ID：`57a8f344-c4f7-4af6-acee-ad0d69afb4c1`
- 部署状态：`success`，commit `97cc235`
- CI：PR #87 `tests` 通过；本地全套回归通过（`bash tests/run.sh`、`node tests/travel.mjs`、`egress-inventory`、`line-egress`、`gemini-node`、`auth-runtime`、`account-runtime`、`retired-runtime`）。
- 线上新订阅均通过 `verge-mihomo -t` 校验；修复只变化规则/文档，重新构建发布后无需额外服务端迁移。

## 本机实测环境与过程

- 主机：macOS，Clash Verge Rev 2.6.0；活动订阅于本机时间 2026-12-23 07:58:46 左右刷新（验证时活动订阅为 DAWN）。
- 本机 DNS 已按 [Clash Verge 本机 DNS 覆盖](../clash-verge-dns.md) 设为各订阅 merge 的 `redir-host`，系统 DNS `1.1.1.1 / 8.8.8.8`，IPv6 已关闭；不影响本记录的路由结论。
- 复核方式：
  1. 读取正在运行的 Clash 配置与代理组，确认订阅已加载新规则且顺序正确；
  2. 用隔离 Mihomo 载入线上新拉取的订阅，向各域名发真实请求并读取路由日志；
  3. 在本机运行中的 Clash 上抓 `/connections` 实时连接，核对 Chrome、Antigravity language_server 等进程的规则与节点；
  4. 用运行中的系统 TUN 发起新 HTTPS 请求做回归。

## 路由与访问验证结果

### YouTube（普通浏览器流量）

| 请求域名 | 命中规则/分组 | 实际节点 | 结果 |
|---|---|---|---|
| `www.youtube.com` | `DomainSuffix(youtube.com)` → `🌍 国外媒体` | `TOKYO-HY2` | 200，新连接为日本 |
| `m.youtube.com` | `DomainSuffix(youtube.com)` → `🌍 国外媒体` | `TOKYO-HY2` | 302 |
| `accounts.youtube.com` | `DomainSuffix(youtube.com)` → `🌍 国外媒体` | `TOKYO-HY2` | Chrome 实时连接确认 |
| `youtu.be` | `DomainSuffix(youtu.be)` → `🌍 国外媒体` | `TOKYO-HY2` | 303 |
| `i.ytimg.com` | `DomainSuffix(ytimg.com)` → `🌍 国外媒体` | `TOKYO-HY2` | 204 |
| `redirector.googlevideo.com` 及 `rr*.googlevideo.com` 视频 CDN | `DomainSuffix(googlevideo.com)` → `🌍 国外媒体` | `TOKYO-HY2` | 204；Chrome 实际连接确认 |
| `youtubei.googleapis.com` | `DomainSuffix(youtubei.googleapis.com)` → `🌍 国外媒体` | `TOKYO-HY2` | 405（根路径正常响应） |
| `yt3.ggpht.com` | `RuleSet(meta-category-entertainment)` → `🌍 国外媒体` | `TOKYO-HY2` | Chrome 实际连接确认 |

隔离 Mihomo 路由日志示例（线上新订阅 DEEP）：

```
[TCP] ... --> www.youtube.com:443 match DomainSuffix(youtube.com) using 🌍 国外媒体[TOKYO-HY2]
[TCP] ... --> i.ytimg.com:443 match DomainSuffix(ytimg.com) using 🌍 国外媒体[TOKYO-HY2]
[TCP] ... --> youtubei.googleapis.com:443 match DomainSuffix(youtubei.googleapis.com) using 🌍 国外媒体[TOKYO-HY2]
```

### 普通 Google 搜索 / 账号 / API（仍为美国）

| 请求域名 | 命中规则/分组 | 实际节点 | 结果 |
|---|---|---|---|
| `www.google.com`（搜索、generate_204） | `DomainSuffix(google.com)` → `🌐 谷歌服务` | `DAWN-HY2`（US） | 204 / 200 |
| `mail.google.com` | `DomainSuffix(google.com)` → `🌐 谷歌服务` | `DAWN-HY2`（US） | 301（HTTP/1.1 跟随跳转 200） |
| `accounts.google.com` | `DomainSuffix(google.com)` → `🌐 谷歌服务` | `DAWN-HY2`（US） | 302 |
| `dns.google` | `RuleSet(meta-google)` → `🌐 谷歌服务` | `DAWN-HY2`（US） | 200 |
| `www.googleapis.com`、`fonts.googleapis.com`、`update.googleapis.com`、`safebrowsing.googleapis.com`、`content-autofill.googleapis.com`、`oauthaccountmanager.googleapis.com`、`optimizationguide-pa.googleapis.com` | `DomainSuffix(googleapis.com)` → `🌐 谷歌服务` | `DAWN-HY2`（US） | 根路径 404 或 Chrome 实时连接确认 |
| `generativelanguage.googleapis.com`（Gemini API） | `RuleSet(travel-base)` → `🤖 AI 服务` | `DAWN-HY2`（US） | 404（根路径正常响应） |
| `www.gstatic.com`、`fonts.gstatic.com` | `DomainSuffix(gstatic.com)` → `🌐 谷歌服务` | `DAWN-HY2`（US） | 204 / 实时连接确认 |
| `www.googleusercontent.com` | `DomainSuffix(googleusercontent.com)` → `🌐 谷歌服务` | `DAWN-HY2`（US） | 404（根路径正常响应） |
| `mtalk.google.com` | Chrome 命中 Google 规则；AI 进程（Codex）命中 `ai-process` | `DAWN-HY2`（US） | 实时连接确认 |

**实时连接审计**：2026-12-23 08:14–08:15 多份快照中，非 YouTube 的 Google 系活动连接为 24–25 条（数量随页面活动波动），全部链路起始为 `DAWN-HY2 ← ♻️ 自动选择 · 美国`，非美国线路数量 **0**；同期唯一 YouTube 家族连接为 `www.youtube.com → TOKYO-HY2 ← 🌍 国外媒体`。美国节点出口定位 US / EWR，日本节点 jp / NRT；观测到的公网出口地址会随节点与上游变动，本文不固化 IP。

**分组状态**（修复后运行中）：`🌍 国外媒体 → ♻️ 自动选择 · 东京 → TOKYO-HY2`；`🌐 谷歌服务 / 🤖 AI 服务 → ♻️ 自动选择 · 美国 → DAWN-HY2`。

## 重要经验：刷新订阅后旧的浏览器长连接不会自动迁移

1. 规则刷新后新建的 YouTube 请求立刻走 `TOKYO-HY2`，但 Chrome 重启前仍复用一条刷新前建立的 HTTP/2 长连接，Clash 中它继续显示为旧链 `DAWN-HY2 ← ♻️ 自动选择 · 美国 ← 🌐 谷歌服务`。
2. 这条旧连接只影响已经打开的浏览器连接；新进程、新标签或新 TCP 连接会按新规则走东京。仅刷新标签页有时仍复用连接池。
3. **处理方式**：完全退出 Chrome 并重新打开（或至少关闭并重开相关站点连接）。重启后旧连接从 Clash 活动连接中消失；再新开 `https://www.youtube.com/`，实测唯一 YouTube 连接为 `TOKYO-HY2 ← ♻️ 自动选择 · 东京 ← 🌍 国外媒体`，非东京数量为 0。
4. 排查分流变更时一定要区分“规则已生效的新连接”和“刷新前遗留的旧连接”，可用 Clash 实时连接列表按进程、域名、链路起始节点核对。

## 适用范围与后续注意事项

- 本规则针对**普通浏览器/默认流量**；命中 `ai-process` 的 Claude、Claude Code、Codex、Cursor、Gemini、Antigravity（含 Helper 与 language_server）等进程仍按既定进程策略，它们的**全部公网连接（包括若其访问 YouTube/Google）走美国个人线路 ISP**。
- `🌍 国外媒体` 组仍可手动切换到美国；若手动选美国，YouTube 按用户选择走美国，这是预期的手动覆盖。切回该组`自动选择 · 东京`即可恢复默认日本。
- Google 的其他域名（搜索、Gmail、账户、DNS、API、gstatic、googleusercontent）仍由 US-only `🌐 谷歌服务` 或 AI 规则走美国。以后新增 Google 域名时确认它是否属于 YouTube 家族，再决定放哪个清单。
- 规则、测试和本文档需同步修改：先改 [gateway/travel.mjs](../../gateway/travel.mjs) 与 [tests/travel.mjs](../../tests/travel.mjs)，跑全套测试，再部署；客户端需刷新订阅，必要时重启浏览器进程以断开旧长连接。
