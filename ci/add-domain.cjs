/**
 * 用小程序接口把域名加进 request 合法域名，不覆盖已有配置。
 *
 *   node add-domain.mjs <appid> <appSecret> <domain> [action]
 *
 * action: add（默认）| delete | set
 *   add    —— 只追加，不动已有域名（安全）
 *   set    —— 覆盖整份配置（慎用）
 */

const https = require('node:https')

const [appid, secret, domain, action = 'add'] = process.argv.slice(2)

if (!appid || !secret || !domain) {
  console.error('用法: node add-domain.mjs <appid> <appSecret> <domain> [add|delete|set]')
  process.exit(2)
}

function request(method, host, path, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null
    const req = https.request(
      {
        host,
        path,
        method,
        headers: payload
          ? { 'content-type': 'application/json', 'content-length': payload.length }
          : {},
      },
      (res) => {
        let data = ''
        res.on('data', (chunk) => (data += chunk))
        res.on('end', () => {
          try {
            resolve(JSON.parse(data))
          } catch {
            reject(new Error(`返回不是 JSON: ${data.slice(0, 300)}`))
          }
        })
      },
    )
    req.on('error', reject)
    req.setTimeout(20000, () => {
      req.destroy()
      reject(new Error('请求超时'))
    })
    if (payload) req.write(payload)
    req.end()
  })
}

async function main() {
  const tokenUrl = `/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(appid)}&secret=${encodeURIComponent(secret)}`
  const token = await request('GET', 'api.weixin.qq.com', tokenUrl)
  if (!token.access_token) {
    console.error('获取 access_token 失败:', JSON.stringify(token))
    process.exit(1)
  }
  console.log('access_token 已获取')

  const result = await request('POST', 'api.weixin.qq.com', `/wxa/modify_domain?access_token=${token.access_token}`, {
    action,
    requestdomain: [domain],
  })
  console.log('域名接口返回:', JSON.stringify(result, null, 2))
  if (result.errcode && result.errcode !== 0) {
    console.error('失败，常见原因：域名未备案 / 已有域名数量超限 / 账号无权限')
    process.exit(1)
  }
  console.log(`完成：${domain} 已${action === 'add' ? '追加' : action === 'delete' ? '删除' : '覆盖'}到 request 合法域名`)
}

main().catch((error) => {
  console.error('异常:', error.message)
  process.exit(1)
})
