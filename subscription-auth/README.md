# 订阅鉴权与账号

可选登录门户使用 Cloudflare Pages Functions 和 D1。用户通过一次性邀请设置密码，登录后可取得其授权线路的订阅。网页使用会话 Cookie，客户端使用独立、可撤销的订阅令牌，退出网页后客户端仍可按原链接更新。

## 启用前准备

- 一个用于鉴权发布的 Pages 项目和 D1 数据库。执行 [schema.sql](schema.sql)，将数据库绑定为 `SUB_AUTH_DB`，在私有配置中设置 `SUB_AUTH_D1_ID`。
- 至少 32 字节的随机 `SUB_AUTH_KEY`，保存为 Pages Secret 并私下备份。密码校验和订阅签名都依赖它。预览和正式环境分别使用各自的数据库与密钥。
- 一份账号到线路编号的授权清单。需要全线路权限的账号由服务端 `SUB_ADMIN_USERS` 指定。用量明细管理视图还要求有效的管理员网页会话。
- 使用私有目录保存邀请和验证文件。发布验证文件 `SUB_AUTH_VERIFY_FILE` 权限为 `0600`，至少准备两个已激活、授权范围不同的账号，填写 `username`、`scopes` 和各自的 `token`。
- 如启用按线路或按账号的独立节点凭据，在代理端和发布器准备相匹配的私有配置。涉及个人用量统计时，另见[流量计量](../metering/README.md)。

## 邀请与发布

1. 从仓库根目录运行下面的命令生成一个账号的邀请和 SQL。四个变量分别替换为自己的账号名、逗号分隔的线路编号、门户 HTTPS 源站和私有输出目录。

   ```bash
   node scripts/auth-invite.mjs "$ACCOUNT_NAME" "$LINE_SCOPES" "$PORTAL_ORIGIN" "$PRIVATE_DIR"
   ```

2. 把生成的 SQL 导入相应 D1，通过私有渠道交付邀请。邀请一天内有效且只能使用一次。先在隔离环境完成激活和权限验证。
3. 设置 `SUB_AUTH_ENABLED=true`，确认 D1、Secret 和验证文件齐全，再按 [Pages 发布说明](../cloudflare-pages-sub/README.md)发布。核对匿名请求被拒绝、各账号可下载自己的配置、跨账号请求被拒绝。首次启用失败时，修复绑定或权限后重新验证。
4. 若此前公开过订阅，逐一核查历史部署和别名，关闭仍可直接下载旧配置的入口。持有既有节点凭据的客户端仍可连接代理；撤销该能力需要协调轮换节点凭据。

## 运行行为

- 服务端在生成每份订阅时校验账号状态、令牌及线路范围。重置订阅令牌会撤销旧链接，禁用账号会阻止登录与订阅访问。
- Functions 私有模块承载凭据。构建器移除静态目录中包含凭据的文件。数据库或密钥缺失时拒绝访问。
- `SUB_LEGACY_RETIRED` 用于停用旧的公开订阅项目。先备份私有资产，配置目标门户地址，生成并验证关闭站点。旧下载应返回 HTTP 410，允许公开的规则文件仍可读取。持久化的关闭标记可防止后续规则同步重新发布旧订阅。
- 在仓库根目录运行 `bash tests/run.sh`。安装测试依赖后，运行 `node tests/auth-runtime.mjs` 和 `node tests/retired-runtime.mjs` 可在本地 Pages/D1 运行时验证登录和停用行为。依赖安装命令见 [CI](../.github/workflows/ci.yml)。

## 账号管理

管理员在「账号管理」中查看登录账号、可用线路和状态，并可重置密码或删除账号。这两项操作只接受管理员的网页会话，订阅令牌无权调用。管理员账号不能在此重置或删除。

- **重置密码**：当前密码和已登录的网页立即失效。页面显示一条设置密码的链接，一天内有效，只能使用一次。请通过私有渠道交给使用者。重新生成后，上一条链接失效。订阅链接保持不变。
- **删除账号**：输入账号名确认。该账号不能再登录或更新订阅，并从账号管理和流量后台中隐藏。

删除后，数据库保留一条已停用、不含密码和线路授权的记录。网关仍会上报该账号的用量，记录缺失会导致整份报告被拒绝。已导入设备的节点在网关更换凭据前仍可连接。账号删除不影响出口台账和线路，需要时分别处理。

## 出口 IP 台账

在「出口台账」点「添加出口」，选择已有账号或新建台账账号。新建台账账号不会创建门户登录账号。列表支持按账号、IP 或代理用户名搜索，按协议筛选。点击账号名称可编辑账号资料，点击「编辑」可修改该行 IP 和各协议的配置。

启用[智能分流网关](../gateway/README.md)后，保存台账只更新草稿。在目标行点「应用」，核对个人线路和协议后点「检测并应用」。在「线路状态」查看当前出口和最近一次任务。状态变为「已生效」后，使用该线路的所有用户都会使用新出口，「我的线路」同步显示新 IP。

管理员登录门户后，通过「出口 IP 台账」维护账号和对应的 IPv4、IPv6 地址。一个账号可以保存多个地址，也可以记录共享出口。每个 IP 可分别维护 HTTP、HTTPS 和 SOCKS5 的端口、用户名与密码。普通查询只返回是否已设置密码。同一账号、IP 和协议下，密码留空保留原值，也可以显式清除。更换 IP 时，须重新输入或明确清除已存密码。密码随台账加密保存，密钥由门户的 `SUB_AUTH_KEY` 派生。台账使用独立的 D1 表。在既有数据库上执行 [schema.sql](schema.sql) 即可增设该表。

「导入与备份」可导出可编辑的 JSON（不含已有密码），手动编辑后再导入。含密码迁移可导出使用单独口令加密的备份。导入使用同一口令解密，预览不会显示密码。旧版 IP 台账仍可导入。合并模式保留未列出的账号，并为已有账号添加文件里的 IP。替换模式以文件为准。提交前会展示预览，保存时校验版本，避免覆盖其他管理员的新修改。

也可以用 [egress-inventory.sh](../scripts/egress-inventory.sh) 在本地文件夹做备份和迁移。脚本通过门户登录，只在当前进程内保留会话。

```bash
mkdir -p inventory
./scripts/egress-inventory.sh export https://subscriptions.example.com inventory/egress-inventory.json
./scripts/egress-inventory.sh backup https://subscriptions.example.com inventory/egress-inventory-encrypted.json
./scripts/egress-inventory.sh preview https://subscriptions.example.com inventory/egress-inventory.json
./scripts/egress-inventory.sh import https://subscriptions.example.com inventory/egress-inventory.json
```

需要整份替换时，在预览和导入命令中加 `--replace`。JSON 可携带内部账号和 IP，保存在受限目录中。
