# Clash Verge 本机 DNS 覆盖（redir-host merge）

本页记录这台 Mac 上 Clash Verge 的本地 DNS 调整，供换机或重装后恢复。改动只作用于客户端本地，不是线上 Worker 配置，不需要重新部署 Pages。

## 解决的问题

Clash Verge Rev 2.6.0 在同时启用以下配置时，会强制接管 macOS 的系统 DNS：

- TUN 模式开启；
- Clash DNS 开启且 `enhanced-mode: fake-ip`。

接管期间它把 Wi-Fi 的 DNS 临时写成硬编码占位值 `114.114.114.114 / 223.5.5.5 / 1.1.1.1`，把原设置备份到配置目录的 `.original_dns/`。手动用 `networksetup` 改回会被立刻覆盖；只有正常退出 Clash Verge 时才恢复原设置。程序没有提供关闭这个占位行为的设置项。

## 本机方案

把每个订阅自己的 Clash Verge「扩展配置（merge）」设为：

```yaml
dns:
  enhanced-mode: redir-host
```

merge 由 Clash Verge 在订阅加载后叠加到订阅 YAML 上，因此：

- 订阅文件里的 `fake-ip` 保持原样，刷新订阅不会被覆盖；
- TUN 模式、分流规则、DNS 查询策略和用户自定义的其他 merge 内容都保留；
- 运行配置的 DNS 模式变为 `redir-host`，Clash Verge 不再接管系统 DNS，系统 DNS 持续保持 `1.1.1.1 / 8.8.8.8`（在隧道外是失败关闭，隧道内由 TUN 的 DNS 劫持交给 Clash 解析）。

仓库保存的模板在 [config/clash-verge-redir-host-merge.yaml](../config/clash-verge-redir-host-merge.yaml)，安装脚本在 [scripts/clash-verge-redir-host.py](../scripts/clash-verge-redir-host.py)。脚本不保存本机的订阅 UID 或 merge UID：这些值由 Clash Verge 在每台机器上随机生成，脚本运行时从 `profiles.yaml` 动态发现。

## 换机或重装后恢复

1. 安装 Clash Verge Rev（本机验证版本 2.6.0），导入全部订阅，让 Clash Verge 为每个远端订阅生成默认 merge 模板。脚本会处理 `profiles.yaml` 中所有 `type: remote` 的订阅。
2. 如需要系统层的 DNS/IPv6 基线，在 Wi-Fi 服务名下执行（服务名可用 `networksetup -listallnetworkservices` 查看）：

   ```sh
   networksetup -setdnsservers "Wi-Fi" 1.1.1.1 8.8.8.8
   networksetup -setv6off "Wi-Fi"
   ```

3. 在仓库根目录执行安装脚本。脚本只使用 Python 3 标准库，不需要先安装 Node 依赖：

   ```sh
   python3 scripts/clash-verge-redir-host.py
   python3 scripts/clash-verge-redir-host.py --check
   ```

   默认读取 macOS 的 `~/Library/Application Support/io.github.clash-verge-rev.clash-verge-rev`，其他路径用 `--dir` 指定。`--check` 只检查不写入：全部就绪返回 0，有订阅待处理返回 1，配置缺失或格式不支持返回 2。

4. 正常退出并重新打开 Clash Verge（不要强制结束进程），使新配置生效。
5. 核对状态，见下一节。以后新增订阅或原有订阅还没有 merge 时，回到第 3 步重跑脚本即可。

脚本的行为：

- 默认的纯注释 merge 模板：写入仓库里的标准内容。
- 已有自定义内容的 merge：只改顶层 `dns.enhanced-mode`（替换为 `redir-host`，缺少时在 `dns` 下补充；没有 `dns` 时追加），保留其他键；修改前把原文件备份到配置目录的 `.redir-host-backups/<UTC 时间>/`。
- 所有远端订阅先完整校验再写文件；任一订阅缺少 merge 或文件不在 `profiles/` 内则整体报错、不写一半。
- 重复执行是幂等的。多个订阅共用同一个 merge 文件时只改一次。

## 验证

```sh
networksetup -getdnsservers "Wi-Fi"        # 应只有 1.1.1.1 和 8.8.8.8
scutil --dns | grep nameserver             # 同上
ifconfig en0 | grep inet6                  # 关闭后不应有公网 IPv6；本次实测无输出
dig +short A www.google.com                # 应为真实地址，不再是 198.18.x 的 fake-IP
dig +short TXT whoami.ds.akahelp.net       # 应为代理侧 IP/ECS，不是家宽网段
curl -s -m 15 -o /dev/null -w '%{http_code}\n' https://www.google.com/generate_204
curl -s -m 15 -o /dev/null -w '%{http_code}\n' https://chatgpt.com/cdn-cgi/trace
```

运行中的 Clash Verge 配置可在其生成的 `clash-verge.yaml` 中确认 `dns.enhanced-mode: redir-host`。2026-12-23 本机验证时共有 7 个远端订阅（DAWN、ZW、GJ、CRJ、KH、wmsxwd、DEEP · 智能分流），全部由该脚本识别；当前使用的 DEEP 配置重启后系统 DNS 保持 `1.1.1.1 / 8.8.8.8`，Google、YouTube、GitHub、ChatGPT、spacex 域名分流正常。

## 副作用与回退

- `redir-host` 返回真实地址而不是 fake-IP，域名分流依赖订阅中已启用的 `sniffer` 识别 TLS SNI / HTTP Host / QUIC。已验证常见的 HTTP、HTTPS 和 QUIC 网站访问；如果某些依赖 fake-IP 映射的非 TLS/UDP 应用异常，可考虑回退。
- 回退：在对应订阅的本地 merge 中移除 `dns.enhanced-mode: redir-host`（自定义 merge 可用 `.redir-host-backups/` 里的备份恢复），然后正常重启 Clash Verge。回到 `fake-ip` 后，Clash 运行期间会再次临时接管系统 DNS。
- 系统层的 DNS/IPv6 需单独恢复：`networksetup -setdnsservers "Wi-Fi" Empty` 和 `networksetup -setv6automatic "Wi-Fi"`。
- 若之后升级 Clash Verge 改变了 merge 或系统 DNS 行为，应重新按上面的验证步骤确认。
