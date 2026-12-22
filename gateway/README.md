# 旅行订阅和个人线路

在现有 [Pages 登录门户](../subscription-auth/README.md) 上启用。原链接及其客户端格式保持不变。登录后在「我的线路」选择一条个人线路，切换到 Clash，选择原订阅、旅行、美国直连或美国仅 AI，再导入客户端或复制链接。到达不同地区后在客户端手动选择配置。

| Clash / Mihomo 模式 | AI 域名 | 其他公网流量 |
| --- | --- | --- |
| 旅行 `travel` | 所选洛杉矶 ISP | 东京 |
| 美国直连 `us` | 直连 | 直连 |
| 美国仅 AI `us-ai` | 所选洛杉矶 ISP | 直连 |

每份订阅固定一条有权访问的个人线路。账号决定可选线路、节点凭据和用量归属。线路决定 ISP 出口。东京使用每个账号独立的入口凭据，目前单独运行，门户用量只统计原网关。原公共直出订阅继续独立使用。

局域网、门户认证探测、时间同步和隧道工具保留例外。保留本机的 WireGuard、私有 DNS 和全局扩展。接口编号变化时需复核本地绑定。请勿上传 WireGuard 私钥。仅 TCP 的上游无法转发 UDP，应用可能需要回退到 TCP。美国直连模式仍保留原拦截规则。

## 部署

1. 保留经过验证的私有 Advanced Mode 站点和当前生产部署 ID。确认站点的 `_worker.js` 已实现个人令牌、线路授权、用量查询和原始单线路 YAML。使用同一基线构建，避免重复包装生成的 Worker。保持 D1 绑定 `SUB_AUTH_DB`、管理员列表 `SUB_ADMIN_USERS` 与原密钥。执行 [schema.sql](../subscription-auth/schema.sql) 新增表。
2. 东京配置指向主机的仅 DNS 记录，签发匹配域名的证书，部署 [服务](../systemd/sing-box-tokyo.service)。将 sing-box 放在 `/opt/sing-box-tokyo/`，在 `/etc/sing-box-tokyo/` 放置受限配置、证书链及私钥。使用独立服务账号。Trojan 和 Hysteria2 分别校验每个用户的随机密码，后者使用 salamander。出站仅允许公网，拒绝内网、元数据和本机地址。续期时更新副本并重载。先在外网验证各协议的出口。
3. 在 Pages **生产环境**配置以下加密变量。敏感值仅通过受保护的配置和标准输入传递。切勿将私有站点、令牌或导出的台账放在 Git 工作树或公共静态目录。

| 变量 | 内容 |
| --- | --- |
| `SUB_EGRESS_KEY` | 独立生成至少 32 随机字节并以无填充 base64url 表示，同步到洛杉矶 |
| `SUB_EGRESS_LINES` | 逗号分隔的有效个人线路 ID，排除公共线路 |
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

- 每天 UTC 02:15 起五分钟内，洛杉矶获取 [MetaCubeX](https://github.com/MetaCubeX/meta-rules-dat) 同一次提交的八份 AI 列表，上传到门户。门户校验来源分类、内容、数量和关键域名，合并内置补充项后一次性写入 D1。客户端每天刷新 `/rules/travel-ai.txt`，响应头 `X-Rule-Revision` 表示源版本。失败保留旧快照，首次抓取完成前规则接口返回 503。已有洛杉矶网关应将对应线路的未匹配流量送入个人 ISP，另行维护的直出例外需避免覆盖 AI 域名。
- 管理员在「出口台账」点「添加出口」，选已有账号或新建台账账号。填写 IP，勾选一个或多个协议，分别设置端口及凭据，点「保存出口」。保存只更新台账。
- 在对应行点「应用」，核对个人线路与协议，HTTPS 可填证书域名。点「检测并应用」后在「线路状态」查看结果。HTTP 与 SOCKS5 上游自身不加密。订阅令牌不具备写权限。
- 网关每 30 秒领取一个加密快照任务。只允许替换指定的 `isp-out-<id>`。先校验完整配置，用隔离的 sing-box 经过目标代理访问 HTTPS，再备份、原子替换、重载并确认监听。服务重载可能短暂影响其他线路的既有连接。预检失败保留原配置，重载失败尝试恢复。出现回退异常时停止定时器并检查本机配置和 `previous.json`，手工恢复前核实其他线路是否已变更。撤销门户发布可回滚到保留的 Pages 部署。
- 验收时核对无登录访问被拒、旧订阅仍可使用、三个模式的 AI 与普通流量出口正确、本机内网走原隧道。使用隔离测试线路演练错误凭据、错误证书和并发发布。配置、请求日志、回执均不得公开真实凭据。
