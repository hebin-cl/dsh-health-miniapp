/**
 * 本地假桌面 —— 没有 VPS、没有 DSH 也能把小程序 UI 跑通。
 *
 *   node tools/mock-server.mjs
 *   然后在开发者工具里把「服务器地址」填 http://127.0.0.1:8787
 *   并在详情 → 本地设置里勾上「不校验合法域名」
 *
 * 它只实现小程序用到的几个接口，行为与真实 companion 的契约一致：
 *   GET  /__companion/ping
 *   GET  /__companion/sessions
 *   POST /__companion/prompt
 *   GET  /__companion/state
 *   POST /__companion/cancel
 *   GET  /api/dsh-health/overview
 *   POST /api/dsh-health/action
 *
 * 数据只在内存里，重启即清空。这个文件不要部署到线上。
 */

import { createServer } from 'node:http'

const PORT = Number(process.env.PORT || 8787)
const TOKEN = process.env.MOCK_TOKEN || 'dev-token-please-replace-32-characters'

const members = [
  { id: 'm-self', name: '我', sex: 'male', relation: 'self' },
  { id: 'm-mom', name: '妈妈', sex: 'female', relation: 'mother' },
]

/** @type {Array<{id:string,memberId:string,memberName:string,values:Record<string,number>,context:string,measuredAt:string}>} */
const records = []

const METRIC_NAMES = {
  sbp: { name: '收缩压', unit: 'mmHg', band: [90, 139] },
  dbp: { name: '舒张压', unit: 'mmHg', band: [60, 89] },
  weight: { name: '体重', unit: 'kg', band: null },
  fpg: { name: '空腹血糖', unit: 'mmol/L', band: [3.9, 6.1] },
  ppg: { name: '餐后2小时血糖', unit: 'mmol/L', band: [3.9, 7.8] },
  hr: { name: '心率', unit: 'bpm', band: [60, 100] },
  waist: { name: '腰围', unit: 'cm', band: null },
  bodyfat: { name: '体脂率', unit: '%', band: null },
  sleep: { name: '睡眠时长', unit: '小时', band: null },
  water: { name: '饮水量', unit: 'ml', band: null },
  training: { name: '力量训练时长', unit: '分钟', band: null },
  activity: { name: '中等强度活动', unit: '分钟', band: null },
  sugary: { name: '含糖饮料', unit: '份', band: null },
}

function now() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function latestFor(memberId) {
  const owned = records.filter((record) => record.memberId === memberId)
  const out = []
  for (const [code, meta] of Object.entries(METRIC_NAMES)) {
    const hit = owned.filter((record) => typeof record.values[code] === 'number').pop()
    if (!hit) continue
    const value = hit.values[code]
    let status = 'unknown'
    if (meta.band) {
      if (value > meta.band[1]) status = 'high'
      else if (value < meta.band[0]) status = 'low'
      else status = 'ok'
    }
    out.push({
      code,
      name: meta.name,
      unit: meta.unit,
      value,
      display: String(value),
      measuredAt: hit.measuredAt,
      context: hit.context,
      status,
      band: meta.band ? { min: meta.band[0], max: meta.band[1] } : {},
    })
  }
  return out
}

function json(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

function authorized(req) {
  return req.headers['x-companion-token'] === TOKEN
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw) return resolve({})
      try {
        resolve(JSON.parse(raw))
      } catch {
        resolve(null)
      }
    })
  })
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`)
  const path = url.pathname

  if (path === '/' || path === '/healthz') {
    return json(res, 200, { ok: true, mock: true })
  }
  if (!authorized(req)) {
    return json(res, 401, { ok: false, error: '未授权。' })
  }

  // ---------------------------------------------------------- companion

  if (path === '/__companion/ping' && req.method === 'GET') {
    return json(res, 200, {
      ok: true,
      name: 'dsh-companion-mock',
      version: '0.1.0-mock',
      now: Date.now(),
      hasDefaultSession: true,
    })
  }

  if (path === '/__companion/sessions' && req.method === 'GET') {
    return json(res, 200, {
      ok: true,
      items: [
        { sessionId: 'session-11111111-2222-3333-4444-555555555555', updatedAt: Date.now(), running: false, blank: false, cwd: 'G:\\HMA' },
        { sessionId: 'session-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', updatedAt: Date.now() - 3600_000, running: false, blank: true, cwd: 'G:\\HMA' },
      ],
    })
  }

  if (path === '/__companion/state' && req.method === 'GET') {
    return json(res, 200, {
      ok: true,
      sessionId: url.searchParams.get('sessionId') || 'session-mock',
      state: { cursor: records.length, active: false, running: false, queue: [], pendingInput: [] },
    })
  }

  if (path === '/__companion/prompt' && req.method === 'POST') {
    const body = (await readBody(req)) || {}
    const text = String(body.text || '')
    if (!text.trim()) return json(res, 400, { ok: false, error: '指令为空。' })
    const delay = Number(process.env.MOCK_DELAY_MS || 1500)
    await new Promise((resolve) => setTimeout(resolve, delay))
    return json(res, 200, {
      ok: true,
      sessionId: body.sessionId || 'session-mock',
      reason: 'idle',
      pendingInput: [],
      running: false,
      messages: 1,
      reply: `（模拟桌面回复）收到指令：\n\n${text.slice(0, 200)}\n\n真实环境里这里是桌面上 Agent 的输出。`,
    })
  }

  if (path === '/__companion/cancel' && req.method === 'POST') {
    return json(res, 200, { ok: true, result: { accepted: true } })
  }

  // -------------------------------------------------------------- health

  if (path === '/api/dsh-health/overview' && req.method === 'GET') {
    const memberRef = url.searchParams.get('member')
    const member = members.find((item) => item.id === memberRef || item.name === memberRef) || members[0]
    return json(res, 200, {
      ok: true,
      members,
      member,
      latest: latestFor(member.id),
      disclaimer: '本工具仅用于记录和展示你自行测量的健康数据，不构成诊断或治疗建议。',
    })
  }

  if (path === '/api/dsh-health/action' && req.method === 'POST') {
    const body = (await readBody(req)) || {}
    if (body.action !== 'record') {
      return json(res, 200, { ok: false, error: `mock 未实现 ${body.action}` })
    }
    const args = body.args || {}
    const member = members.find((item) => item.id === args.member || item.name === args.member)
    if (!member) return json(res, 200, { ok: false, error: '成员不存在。' })
    if (!args.values || typeof args.values !== 'object') {
      return json(res, 200, { ok: false, error: '缺少 values。' })
    }
    for (const [code, value] of Object.entries(args.values)) {
      if (!(code in METRIC_NAMES)) return json(res, 200, { ok: false, error: `未知指标 ${code}` })
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return json(res, 200, { ok: false, error: `${code} 不是有效数字` })
      }
    }
    const record = {
      id: `r-${Date.now()}`,
      memberId: member.id,
      memberName: member.name,
      values: args.values,
      context: args.context || 'random',
      measuredAt: args.measuredAt || now(),
    }
    records.push(record)
    return json(res, 200, { ok: true, record })
  }

  return json(res, 404, { ok: false, error: `mock 不处理 ${req.method} ${path}` })
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`mock desktop 已启动: http://127.0.0.1:${PORT}`)
  console.log(`令牌: ${TOKEN}`)
  console.log('在开发者工具里勾选「不校验合法域名」后即可使用。')
})
