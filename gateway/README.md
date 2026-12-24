# 智能分流和个人线路

在现有 [Pages 登录门户](../subscription-auth/README.md) 上启用。登录后从「我的线路」选择一条个人线路，直接导入 Clash 或复制订阅链接。Clash / Mihomo 使用规则模式，所有个人线路采用同一套智能分流策略。

| 流量 | 去向 |
| --- | --- |
| AI 域名、AI 应用的公网连接、Clash Verge 首页 IP 查询 | 仅所选个人线路的美国 ISP |
| Google 服务（搜索、账户、Gmail、DNS、API 等，不含 YouTube） | 仅所选个人线路的美国 ISP |
| YouTube（`youtube.com`、`youtu.be`、`ytimg.com`、`googlevideo.com` 等） | 默认东京，可在「国外媒体」组切换到美国 |
| 美国支付（PayPal、Stripe、Google Pay、Amazon、卡组织等），Apple 账户登录、购买、订阅与礼品卡 | 仅所选个人线路的美国 ISP |
| `spacex` 开头的域名及其子域（如 `spacex.com`、`spacexsi.com`） | 仅所选个人线路的美国 ISP |
| Apple 公证（`notarytool`、`stapler`、App Store Connect、公证 S3 端点） | 直连（不经代理节点） |
| 国外媒体（含 YouTube、Netflix、Disney+、Spotify、Twitch、TikTok、Prime Video 等）、Telegram、GitHub、其他苹果服务、微软 | 默认东京，可分别切换到美国 |
| 中国大陆域名和 IP | 直连，由国内 DNS 解析 |
| 其他公网流量 | 「漏网之鱼」默认跟随「节点选择」（东京）。启用美国兜底的线路首次导入时默认选「自动选择 · 美国」。未命中前面规则的 `.xyz`、`.me`、`.cc`、`.pw`、`.top`、`.site` 和 `.icu` 域名及其子域走东京 |
| 公司内网 | 由本机已有 WireGuard 路由处理 |

账号决定可选线路、节点凭据和用量归属。线路决定 ISP 出口。东京使用每个账号独立的入口凭据，门户用量只统计原网关。v2rayNG 和 Shadowrocket 链接为节点订阅，不附带 Clash 规则。

国内分流使用 MetaCubeX 的 `geosite/cn` 和 `geoip/cn`，排在广告拦截之后、各服务分组之前。未命中任何列表的域名最后经海外 DNS 解析，结果属于大陆 IP 时也直连。DeepSeek、百炼 DashScope、Kimi、豆包等国内 AI 直连，AI 应用自身访问 DeepSeek 和百炼时也直连。其余 AI 规则优先于国内列表。 Claude 等 AI 客户端使用的遥测域名也固定走美国：Sentry 的 `ingest.us.sentry.io` / `ingest.sentry.io` 全部子域、Datadog 的 `api.datadoghq.com` / `http-intake.logs.us5.datadoghq.com` / `browser-intake-datadoghq.com`、Amplitude 的 `mcp.amplitude.com`。这些后缀在本地 AI 清单中，不依赖上游每日规则或发起进程。

`notarytool` 在大陆家宽网络实测可从物理出口直连 Apple 公证相关的 S3 Accelerate、S3 US-West-2、App Store Connect 与 Apple CloudKit 端点，因此保持 `DIRECT`，不经 Clash 代理节点，也不消耗美国或日本 ISP。`stapler` 和其他进程访问 App Store Connect、Apple CloudKit、公证 S3 域名同样直连。

「美国支付」没有东京和直连选项，美国节点均不可用时支付请求失败。名单在 [domains.mjs](domains.mjs) 的 `usPayment`，另加 MetaCubeX 的 PayPal 和 Stripe 列表，排在广告拦截之前。它覆盖支付接口、收银台和卡验证，商家自己的网站仍按普通规则走。需要整站走美国的商家，把域名加入名单。Apple 的应用下载、音乐和视频走「苹果服务」，避免消耗 ISP 流量。

`🌐 谷歌服务`和 AI、支付一样只含美国选项，没有东京或直连。Google 搜索、Gmail、`dns.google`、`googleapis.com`、`googleusercontent.com`、`gstatic.com` 等走所选个人线路的美国出口；AI 列表中的 Google AI 域名仍由更靠前的 AI 规则送往同一美国 ISP。YouTube 不归 `🌐 谷歌服务`：`youtube.com`、`youtu.be`、`ytimg.com`、`googlevideo.com`、`youtube-nocookie.com`、`youtubei.googleapis.com` 等由 `🌍 国外媒体` 默认走东京节点，可在该组手切美国。YouTube 与媒体规则排在 Google 规则之前，避免被 `meta-google` 捕获。 2026-12-23 的调整原因、实测数据与 Chrome 旧连接处理记录见[验证记录](../docs/verification/2026-12-23-youtube-routing.md)。

域名本身或其任一子域标签以 `spacex` 开头时（如 `spacex.com`、`api.spacex.com`、`spacexsi.com`、`www.spacexsi.com`），固定走所选个人线路的美国 ISP（DAWN 账号即 DAWN 美国节点），避开东京共享出口被目标站 Cloudflare 风控拦截；其余流量规则不变。

在 Clash 的「代理」中，带地区名的「自动选择」只在同一地区的 Hysteria2 和 Trojan 之间切换。美国按测速选择，每 5 分钟检查一次，切换容差为 30 毫秒。东京优先用建连更快的 Hysteria2，每 30 秒检查一次，不通时改用 Trojan，恢复后自动切回。也可手动指定协议。美国节点均不可用时，已识别的 AI、Google 与支付请求失败。即使切换其他组，AI、Google 与支付组也没有东京和直连选项。首页 IP 反映这条线路的美国出口，普通网站仍会看到各自分组的实际出口。

在规则模式下，Codex、Claude（`Claude` 主程序、`Claude Helper` / Renderer / GPU / Plugin、Claude.app 的 `Contents/Helpers/` 辅助进程、Claude Code 的 `claude` / `claude.exe` 及 Homebrew `@anthropic-ai/claude-code` 路径）、Cursor、Gemini、Google Antigravity（主程序 `Antigravity`、各 `Antigravity Helper` / `Antigravity Helper (Renderer)`、内置 `language_server`）等应用通过进程名或程序路径匹配。局域网和 WireGuard 例外仍有效。这些应用即便访问普通公网域名也走美国。其他程序访问已识别的 AI 域名仍走美国。进程识别依赖客户端能读取连接所属进程。外部浏览器、通用解释器和独立子进程不继承父应用的分流策略。全局模式、绕过代理或进程与域名均未识别的流量不受此限制。

macOS 上以 Node.js 运行的 Gemini CLI 可选用 [专用启动脚本](../scripts/gemini-node.py)。用 `/usr/bin/python3 /path/to/gemini-node.py "$@"` 替换原有 shell 函数中启动 Gemini 的那一行，保留原代理环境变量。脚本使用本机 Node 的副本 `gemini-node` 运行原 CLI，按已安装版本更新，其他 Node 程序不受影响。首次启动后在 Clash 连接详情中确认进程名及命中的策略。

要求美国仅走个人 ISP 时，洛杉矶服务须关闭 `DIRECT_BULK_ENABLED`，逐条确认个人入站没有直出例外、每个协议只通往对应的 `isp-out-<id>`，且 `route.final` 仍为 `block`。手动切到美国的媒体也会使用 ISP 流量。

已导入的个人订阅刷新即可生效。旧地址的 `travel`、`us`、`us-ai` 参数统一返回智能分流。没有指定线路时优先使用账号本人获授权的同名线路，其次使用唯一获授权的个人线路。无法唯一确定时需要重新选择线路。公共直出已从目录移除，旧接口 `/tx` 和 `/tx-v2` 返回 410。已经导入的旧客户端仍可能保留本地节点。

局域网、门户认证探测、时间同步和隧道工具保留例外。保留本机的 WireGuard 和私有 DNS。接口编号变化时需复核本地绑定。请勿上传 WireGuard 私钥。仅 TCP 的上游无法转发 UDP，应用可能需要回退到 TCP。

## 部署

1. 保留经过验证的私有 Advanced Mode 站点和当前生产部署 ID。确认站点的 `_worker.js` 已实现个人令牌、线路授权、用量查询和原始单线路 YAML。使用同一基线构建，避免重复包装生成的 Worker。保持 D1 绑定 `SUB_AUTH_DB`、管理员列表 `SUB_ADMIN_USERS` 与原密钥。执行 [schema.sql](../subscription-auth/schema.sql) 新增表。
2. 东京配置指向主机的仅 DNS 记录，签发匹配域名的证书，部署 [服务](../systemd/sing-box-tokyo.service)。将 sing-box 放在 `/opt/sing-box-tokyo/`，在 `/etc/sing-box-tokyo/` 放置受限配置、证书链及私钥。使用独立服务账号。Trojan 和 Hysteria2 分别校验每个用户的随机密码，后者使用 salamander。出站仅允许公网，拒绝内网、元数据和本机地址。续期时更新副本并重载。先在外网验证各协议的出口。
3. 在 Pages **生产环境**配置以下变量。敏感值使用加密变量，仅通过受保护的配置和标准输入传递。切勿将私有站点、令牌或导出的台账放在 Git 工作树或公共静态目录。

| 变量 | 内容 |
| --- | --- |
| `SUB_EGRESS_KEY` | 独立生成至少 32 随机字节并以无填充 base64url 表示，同步到洛杉矶 |
| `SUB_EGRESS_LINES` | 逗号分隔的有效个人线路 ID，排除公共线路 |
| `SUB_FALLBACK_US_LINES` | 可选，逗号分隔的线路 ID。为指定线路启用上述美国兜底和东京例外。 |
| `SUB_LINE_ALIASES` | 可选的 JSON 映射，例如 `{"line1":"NORTH"}`。名称使用 1 至 32 位大写字母、数字、下划线和短横线，须与其他线路及 TOKYO 区分。只影响门户、台账的线路名和订阅节点名称。登录名、计费、旧链接和线路 ID 保持原值。 |
| `SUB_TOKYO_NODES` | JSON 对象，以登录名为键。各项包含 `host` 证书域名、可选固定地址 `address`、端口 `tcp` 和 `udp`、独立的 `trojan` 与 `hy2` 密码、`obfs` 混淆密码。端口默认 443，`udp=0` 隐藏未验证的 Hysteria2 |

若使用备用 TLS 端口，可选用 [systemd socket](../systemd/tokyo-tls.socket) 和 [转发服务](../systemd/tokyo-tls.service) 将 TCP 80 原样转发到本机 443。TLS 仍校验证书。仅适用于 80 空闲的主机。使用 standalone HTTP-01 时，续期前停止这两个单元，结束后重新启动 socket。确认公网 443 可用后先更新订阅并留出客户端过渡时间，再移除备用监听和对应的续期钩子。

4. 在仓库根目录构建并用原项目的发布流程部署。输出目录应为不存在的私有站点路径，发布时保留 Advanced Mode 和全路由鉴权。

```sh
npm ci --prefix cloudflare-pages-sub
node scripts/build-gateway.mjs "$BASE_SITE" "$NEW_SITE"
```

5. 将 [line-egress.py](../scripts/line-egress.py) 安装到洛杉矶的 `/usr/local/libexec/`。仅 root 可读写 `/etc/line-egress/settings.json`。设置 `portal` 为原 HTTPS 门户根地址，`key` 为独立同步密钥，`lines` 为线路 ID 数组，`binary`、`config` 为绝对路径，`service` 为原 sing-box 单元名，`state` 设为 `/var/lib/line-egress`。使用自定义路径时同步修改服务的写入白名单。安装 [systemd](../systemd) 中的 `line-egress` 和 `travel-meta` 两组服务与定时器。

```sh
systemctl daemon-reload
systemctl start travel-meta.service line-egress.service
systemctl enable --now travel-meta.timer line-egress.timer
systemctl list-timers travel-meta.timer line-egress.timer
```

## 运行和验收

- 每天 UTC 02:15 起五分钟内，洛杉矶获取 [MetaCubeX](https://github.com/MetaCubeX/meta-rules-dat) 同一次提交的九份 AI 列表，含 `category-ai-!cn`。门户校验后合并内置补充项并原子更新 D1。部署时同步更新 `line-egress.py`，首次可运行 `systemctl start travel-meta.service`。失败保留旧快照，缺少有效快照时拒绝下发新配置。
- 每份 Clash 订阅内嵌一份 AI 快照，另每天刷新 `/rules/travel-ai.txt`，响应头 `X-Rule-Revision` 表示源版本。AI 规则优先于媒体、谷歌、微软和 GitHub 等类别。客户端每天经东京更新这些类别的 MetaCubeX MRS 规则集。「规则入口」中的一条规则集可包含数千个域名。
- 管理员在「出口台账」点「添加出口」，选已有账号或新建台账账号。填写 IP，勾选一个或多个协议，分别设置端口及凭据，点「保存出口」。保存只更新台账。
- 在对应行点「应用」，核对个人线路与协议，HTTPS 可填证书域名。点「检测并应用」后在「线路状态」查看结果。HTTP 与 SOCKS5 上游自身不加密。订阅令牌不具备写权限。
- 网关每 30 秒领取一个加密快照任务。只允许替换指定的 `isp-out-<id>`。先校验完整配置，用隔离的 sing-box 经过目标代理访问 HTTPS，再备份、原子替换、重载并确认监听。服务重载可能短暂影响其他线路的既有连接。预检失败保留原配置，重载失败尝试恢复。出现回退异常时停止定时器并检查本机配置和 `previous.json`，手工恢复前核实其他线路是否已变更。撤销门户发布可回滚到保留的 Pages 部署。
- 验收时核对无登录访问被拒、旧个人订阅与新订阅一致、公共直出已下线、AI 与普通流量出口正确、本机内网走原隧道。使用隔离测试线路演练错误凭据、错误证书和并发发布。配置、请求日志、回执均不得公开真实凭据。
