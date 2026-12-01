<#
.SYNOPSIS
  把小程序的工程上传为「体验版」。需要已安装微信开发者工具并登录。

.DESCRIPTION
  上传必须由开发者工具完成：它持有你的登录态，脚本只是替你改 AppID、
  跑一遍自检、再调用官方 CLI。扫码登录仍需你本人在场。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\upload-miniprogram.ps1 -AppId wx1234567890abcdef -Version 0.1.0 -Desc "首个可体验版本"

.NOTES
  Windows 默认的执行策略会拦住 .ps1，用上面的 -ExecutionPolicy Bypass 即可，
  不要为此永久降低系统安全设置。
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$AppId,

  [string]$Version = '0.1.0',

  [string]$Desc = '体验版',

  [string]$ProjectDir = '',

  [string]$CliPath = ''
)

$ErrorActionPreference = 'Stop'

# $PSScriptRoot 在参数默认值求值时可能为空（-File 启动方式），所以放到这里算。
if (-not $ProjectDir) { $ProjectDir = Join-Path $PSScriptRoot '..\miniprogram' }
$ProjectDir = (Resolve-Path $ProjectDir).Path

# ---------------------------------------------------------------- 0. 参数

if ($AppId -notmatch '^wx[0-9a-f]{16}$') {
  throw "AppID 格式不对，应为 wx + 16 位十六进制，例如 wx1234567890abcdef。收到：$AppId"
}
if ($Version -notmatch '^\d+\.\d+\.\d+$') {
  throw "版本号应为 x.y.z，收到：$Version"
}

# ---------------------------------------------------------------- 1. 找 CLI

function Find-DevToolsCli {
  param([string]$Hint)
  $candidates = @()
  if ($Hint) { $candidates += $Hint }
  $candidates += @(
    "C:\Program Files (x86)\Tencent\微信web开发者工具\cli.bat",
    "C:\Program Files\Tencent\微信web开发者工具\cli.bat",
    "$env:LOCALAPPDATA\Programs\微信web开发者工具\cli.bat",
    "D:\Program Files\Tencent\微信web开发者工具\cli.bat"
  )
  foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path $candidate)) { return $candidate }
  }
  return $null
}

$cli = Find-DevToolsCli -Hint $CliPath
if (-not $cli) {
  Write-Host ''
  Write-Host '没找到微信开发者工具的命令行。' -ForegroundColor Yellow
  Write-Host '1) 安装：https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html'
  Write-Host '2) 打开工具，用你的小程序账号扫码登录'
  Write-Host '3) 设置 → 安全设置 → 打开「服务端口」'
  Write-Host '4) 重跑本脚本，或用 -CliPath 指定 cli.bat 的完整路径'
  throw '缺少微信开发者工具'
}

Write-Host "使用 CLI: $cli"

# ---------------------------------------------------------------- 2. 写 AppID

$configPath = Join-Path $ProjectDir 'project.config.json'
if (-not (Test-Path $configPath)) { throw "找不到 $configPath" }

$raw = [System.IO.File]::ReadAllText($configPath)
# 只替换 appid 一处，保留原文件的排版和中文，避免整份 JSON 被重写。
$pattern = '("appid"\s*:\s*")[^"]*(")'
if ($raw -notmatch $pattern) { throw "project.config.json 里没有 appid 字段。" }
$patched = [regex]::Replace($raw, $pattern, {
  param($match)
  $match.Groups[1].Value + $AppId + $match.Groups[2].Value
})
if ($patched -eq $raw) {
  Write-Host "AppID 未变化，跳过写入。"
} else {
  [System.IO.File]::WriteAllText($configPath, $patched, (New-Object System.Text.UTF8Encoding($false)))
  Write-Host "已写入 AppID: $AppId"
}

# ---------------------------------------------------------------- 3. 自检

$node = $null
$nodeCandidates = @(
  'node',
  "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
)
foreach ($candidate in $nodeCandidates) {
  $found = Get-Command $candidate -ErrorAction SilentlyContinue
  if ($found) { $node = $found.Source; break }
}
if (-not $node -and (Test-Path $nodeCandidates[1])) { $node = $nodeCandidates[1] }

if ($node) {
  Write-Host "自检中（$node）…"
  Push-Location $ProjectDir
  try {
    & $node (Join-Path $PSScriptRoot '..\tools\check.mjs')
    if ($LASTEXITCODE -ne 0) { throw '自检未通过，先修问题再上传。' }
  } finally {
    Pop-Location
  }
} else {
  Write-Host '没找到 node，跳过自检。' -ForegroundColor Yellow
}

# ---------------------------------------------------------------- 4. 上传

Write-Host "上传 $Version …（如果工具没登录，会弹出二维码）"
& $cli upload --project $ProjectDir -v $Version -d $Desc
if ($LASTEXITCODE -ne 0) {
  throw "上传失败，退出码 $LASTEXITCODE。常见原因：未登录、服务端口未开、AppID 无权限。"
}

Write-Host ''
Write-Host "完成。去小程序后台 → 版本管理，把 $Version 设为体验版。" -ForegroundColor Green
