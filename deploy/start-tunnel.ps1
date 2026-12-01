<#
.SYNOPSIS
  保持一条到 VPS 的 SSH 反向隧道：服务器 127.0.0.1:15482 -> 本机 54482。

.DESCRIPTION
  比 frp 少一个服务、少一个防火墙端口：复用已开放的 22 端口，
  且服务器默认 GatewayPorts=no，回连端口只绑 127.0.0.1，外网碰不到。

  断线自动重连。Ctrl+C 结束。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\deploy\start-tunnel.ps1
#>
param(
  [string]$Server = 'ubuntu@124.221.191.70',
  [string]$KeyPath = "$env:USERPROFILE\.ssh\ziyan_deploy_ed25519",
  [int]$RemotePort = 15482,
  [int]$LocalPort = 54482,
  [int]$RetrySeconds = 5
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path $KeyPath)) { throw "找不到密钥：$KeyPath" }

Write-Host "隧道目标：$Server 的 127.0.0.1:$RemotePort -> 本机 127.0.0.1:$LocalPort" -ForegroundColor Cyan

$attempt = 0
while ($true) {
  $attempt++
  Write-Host "[$(Get-Date -Format 'HH:mm:ss')] 第 $attempt 次连接…" -ForegroundColor DarkGray

  # -N 不执行远端命令；ExitOnForwardFailure 保证端口冲突时立即报错而不是假装成功
  & ssh -N `
    -i $KeyPath `
    -o BatchMode=yes `
    -o ExitOnForwardFailure=yes `
    -o ServerAliveInterval=30 `
    -o ServerAliveCountMax=3 `
    -o ConnectTimeout=15 `
    -R "${RemotePort}:127.0.0.1:${LocalPort}" `
    $Server

  $code = $LASTEXITCODE
  Write-Host "[$(Get-Date -Format 'HH:mm:ss')] ssh 退出，码 $code；${RetrySeconds}s 后重连" -ForegroundColor Yellow
  Start-Sleep -Seconds $RetrySeconds
}
