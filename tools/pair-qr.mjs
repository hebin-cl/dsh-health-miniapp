/**
 * 生成配对二维码：桌面屏幕上显示，手机扫一下就连上，全程不用输入。
 *
 *   node pair-qr.mjs [baseUrl]
 *
 * 二维码内容：dshpair://v1?u=<服务器>&t=<令牌>&s=<默认会话>
 * 令牌从桌面 profile 的 cordis.patch.yml 读取，不会写到任何网络请求里。
 */

import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { execFile } from 'node:child_process'

const require = createRequire(import.meta.url)
const QRCode = require('./qr/node_modules/qrcode')

const HOME = process.env.USERPROFILE || process.env.HOME
const PATCH = join(HOME, '.dsh', 'profiles', 'desktop', 'cordis.patch.yml')
const OUT_DIR = join(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '.shots')
const OUT = join(OUT_DIR, 'pair-qr.png')

function readToken() {
  if (!existsSync(PATCH)) throw new Error(`找不到 profile 配置：${PATCH}`)
  const text = readFileSync(PATCH, 'utf8')
  // 取 dsh-companion 段的 token
  const block = text.split(/- id:\s*dsh-companion/)[1]
  if (!block) throw new Error('cordis.patch.yml 里没有 dsh-companion 段')
  const token = (block.match(/token:\s*'([^']+)'/) || [])[1]
  const session = (block.match(/defaultSessionId:\s*'([^']*)'/) || [])[1] || ''
  if (!token || token.length < 32) throw new Error('读到的 token 无效')
  return { token, session }
}

async function main() {
  const baseUrl = process.argv[2] || 'https://dsh.example.com'
  const { token, session } = readToken()

  const params = [`u=${encodeURIComponent(baseUrl)}`, `t=${token}`]
  if (session) params.push(`s=${session}`)
  const payload = `dshpair://v1?${params.join('&')}`

  if (!existsSync(OUT_DIR)) mkdirSync(OUT_DIR, { recursive: true })
  await QRCode.toFile(OUT, payload, {
    width: 720,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#0B0D12', light: '#FFFFFF' },
  })

  console.log('配对二维码已生成：' + OUT)
  console.log('  服务器：' + baseUrl)
  console.log('  令牌：' + token.slice(0, 6) + '…' + token.slice(-4) + `（${token.length} 位）`)
  console.log('  会话：' + (session || '(未设置)'))
  console.log('')
  console.log('打开小程序 → 设置 → 扫码连接，扫这个二维码即可。')
  console.log('注意：二维码里含令牌，不要截图外传。')

  // 打开图片
  execFile('cmd', ['/c', 'start', '', OUT], () => {})
}

main().catch((error) => {
  console.error('生成失败：' + error.message)
  process.exit(1)
})
