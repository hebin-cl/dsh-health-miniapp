<#
.SYNOPSIS
  把 dsh-companion 装进 desktop profile，并写入两个令牌。

.DESCRIPTION
  1. 备份 package.json 与 cordis.patch.yml
  2. 在 node_modules 里建立指向 .\plugin 的目录联接
  3. 把 dsh-companion 加进 dependencies 和 dsh.profile.bundles
  4. 在 cordis.patch.yml 追加 dsh-health.remoteToken 与 dsh-companion.token

  幂等：重复执行不会重复追加。改完需要重启 DSH Desktop 生效。

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\install-plugin.ps1 -Token 'Tj3l...'
#>
param(
  [Parameter(Mandatory = $true)][string]$Token,
  [string]$ProfileDir = '',
  [string]$PluginDir = '.\plugin'
)

$ErrorActionPreference = 'Stop'

if ($Token.Length -lt 32) { throw "令牌至少 32 位，当前 $($Token.Length) 位。" }
if (-not $ProfileDir) { $ProfileDir = Join-Path $env:USERPROFILE '.dsh\profiles\desktop' }
if (-not (Test-Path $ProfileDir)) { throw "找不到 profile 目录：$ProfileDir" }
if (-not (Test-Path $PluginDir)) { throw "找不到插件目录：$PluginDir" }

$pkgPath = Join-Path $ProfileDir 'package.json'
$patchPath = Join-Path $ProfileDir 'cordis.patch.yml'
foreach ($required in @($pkgPath, $patchPath)) {
  if (-not (Test-Path $required)) { throw "缺少文件：$required" }
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Copy-Item $pkgPath "$pkgPath.bak-$stamp" -Force
Copy-Item $patchPath "$patchPath.bak-$stamp" -Force
Write-Host "已备份：package.json.bak-$stamp / cordis.patch.yml.bak-$stamp" -ForegroundColor DarkGray

$utf8 = New-Object System.Text.UTF8Encoding($false)

# ---------------------------------------------------------------- 1. 链接

$linkPath = Join-Path $ProfileDir 'node_modules\dsh-companion'
if (Test-Path $linkPath) {
  Write-Host "node_modules\dsh-companion 已存在，跳过联接" -ForegroundColor Yellow
} else {
  New-Item -ItemType Junction -Path $linkPath -Target $PluginDir | Out-Null
  Write-Host "已建立联接：node_modules\dsh-companion -> $PluginDir"
}

# ---------------------------------------------------------------- 2. package.json

$pkg = [System.IO.File]::ReadAllText($pkgPath, $utf8) | ConvertFrom-Json

if (-not $pkg.dependencies) {
  $pkg | Add-Member -NotePropertyName dependencies -NotePropertyValue ([pscustomobject]@{})
}
$dep = $pkg.dependencies.'dsh-companion'
if (-not $dep) {
  $pkg.dependencies | Add-Member -NotePropertyName 'dsh-companion' -NotePropertyValue 'link:G:/HMA/remote/plugin'
  Write-Host '已加入 dependencies'
} else {
  Write-Host "dependencies 已有：$dep" -ForegroundColor Yellow
}

if (-not $pkg.dsh) { throw 'package.json 里没有 dsh 字段，profile 结构异常。' }
$bundles = @($pkg.dsh.profile.bundles)
if ($bundles -notcontains 'dsh-companion') {
  $pkg.dsh.profile.bundles = @($bundles + 'dsh-companion')
  Write-Host '已加入 dsh.profile.bundles'
} else {
  Write-Host 'dsh.profile.bundles 已包含 dsh-companion' -ForegroundColor Yellow
}

$json = $pkg | ConvertTo-Json -Depth 30
[System.IO.File]::WriteAllText($pkgPath, $json, $utf8)
Write-Host 'package.json 已写回'

# ---------------------------------------------------------------- 3. cordis.patch.yml

$yaml = [System.IO.File]::ReadAllText($patchPath, $utf8)
$added = @()

if ($yaml -notmatch '(?m)^\s*-\s*id:\s*dsh-health\s*$') {
  $added += @(
    '',
    '# 手机端（小程序经反向隧道）用令牌代替浏览器 cookie',
    '- id: dsh-health',
    '  config:',
    "    remoteToken: '$Token'"
  )
}

if ($yaml -notmatch '(?m)^\s*-\s*id:\s*dsh-companion\s*$') {
  $added += @(
    '',
    '- id: dsh-companion',
    '  config:',
    "    token: '$Token'",
    "    defaultSessionId: ''",
    '    waitMs: 120000'
  )
}

if ($added.Count -eq 0) {
  Write-Host 'cordis.patch.yml 已配置过这两个 id，未改动' -ForegroundColor Yellow
} else {
  $next = $yaml.TrimEnd() + "`n" + ($added -join "`n") + "`n"
  [System.IO.File]::WriteAllText($patchPath, $next, $utf8)
  Write-Host "cordis.patch.yml 已追加 $($added.Count) 行"
}

Write-Host ''
Write-Host '完成。下一步：重启 DSH Desktop，然后验证：' -ForegroundColor Green
Write-Host "  curl -H 'x-companion-token: $Token' http://127.0.0.1:54482/__companion/ping"
