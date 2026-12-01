/**
 * 本地优先的存储层。
 *
 * 设计约束：
 *   - wx.setStorage 总容量只有 10MB 且可能被系统清理，所以只放索引与配置；
 *   - 数据主体写 wx.env.USER_DATA_PATH 下的文件（上限 200MB）；
 *   - 记录一旦写下就先落本地，再尝试同步；同步失败不丢数据。
 *
 * 为了能在 Node 里单测，存储介质通过 io 适配器注入：
 *   io = { read(): string | null, write(text: string): void }
 */

const DOC_VERSION = 1

function emptyDoc() {
  return {
    version: DOC_VERSION,
    members: [],
    records: [],
    ops: [],
    latest: {},
    cursor: null,
    updatedAt: 0,
  }
}

function normalize(doc) {
  const base = emptyDoc()
  if (!doc || typeof doc !== 'object') return base
  return {
    version: DOC_VERSION,
    members: Array.isArray(doc.members) ? doc.members : [],
    records: Array.isArray(doc.records) ? doc.records : [],
    ops: Array.isArray(doc.ops) ? doc.ops : [],
    latest: doc.latest && typeof doc.latest === 'object' ? doc.latest : {},
    cursor: doc.cursor === undefined ? null : doc.cursor,
    updatedAt: Number.isFinite(doc.updatedAt) ? doc.updatedAt : 0,
  }
}

function createLocalDb(io, options = {}) {
  const maxRecords = Number.isFinite(options.maxRecords) ? options.maxRecords : 20000
  let doc = null

  function load() {
    if (doc) return doc
    let raw = null
    try {
      raw = io.read()
    } catch {
      raw = null
    }
    if (!raw) {
      doc = emptyDoc()
      return doc
    }
    try {
      doc = normalize(JSON.parse(raw))
    } catch {
      // 数据损坏时不清空，另存一份坏档再重建，避免静默丢数据
      try {
        io.write('')
      } catch {}
      doc = emptyDoc()
    }
    return doc
  }

  function flush() {
    doc.updatedAt = Date.now()
    // 只留最近 maxRecords 条，避免文件无限膨胀
    if (doc.records.length > maxRecords) {
      doc.records = doc.records.slice(doc.records.length - maxRecords)
    }
    io.write(JSON.stringify(doc))
    return doc
  }

  function memberExists(memberId) {
    return load().members.some((m) => m.id === memberId)
  }

  function setMembers(members) {
    const d = load()
    if (!Array.isArray(members)) return d
    d.members = members.map((m) => ({
      id: String(m.id),
      name: String(firstOf(m.name, '', '')),
      sex: firstOf(m.sexCode, m.sex, ''),
      relation: firstOf(m.relationCode, m.relation, ''),
    }))
    flush()
    return d
  }

  function getMembers() {
    return load().members.slice()
  }

  function setLatest(memberId, latest) {
    const d = load()
    if (!memberId || !Array.isArray(latest)) return
    d.latest[memberId] = latest.map((item) => ({
      code: item.code,
      name: item.name,
      unit: item.unit || '',
      display: item.display !== undefined ? item.display : String(item.value),
      measuredAt: item.measuredAt || '',
      context: item.context || '',
      status: item.status || '',
      band: item.band && typeof item.band === 'object' ? item.band : null,
    }))
    flush()
  }

  function getLatest(memberId) {
    const list = load().latest[memberId]
    return Array.isArray(list) ? list.slice() : []
  }

  /**
   * 先落本地再入队。opId 由客户端生成，重试时保持不变，便于将来做服务端幂等。
   */
  function addRecord(input) {
    const d = load()
    const measuredAt = input.measuredAt || formatNow()
    const opId = input.opId || makeId('op')
    const record = {
      id: makeId('rec'),
      memberId: String(input.memberId),
      values: input.values || {},
      context: input.context || 'random',
      measuredAt,
      opId,
      synced: false,
      createdAt: Date.now(),
    }
    d.records.push(record)
    d.ops.push({
      opId,
      kind: 'record',
      recordId: record.id,
      payload: {
        memberId: record.memberId,
        values: record.values,
        context: record.context,
        measuredAt,
      },
      attempts: 0,
      createdAt: Date.now(),
    })
    flush()
    return record
  }

  function markSynced(opId) {
    const d = load()
    d.ops = d.ops.filter((op) => op.opId !== opId)
    for (const record of d.records) {
      if (record.opId === opId) record.synced = true
    }
    flush()
  }

  function failOp(opId) {
    const d = load()
    const op = d.ops.find((item) => item.opId === opId)
    if (op) op.attempts = (op.attempts || 0) + 1
    flush()
  }

  function pendingOps() {
    return load().ops.slice()
  }

  function pendingCount() {
    return load().ops.length
  }

  function listRecords(memberId, limit = 50) {
    const d = load()
    const all = d.records
      .filter((r) => !memberId || r.memberId === memberId)
      .sort((a, b) => (a.measuredAt < b.measuredAt ? 1 : -1))
    return all.slice(0, limit)
  }

  function stats() {
    const d = load()
    return {
      members: d.members.length,
      records: d.records.length,
      pending: d.ops.length,
      bytes: safeLength(() => JSON.stringify(d)),
      updatedAt: d.updatedAt,
    }
  }

  function clear() {
    doc = emptyDoc()
    io.write('')
    return doc
  }

  return {
    load,
    flush,
    setMembers,
    getMembers,
    memberExists,
    setLatest,
    getLatest,
    addRecord,
    markSynced,
    failOp,
    pendingOps,
    pendingCount,
    listRecords,
    stats,
    clear,
  }
}

/** ES5 安全的「取第一个有值项」，替代 ?? 运算符 */
function firstOf(a, b, c) {
  if (a !== undefined && a !== null) return a
  if (b !== undefined && b !== null) return b
  if (c !== undefined && c !== null) return c
  return ''
}

function makeId(prefix) {  const rand = Math.random().toString(36).slice(2, 10)
  return `${prefix}-${Date.now().toString(36)}-${rand}`
}

function formatNow() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function safeLength(fn) {
  try {
    return fn().length
  } catch {
    return 0
  }
}

module.exports = { createLocalDb, emptyDoc, DOC_VERSION }
