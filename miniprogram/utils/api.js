/**
 * 与桌面 companion 通信的唯一出口。
 *
 * 鉴权只用 `x-companion-token`：小程序没有 cookie 罐，DSH 的浏览器会话
 * 是 Host 绑定的签名 cookie，无法跨过来。所有网络错误都在这里归一化成
 * 一个带可读中文的 Error，页面只负责展示。
 */

function getConfig() {
  const app = getApp()
  return {
    baseUrl: app.globalData.baseUrl || '',
    token: app.globalData.token || '',
  }
}

function normalizeBase(value) {
  let base = String(value || '').trim()
  if (base === '') return ''
  if (!/^https?:\/\//i.test(base)) base = `https://${base}`
  return base.replace(/\/+$/, '')
}

function rawRequest(baseUrl, token, path, options) {
  const { method = 'GET', data, timeout = 20000 } = options || {}
  return new Promise((resolve, reject) => {
    wx.request({
      url: normalizeBase(baseUrl) + path,
      method,
      data,
      timeout,
      header: {
        'content-type': 'application/json',
        'x-companion-token': token,
      },
      success(res) {
        resolve(res)
      },
      fail(err) {
        reject(new Error(describeNetworkError(err)))
      },
    })
  })
}

function describeNetworkError(err) {
  const message = err && err.errMsg ? String(err.errMsg) : ''
  if (/timeout/i.test(message)) return '请求超时，检查桌面 frpc 是否在线'
  if (/domain list/i.test(message)) return '域名不在小程序的合法域名里'
  if (/SSL|TLS|certificate/i.test(message)) return '证书校验失败，检查 HTTPS 证书'
  return message || '网络请求失败'
}

function unwrap(res) {
  if (res.statusCode === 401) {
    throw new Error('令牌不对，或桌面端没配 remoteToken')
  }
  const body = res.data
  if (res.statusCode >= 400) {
    const detail = body && body.error ? body.error : `HTTP ${res.statusCode}`
    throw new Error(detail)
  }
  return body
}

function call(path, options) {
  const { baseUrl, token } = getConfig()
  if (!baseUrl || token.length < 32) {
    return Promise.reject(new Error('还没配置服务器和令牌'))
  }
  return rawRequest(baseUrl, token, path, options).then(unwrap)
}

// ------------------------------------------------------------------ companion

function ping() {
  return call('/__companion/ping', { timeout: 8000 })
}

function sessions() {
  return call('/__companion/sessions', { timeout: 15000 })
}

function prompt(text, sessionId) {
  return call('/__companion/prompt', {
    method: 'POST',
    data: { text, sessionId: sessionId || undefined },
    // 桌面端默认等 120 秒，这里留出网络余量。
    timeout: 180000,
  })
}

function state(sessionId) {
  return call(`/__companion/state?sessionId=${encodeURIComponent(sessionId)}`, { timeout: 15000 })
}

function cancel(sessionId) {
  return call('/__companion/cancel', {
    method: 'POST',
    data: { sessionId: sessionId || undefined },
    timeout: 15000,
  })
}

// --------------------------------------------------------------------- health

function overview(member) {
  const query = member ? `?member=${encodeURIComponent(member)}` : ''
  return call(`/api/dsh-health/overview${query}`, { timeout: 20000 })
}

function record(member, values, context, measuredAt) {
  const args = { member, values, context }
  if (measuredAt) args.measuredAt = measuredAt
  return call('/api/dsh-health/action', {
    method: 'POST',
    data: { action: 'record', args },
    timeout: 20000,
  })
}

module.exports = {
  normalizeBase,
  ping,
  sessions,
  prompt,
  state,
  cancel,
  overview,
  record,
}
