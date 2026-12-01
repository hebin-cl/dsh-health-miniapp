> 完整部署步骤见 **[DEPLOY.md](DEPLOY.md)**（含自动化脚本与验证清单）。

# 用微信小程序远程用桌面 DSH

桌面主动连出去一条 **SSH 反向隧道** 到你的腾讯云，nginx 在云上终止 HTTPS，小程序带一个长令牌调用桌面上的两组窄接口 —— 既能记健康数据，也能给桌面 Agent 下指令。

```
┌─────────────┐   HTTPS    ┌────────────────────────┐  SSH -R  ┌──────────────────────┐
│ 微信小程序   │ ─────────► │ 腾讯云 nginx (443)      │ ───────► │ 你的 Windows 桌面     │
│ 今日/记录/桌面│  带 token  │        ↓ 反代           │  22 端口 │ DSH :54482 (仅 loopback)│
└─────────────┘            │ 127.0.0.1:15482         │ ◄─────── │ dsh-companion 插件     │
                           └────────────────────────┘          │ dsh-health 面板       │
                                                                └──────────────────────┘
```

**桌面不开任何入站端口。** 隧道由桌面主动发起，复用的只有已经开放的 SSH 22 端口，所以不需要动安全组、不用装 frp。

---

## 为什么是 SSH 隧道而不是 frp

| | SSH 反向隧道（采用） | frp |
|---|---|---|
| 服务器侧组件 | 无 | frps 进程 + systemd |
| 需要新开端口 | 不需要（复用 22） | 需要 7000 |
| 外网可达性 | 只绑 `127.0.0.1`（`GatewayPorts no`） | 取决于配置 |
| 断线恢复 | 脚本循环重连 | 内建 |

服务器已验证 `AllowTcpForwarding yes`、`GatewayPorts no`，正好符合需要。

---

## 小程序

| 页面 | 内容 |
|---|---|
| **今日** | 连接状态、家庭成员切换、最近读数（参考区间 + 高于/低于标记）、下拉刷新 |
| **记录** | 12 项指标网格、数值输入、情境选择、保存即时反馈 |
| **桌面** | 会话列表、快捷指令、指令输入、结果（用时 / `input-required` 提示）、停止 |
| **设置** | 服务器、令牌、默认会话、测试连接、会话挑选、清除配置 |

设计取舍：不需要登录（令牌即身份）；失败必须显式失败；手机端只记录不判定；审批留在桌面。

---

## 当前部署状态

| 项 | 状态 |
|---|---|
| 服务器 nginx `dsh.example.com`（80 跳转 + 443 反代） | 已完成 |
| SSH 反向隧道 15482 → 54482 | 已完成 |
| 隧道登录自启（HKCU Run） | 已完成 |
| `dsh-companion` 插件装入 profile | 已完成（HMR 已生效） |
| 健康面板 `remoteToken` 旁路 | 已完成 |
| DNS A 记录 `dsh` → 124.221.191.70 | 已完成 |
| TLS 证书（DNS-01，有效至 2027-03-01） | 已完成 |
| 外部实测：401 / 200 / 健康 200 / 官网未受影响 | 已通过 |
| **小程序服务器域名** | 已完成（`https://dsh.example.com`） |
| **上传体验版** | 已完成（`0.2.0` 视觉重构 + 本地优先，已标记体验版） |

---

## 上线步骤

### 1. DNS

在 DNSPod 为 `example.com` 添加：

| 主机记录 | 类型 | 记录值 | TTL |
|---|---|---|---|
| `dsh` | A | `124.221.191.70` | 600 |

不要动主域名与 `www`。该域名没有泛解析，新增 `dsh` 不影响官网。

### 2. 证书与 HTTPS

**用 DNS-01，不要用 HTTP-01。** 实测 Let's Encrypt 的多视角校验里，海外节点（43.174.224.x / 225.x）拿不到我们的校验文件（从未到达 nginx），HTTP-01 必然失败。DNS 全球解析是正确的，问题只在 HTTP 校验路径上。

```bash
# 在服务器上生成待校验值
sudo /root/renew-dsh.sh
# 按输出在 DNSPod 加 TXT：_acme-challenge.dsh → <打印的值>
# 加好后放行
sudo touch /tmp/dns_ok
```

首次签发已完成（有效期至 2027-03-01），站点已切到 HTTPS，并且只放行 `/__companion/` 与 `/api/dsh-health/` 两个前缀，其余 404。官网配置未被触碰。

**续期**：90 天后执行 `sudo /root/renew-dsh.sh`，按提示加一条新的 TXT，再 `sudo touch /tmp/dns_ok`。`certbot.timer` 会在到期前自动尝试，但手动模式需要人加 TXT，所以自动续期不会成功——别指望它。

### 3. 桌面隧道

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy\start-tunnel.ps1
```

已登记登录自启（`HKCU\...\Run` 里的 `DSH-Companion-Tunnel`），下次登录会自动拉起。

### 4. 插件与令牌

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy\install-plugin.ps1 -Token '<令牌>'
```

做四件事：备份 profile、把插件联进 `node_modules`、写进 `dsh.profile.bundles`、在 `cordis.patch.yml` 追加 `dsh-health.remoteToken` 与 `dsh-companion.token`。改完 HMR 会自动加载（实测无需重启）。

### 5. 小程序后台

开发管理 → 开发设置 → **服务器域名** → `request` 合法域名，添加：

```
https://dsh.example.com
```

必须是 HTTPS + 已备案域名（[官方说明](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/network.html)）。

## 配对：桌面出码，手机扫码

手机端**不需要输入任何内容**。

```
方式一（推荐，面板内）：
  桌面 DSH → 健康管理面板 → 右上角「⋯」→ 配对手机
  → 弹出二维码，手机扫一下

方式二（命令行）：
  双击 remote\deploy\生成配对二维码.cmd
  → 屏幕弹出二维码图片

手机：打开小程序 → 我的 → 扫码连接 → 扫二维码
      → 自动写入配置并测试连接
```

二维码内容：`dshpair://v1?u=<服务器>&t=<令牌>&s=<默认会话>`

- 面板出码需要 profile 里给 `dsh-health` 配 `pairUrl` 与 `remoteToken`（已配置）
- 二维码由插件内的 `lib/qr.js` 在 **Host 侧**生成 SVG，面板只负责显示，**不经过网络**
- **含令牌，不要截图外传**；令牌轮换后需重新出码
- 手动填写仍保留在「我的 → 手动填写」里，作为扫码失败时的兜底

相关文件：`tools/pair-qr.mjs`（命令行出码）、`dsh-health-plugin/lib/qr.js`（二维码编码器，已 vendor）

---

### 6. 上传

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy\upload-miniprogram.ps1 -Version 0.1.0 -Desc "首个体验版"
```

AppID 已写入 `project.config.json`（`wxf27b4dfaf967528d`）。上传后到后台「版本管理」设为体验版。

> **实际采用的做法**：没有安装开发者工具，改用官方 `miniprogram-ci`（`remote/ci/upload.cjs`）直接上传，不需要扫码登录。
> 上传密钥来自后台「开发管理 → 开发设置 → 小程序代码上传密钥」，且该页的 **IP 白名单必须关闭**（否则返回 `invalid ip`）。
> 本机 `miniprogram-ci@1.9.11` 的 ES6→ES5 转译因 pnpm 依赖版本错配有 bug，上传时用 `NO_COMPILE=1` 跳过；代码本身是 ES6，现代微信基础库直接支持。

---

## 验收

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\smoke-test.ps1 -Token '<令牌>'
```

四项：DNS 解析、HTTPS 证书、不带令牌必须 401、带令牌能读到会话列表。另有回归测试：

```powershell
node tools/test-extract.mjs   # 回复提取不重复、不混入 reasoning
```

---

## 本地预览（不需要 VPS）

```bash
node tools/mock-server.mjs
```

开发者工具导入 `remote/miniprogram` → 本地设置勾「不校验合法域名」→ 设置页填 `http://127.0.0.1:8787` + 令牌 `dev-token-please-replace-32-characters`。

---

## 安全边界

### 已实施（2026-12-01 安全加固）

| 项 | 状态 |
|---|---|
| TLS 1.2 + 1.3，仅强加密套件 | ✅ |
| HSTS / X-Frame-Options / Referrer-Policy / nosniff | ✅ 已下发 |
| 按 IP 限流（30 次/分钟，burst 20） | ✅ 超限返回可读 503 JSON |
| nginx 日志脱敏（不记 query、UA、Referer） | ✅ |
| 请求体不落盘（`proxy_request_buffering off`） | ✅ |
| 只放行 `/__companion/`、`/api/dsh-health/` | ✅ 其余 404 |
| SSH 仅密钥登录，禁密码与 root | ✅ |
| 无用监听端口（8080）已移除 | ✅ 仅保留 22/80/443 |
| 上传密钥 ACL 收紧到仅 Administrator | ✅ |
| 服务器上无模型 API Key | ✅ 已核查 |

### 部署模式：单租户

本套部署**只服务一位所有者**。他人使用需自建一套（自己的 VPS / 域名 / 小程序 AppID），不共享中转。原因见 [设计需求 §17](../docs/小程序-设计需求.md)。

### 仍需注意

1. **令牌就是钥匙**。泄漏后改 `cordis.patch.yml` 两处 token + 重载，再到小程序更新。
2. **令牌明文经过 nginx 内存**，这是 TLS 终止的固有代价；服务器在你信任边界内。
3. **证书 2027-03-01 到期**，续期需手动加 DNS TXT。
4. 建议给 nginx 加固定出口 IP 白名单（若能确定手机出口）。

### 历史说明

- 早期曾用 frp 方案，后改为 SSH 反向隧道（少一个服务、少开一个端口）；`frps.toml` / `frpc.toml` 保留未用。

1. **令牌就是钥匙。** 泄漏后改 profile 里两处 token、重载，再到小程序更新。
2. **只放行两个前缀。** `enable-tls.sh` 生成的站点对 `/` 直接 404，避免把整个 GUI 暴露出去。
3. **隧道只绑 loopback。** 服务器 `GatewayPorts no`，外网无法直接连 15482。
4. **审批不会绕过。** 需要确认的回合返回 `input-required`，手机只提示回电脑。
5. **健康数据不出本机**，只经过你自己服务器的 TLS 隧道。

---

## 已知限制

- **单轮等待上限 120 秒**（`dsh-companion.waitMs`），超时返回 `timeout`，任务在桌面继续跑。
- **隧道随 DSH 会话生命周期**：当前由 DSH 后台任务承载；下次登录后由 Run 键独立拉起，就不受 DSH 重启影响。
- **计划任务被系统策略拒绝**，所以自启走的是注册表 Run 键，不是 Task Scheduler。
- **一次一条指标**，血压提交 `sbp+dbp`；无历史分页与趋势图。
- **无渲染验证**：本机没有微信开发者工具，WXML 的实际布局需要你在模拟器里看一眼。

---

## 文件

| 路径 | 作用 |
|---|---|
| `miniprogram/` | 小程序工程 |
| `plugin/index.js` | 桥插件：`/__companion/{ping,state,sessions,prompt,cancel}` |
| `deploy/start-tunnel.ps1` | 维持 SSH 反向隧道，断线自动重连 |
| `deploy/enable-tls.sh` | 服务器侧：签证书 + 切 HTTPS + 两个前缀反代 |
| `deploy/install-plugin.ps1` | 装插件、写令牌（幂等，先备份） |
| `deploy/upload-miniprogram.ps1` | 写 AppID + 自检 + 调 CLI 上传 |
| `tools/smoke-test.ps1` | 上线验收 |
| `tools/check.mjs` | 工程自检（结构 / JSON / JS / WXML） |
| `tools/test-extract.mjs` | 回复提取回归测试 |
| `tools/mock-server.mjs` | 本地假桌面 |
| `deploy/frps.toml` · `frpc.toml` · `install-vps.sh` | 备用：不想用 SSH 隧道时可改走 frp |
