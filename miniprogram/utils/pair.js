/**
 * 配对载荷解析。
 *
 * 桌面用 pair-qr.mjs 生成二维码，内容形如：
 *   dshpair://v1?u=https%3A%2F%2Fdsh.example.com&t=<token>&s=<session>
 *
 * 手机扫到后解析成配置，用户全程不用输入。
 */

const SCHEME = 'dshpair://'

function parsePairPayload(raw) {
  const text = String(raw || '').trim()
  if (!text) return { ok: false, error: '没有读到内容' }
  if (text.indexOf(SCHEME) !== 0) {
    return { ok: false, error: '不是本应用的配对码' }
  }

  // 用 URL 解析会丢掉自定义协议，手动拆
  const queryIndex = text.indexOf('?')
  if (queryIndex < 0) return { ok: false, error: '配对码缺少参数' }

  const params = {}
  text
    .slice(queryIndex + 1)
    .split('&')
    .forEach((pair) => {
      const eq = pair.indexOf('=')
      if (eq <= 0) return
      params[pair.slice(0, eq)] = decodeURIComponent(pair.slice(eq + 1))
    })

  const baseUrl = params.u
  const token = params.t
  const sessionId = params.s || ''

  if (!baseUrl || !/^https:\/\//i.test(baseUrl)) {
    return { ok: false, error: '配对码里的服务器地址无效' }
  }
  if (!token || token.length < 32) {
    return { ok: false, error: '配对码里的令牌无效' }
  }

  return { ok: true, baseUrl: baseUrl.replace(/\/+$/, ''), token, sessionId }
}

module.exports = { parsePairPayload }
