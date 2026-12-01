# 独立部署手册

把「桌面 DSH + 健康管理插件 + 微信小程序」整套装到你自己的机器上。

**全程约 60 分钟**，其中证书与备案是等待项。

> 单租户设计：**这一套只服务你自己**。不要把自己和小程序分享给多人共用同一个中转服务器——详见文末「为什么不建议多人共用一个」。

---

## 0. 它是怎么连起来的

```
手机小程序
   │  HTTPS（微信要求域名白名单，不能是 IP）
   ▼
你的域名 :443  ──  nginx（只放行两条路径，其余 404）
   │              认证：x-companion-token（在插件里校验）
   ▼
127.0.0.1:15482  ──  SSH 反向隧道（从你的桌面发起）
   ▼
127.0.0.1:54482  ──  DSH + 两个插件
                       ├─ dsh-companion   手机指令桥接
                       └─ dsh-health      健康数据 / 工具 / 面板
```

**关键点**：

- 服务器**不存健康数据**，只做 TLS 终止与转发；数据落在你的手机和你的电脑上
- 隧道由**桌面主动发起**，服务器不主动连你的电脑
- 服务器只监听 `127.0.0.1:15482`（`GatewayPorts no`），外网进不来

---

## 1. 准备清单

| 需要 | 说明 |
|---|---|
| 一台云服务器 | 1 核 2G 足够；Ubuntu 22.04 / Debian 12 |
| 一个域名 | 解析到服务器；**未备案的域名在微信里不能用作 request 域名** |
| 桌面 DSH | 已装好并能正常打开 |
| 微信小程序账号 | 个人主体即可注册；类目选「健康管理」 |
| 一个令牌 | 43 位随机串，下面第 3 步会教你生成 |

> 备案是硬门槛。小程序正式发布前必须完成；体验版可以先跑起来。

---

## 2. 服务器

```bash
# 传脚本上去
scp -r deploy ubuntu@<你的服务器IP>:~/dsh-deploy

# 在服务器上执行
ssh ubuntu@<你的服务器IP>
sudo apt update && sudo apt install -y nginx
sudo ~/dsh-deploy/install-vps-ssh.sh dsh.example.com you@example.com
```

脚本会自动完成：

1. 写入站点配置（只放行 `/__companion/` 与 `/api/dsh-health/`）
2. 装安全头（HSTS / X-Frame-Options / Referrer-Policy / nosniff）
3. 配限流（30 次/分钟，超限返回可读 JSON 而不是空白）
4. 申请证书（**DNS-01**，按提示去 DNS 加 TXT）
5. 收紧 SSH：只允许密钥登录、禁 root

> 为什么用 DNS-01：HTTP-01 常因 CDN 或多出口节点导致校验失败（Let's Encrypt 的校验节点可能连不到你的 nginx）。

**证书续期要手动**：DNS-01 manual 模式不能自动续。到期前重新执行一次 `certbot certonly --manual --preferred-challenges dns -d 你的域名`。

---

## 3. 桌面：装插件

### 3.1 生成令牌

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

得到形如 `<43 位随机串>` 的 43 位字符串。**这就是钥匙，别外传。**

### 3.2 装桥接插件（dsh-companion）

```powershell
cd <本仓库目录>
powershell -ExecutionPolicy Bypass -File .\deploy\install-plugin.ps1 -Token '<你的令牌>'
```

它会：备份 profile → 把插件链进 `node_modules` → 写入 `dsh.profile.bundles` → 在 `cordis.patch.yml` 追加 `dsh-companion.token`。

### 3.3 装健康管理插件

在 DSH 里打开「发现 / 插件市场」，搜「健康管理」安装；或命令行：

```powershell
dsh plugin add dsh-health-management
```

### 3.4 补两条配置

编辑 `%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml`：

```yaml
- id: dsh-health
  config:
    remoteToken: '<同一个令牌>'
    pairUrl: 'https://dsh.example.com'   # 你的域名，配对二维码会写进手机

- id: dsh-companion
  config:
    token: '<同一个令牌>'
    defaultSessionId: ''                 # 之后在面板里选
    waitMs: 120000
```

重启 DSH。

### 3.5 起隧道

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\start-tunnel.ps1
```

保持这个窗口开着。想开机自启，把这个脚本加到启动项（本仓库给的是最小实现，没有做服务化）。

---

## 4. 小程序

### 4.1 注册与配置

1. [mp.weixin.qq.com](https://mp.weixin.qq.com) 注册小程序，拿 **AppID**
2. 设置 → 基本设置 → 服务类目：**健康管理**
3. 开发 → 开发管理 → 开发设置 → **服务器域名** → request 合法域名填 `https://dsh.example.com`
4. 同一页 → **生成代码上传密钥**，下载 `.key` 文件，放到 `ci/upload.key`，并把本机 IP 加入白名单（或关闭白名单）

### 4.2 改三处

| 文件 | 改什么 |
|---|---|
| `miniprogram/project.config.json` | `appid` 换成你的 |
| `miniprogram/pages/legal/legal.js` | 公司名、联系邮箱换成你的（法律页必须真实） |
| `miniprogram/app.json` | 可选：改 tabBar 文案 |

### 4.3 上传

```powershell
cd ci
npm install            # 首次
node upload.cjs <AppID> <上传密钥路径> <版本号> <备注>
```

例：

```powershell
node upload.cjs wx1234567890abcdef .\upload.key 0.1.0 "首次上传"
```

> 上传失败提示 `invalid ip` → 去后台关掉「代码上传 IP 白名单」。
> 编译报 `Cannot find module 'tslib'` → 用 `miniprogram-ci@1.9.11`，脚本里已经锁了这个版本。

上传后到**版本管理 → 开发版本 → 选为体验版本**。

---

## 5. 配对

1. 桌面 DSH → 健康管理面板 → 右上角「⋯」→ **配对手机**
2. 手机打开小程序 → 我的 → **扫码连接** → 扫屏幕上那个码
3. 看到「已连接：https://你的域名」即成功

不想开面板时，也可以 `node tools/pair-qr.mjs https://你的域名` 生成二维码图片。

---

## 6. 验证清单

按顺序跑，全绿才算通：

```bash
# 1) 隧道在听
ss -tln | grep 15482

# 2) 未带令牌应 401
curl -s -o /dev/null -w '%{http_code}\n' https://dsh.example.com/__companion/ping

# 3) 带令牌应 200
curl -s -H 'x-companion-token: <令牌>' https://dsh.example.com/__companion/ping

# 4) 健康接口应 200
curl -s -o /dev/null -w '%{http_code}\n' -H 'x-companion-token: <令牌>' \
  https://dsh.example.com/api/dsh-health/overview

# 5) 其余路径应 404
curl -s -o /dev/null -w '%{http_code}\n' https://dsh.example.com/
```

小程序侧：记录一笔 → 顶部不出现「待同步」→ 桌面面板能看到这条记录。

---

## 7. 故障排查

| 现象 | 原因 | 处理 |
|---|---|---|
| 502「桌面 DSH 未连接」 | 隧道断了 | 重跑 `start-tunnel.ps1` |
| 401 | 令牌不一致 | 检查 `cordis.patch.yml` 两处 token 是否相同 |
| 503「请求过于频繁」 | 触发限流 | 等几秒；确认不是循环重试 |
| 证书报错 | TXT 没生效或过期 | `dig TXT _acme-challenge.你的域名`；必要时重签 |
| 小程序报「不在合法域名列表」 | 域名没加或不是 https | 后台「服务器域名」补上 |
| 扫码提示「不是本应用的配对码」 | 扫了别的码 | 用面板里那张 |

---

## 8. 安全与合规

**必须做的**

1. 令牌只存在 profile 里，**不要写进小程序代码、不要提交到仓库**
2. 配对二维码含令牌，等同钥匙：不截图外传
3. 换令牌 = 改两处 + 重载 + 重新配对
4. 隐私政策、用户协议、免责声明里的主体信息改成你自己的——法律页写别人的主体是无效的
5. 健康类内容**不做诊断、不推荐用药**。参考区间只做展示，结论交给医生

**已经替你做好了**

- TLS 1.2 + 1.3，强套件
- 安全头、限流、日志脱敏、请求体不落盘
- 只放行两条路径
- SSH 只允许密钥

**为什么不建议多人共用一个**

微信的 `服务器域名` 是 **AppID 级**的，用户在小程序里改不了目标地址。所以同一个 AppID 的所有用户，数据必然经过同一个中转——也就是中转所有者的服务器，而 TLS 终止后内容是明文。

想给朋友用，让他**自己按本文档部署一套**（自己的服务器、域名、AppID）。共用中转等于让所有人的健康数据对你的服务器可见。

---

## 9. 升级

| 组件 | 怎么升 |
|---|---|
| 健康管理插件 | 市场里点升级，或 `dsh plugin add dsh-health-management@latest` |
| 桥接插件 | `git pull` 后重跑 `install-plugin.ps1` |
| 小程序 | 改版本号重新 `upload.cjs`，再到后台设为体验版 |

---

## 附：脚本一览

| 脚本 | 作用 |
|---|---|
| `deploy/install-vps-ssh.sh` | 服务器：nginx + 证书 + SSH 加固（**当前方案**） |
| `deploy/install-vps.sh` | 服务器：frp 版本（备用，多数情况不需要） |
| `deploy/enable-tls.sh` | 单独签证书 |
| `deploy/install-plugin.ps1` | 桌面：装桥接插件并写令牌 |
| `deploy/start-tunnel.ps1` | 桌面：起 SSH 反向隧道 |
| `deploy/upload-miniprogram.ps1` | 小程序：上传封装 |
| `deploy/生成配对二维码.cmd` | 桌面：命令行出配对码 |
| `ci/upload.cjs` | 小程序：直接调 miniprogram-ci |
| `ci/add-domain.cjs` | 小程序：自动加服务器域名 |
| `tools/pair-qr.mjs` | 生成配对二维码 PNG |
| `tools/check.mjs` | 小程序源码自检（结构/JSON/WXML） |
| `tools/mock-server.mjs` | 本地假后端，联调小程序用 |
