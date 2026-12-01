/**
 * dsh-companion — the narrow bridge between a paired phone client and this
 * desktop Harness.
 *
 * Why a plugin and not a separate service: submitting a prompt to a live (or
 * resumed) Session is an in-process operation (`ctx.sessionController`). A
 * sidecar process would have to re-authenticate against the loopback HTTP API
 * and re-implement the Typert wire contract; running inside the Host keeps one
 * code path with the desktop GUI.
 *
 * Exposure model:
 *   - Routes live under `/__companion/*` on the existing Host web server, so
 *     the desktop never opens a second port. A reverse tunnel (frp) maps the
 *     loopback listener outward and terminates TLS on the VPS.
 *   - Every route requires `x-companion-token`. No cookie, no WebSocket, no
 *     browser session: a mini program cannot carry DSH's cookie jar.
 *   - Only four operations exist. There is no generic "call any tool" and no
 *     filesystem or shell surface. Everything else stays on the desktop.
 *
 * The agent still runs with the desktop's own permission policy. When a turn
 * needs an approval or a question it returns `input-required` instead of
 * silently waiting; the phone shows "去桌面确认".
 */

import { timingSafeEqual } from 'node:crypto'

export const name = 'dsh-companion'
export const inject = ['webServer', 'sessionController']

const VERSION = '0.1.1'
const PREFIX = '/__companion'
const TOKEN_HEADER = 'x-companion-token'
const MIN_TOKEN_LENGTH = 32

export function apply(ctx, config) {
  const token = typeof config?.token === 'string' ? config.token.trim() : ''
  if (token.length < MIN_TOKEN_LENGTH) {
    ctx.logger?.warn?.(
      `[dsh-companion] token 缺失或短于 ${MIN_TOKEN_LENGTH} 位，插件不注册任何路由。`,
    )
    return
  }

  const defaultSessionId = typeof config?.defaultSessionId === 'string' ? config.defaultSessionId.trim() : ''
  const waitMs = clampInt(config?.waitMs, 5_000, 600_000, 120_000)
  const maxBodyBytes = clampInt(config?.maxBodyBytes, 1_024, 256 * 1_024, 64 * 1_024)

  // ---------------------------------------------------------------- helpers

  function authorized(request) {
    const raw = headerValue(request, TOKEN_HEADER)
    if (typeof raw !== 'string' || raw.length !== token.length) return false
    try {
      return timingSafeEqual(Buffer.from(raw, 'utf8'), Buffer.from(token, 'utf8'))
    } catch {
      return false
    }
  }

  function guard(request) {
    return authorized(request) ? undefined : jsonResponse(401, { ok: false, error: '未授权。' })
  }

  function guardNode(req, res) {
    if (authorized(req)) return false
    sendJson(res, 401, { ok: false, error: '未授权。' })
    return true
  }

  async function runPrompt(sessionId, text) {
    const signal = AbortSignal.timeout(waitMs + 30_000)
    const before = await ctx.sessionController.state({ sessionId }, signal)
    const afterSeq = Number.isFinite(before?.cursor) ? before.cursor : 0

    await ctx.sessionController.prompt(
      {
        requestId: `companion-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text }],
      },
      signal,
    )

    const deadline = Date.now() + waitMs
    let last
    let idleWithoutOutput = 0
    while (Date.now() < deadline) {
      const remaining = Math.max(1_000, deadline - Date.now())
      last = await ctx.sessionController.wait(
        { sessionId, afterSeq, timeoutMs: Math.min(remaining, 60_000), maxMessages: 60 },
        signal,
      )
      if (last?.reason === 'input-required') break
      const records = Array.isArray(last?.output?.records) ? last.output.records : []
      if (last?.reason === 'idle' && records.length > 0) break
      if (last?.reason === 'timeout' && !last?.state?.running) break
      // `prompt` can be admitted a beat before the turn starts; an immediate
      // `idle` with no output means "not started yet", not "finished".
      idleWithoutOutput += last?.reason === 'idle' ? 1 : 0
      if (idleWithoutOutput >= 3) break
      await sleep(300)
    }

    const records = Array.isArray(last?.output?.records) ? last.output.records : []
    return {
      ok: true,
      sessionId,
      reason: last?.reason ?? 'timeout',
      pendingInput: Array.isArray(last?.state?.pendingInput) ? last.state.pendingInput : [],
      running: Boolean(last?.state?.running),
      reply: extractReply(records),
      messages: records.length,
    }
  }

  // ---------------------------------------------------------------- routes

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: `${PREFIX}/ping`,
      resource: async (request) => {
        const denied = guard(request)
        if (denied) return denied
        return jsonResponse(200, {
          ok: true,
          name,
          version: VERSION,
          now: Date.now(),
          hasDefaultSession: Boolean(defaultSessionId),
        })
      },
    }),
  )

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: `${PREFIX}/state`,
      resource: async (request) => {
        const denied = guard(request)
        if (denied) return denied
        const url = new URL(request.url, 'http://localhost')
        const sessionId = url.searchParams.get('sessionId') || defaultSessionId
        if (!sessionId) return jsonResponse(400, { ok: false, error: '缺少 sessionId。' })
        try {
          const state = await ctx.sessionController.state({ sessionId }, AbortSignal.timeout(15_000))
          return jsonResponse(200, { ok: true, sessionId, state })
        } catch (error) {
          return jsonResponse(502, { ok: false, error: describe(error) })
        }
      },
    }),
  )

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: `${PREFIX}/sessions`,
      resource: async (request) => {
        const denied = guard(request)
        if (denied) return denied
        try {
          const result = await ctx.sessionController.list({}, AbortSignal.timeout(30_000))
          const items = (result?.items ?? []).slice(0, 40).map((item) => ({
            sessionId: item.sessionId,
            updatedAt: item.updatedAt,
            running: item.running,
            blank: item.blank,
            cwd: item.cwd ?? null,
          }))
          return jsonResponse(200, { ok: true, items })
        } catch (error) {
          return jsonResponse(502, { ok: false, error: describe(error) })
        }
      },
    }),
  )

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: `${PREFIX}/prompt`,
      handler: async (req, res) => {
        if (guardNode(req, res)) return
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: '只接受 POST。' })
          return
        }
        let body
        try {
          body = await readJson(req, maxBodyBytes)
        } catch (error) {
          sendJson(res, error?.status ?? 400, { ok: false, error: describe(error) })
          return
        }
        const text = typeof body?.text === 'string' ? body.text.trim() : ''
        if (!text) {
          sendJson(res, 400, { ok: false, error: '指令为空。' })
          return
        }
        if (text.length > 8_000) {
          sendJson(res, 413, { ok: false, error: '指令过长（上限 8000 字）。' })
          return
        }
        const sessionId = typeof body?.sessionId === 'string' && body.sessionId.trim()
          ? body.sessionId.trim()
          : defaultSessionId
        if (!sessionId) {
          sendJson(res, 400, { ok: false, error: '未配置默认会话，请在设置里填写 sessionId。' })
          return
        }
        try {
          sendJson(res, 200, await runPrompt(sessionId, text))
        } catch (error) {
          sendJson(res, 502, { ok: false, error: describe(error) })
        }
      },
    }),
  )

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: `${PREFIX}/cancel`,
      handler: async (req, res) => {
        if (guardNode(req, res)) return
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: '只接受 POST。' })
          return
        }
        let body
        try {
          body = await readJson(req, maxBodyBytes)
        } catch (error) {
          sendJson(res, error?.status ?? 400, { ok: false, error: describe(error) })
          return
        }
        const sessionId = typeof body?.sessionId === 'string' && body.sessionId.trim()
          ? body.sessionId.trim()
          : defaultSessionId
        if (!sessionId) {
          sendJson(res, 400, { ok: false, error: '缺少 sessionId。' })
          return
        }
        try {
          sendJson(res, 200, { ok: true, result: ctx.sessionController.cancel({ sessionId }) })
        } catch (error) {
          sendJson(res, 502, { ok: false, error: describe(error) })
        }
      },
    }),
  )

  ctx.logger?.info?.(`[dsh-companion] v${VERSION} 已挂载于 ${PREFIX}/*`)
}

// ------------------------------------------------------------------ utilities

function headerValue(request, name) {
  const headers = request?.headers
  if (!headers) return undefined
  if (typeof headers.get === 'function') return headers.get(name) ?? undefined
  const value = headers[name]
  return Array.isArray(value) ? value[0] : value
}

function jsonResponse(status, value) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(Object.assign(new Error('请求体过大。'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (raw.trim() === '') {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(raw))
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON。'), { status: 400 }))
      }
    })
    req.on('error', reject)
  })
}

function clampInt(value, min, max, fallback) {
  if (!Number.isFinite(value)) return fallback
  return Math.min(Math.max(Math.trunc(value), min), max)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function describe(error) {
  if (!error) return 'unknown error'
  if (typeof error === 'string') return error
  const code = typeof error?.code === 'string' ? error.code : ''
  const message = typeof error?.message === 'string' ? error.message : String(error)
  return code ? `${code}: ${message}` : message
}

/**
 * Pull the committed assistant text out of `sessionController.wait()` records.
 *
 * `SessionHistoryRecord` is `{ type: 'event', event: SessionWireEvent }`, but the
 * wire `data` shape belongs to the Session package and carries more than one
 * representation of the same content (for example `content` blocks plus a
 * convenience `text`). Concatenating everything therefore duplicates the answer,
 * so pick the single longest known representation and only fall back to a deep
 * scan when none is present.
 */
export function extractReply(records) {
  const parts = []
  for (const record of records ?? []) {
    const event = record?.event
    if (!event || event.type !== 'assistant/message') continue
    const text = bestTextFromMessage(event.data)
    if (text) parts.push(text)
  }
  return dedupeAdjacent(parts).join('\n\n').trim()
}

function bestTextFromMessage(data) {
  if (!data || typeof data !== 'object') return ''
  const candidates = []
  const push = (value) => {
    if (typeof value === 'string' && value.trim() !== '') candidates.push(value.trim())
  }

  if (Array.isArray(data.content)) push(blocksToText(data.content))
  if (data.message && Array.isArray(data.message.content)) push(blocksToText(data.message.content))
  if (Array.isArray(data.blocks)) push(blocksToText(data.blocks))
  if (typeof data.text === 'string') push(data.text)

  if (candidates.length === 0) return collectText(data).trim()
  return candidates.sort((a, b) => b.length - a.length)[0]
}

function blocksToText(blocks) {
  if (!Array.isArray(blocks)) return ''
  const out = []
  for (const block of blocks) {
    if (block && block.type === 'text' && typeof block.text === 'string') out.push(block.text)
  }
  return out.join('\n')
}

function dedupeAdjacent(parts) {
  const out = []
  for (const part of parts) {
    if (out.length > 0 && out[out.length - 1] === part) continue
    out.push(part)
  }
  return out
}

/** Last-resort walker for an unknown payload shape; keeps `{ type: 'text' }` blocks only. */
function collectText(value, depth = 0) {
  if (value === null || value === undefined || depth > 10) return ''
  if (typeof value === 'string') return ''
  if (Array.isArray(value)) {
    const out = []
    for (const item of value) {
      if (item && typeof item === 'object' && item.type === 'text' && typeof item.text === 'string') {
        out.push(item.text)
      } else {
        out.push(collectText(item, depth + 1))
      }
    }
    return out.filter(Boolean).join('\n')
  }
  if (typeof value === 'object') {
    if (value.type === 'text' && typeof value.text === 'string') return value.text
    const out = []
    for (const key of Object.keys(value)) out.push(collectText(value[key], depth + 1))
    return out.filter(Boolean).join('\n')
  }
  return ''
}
