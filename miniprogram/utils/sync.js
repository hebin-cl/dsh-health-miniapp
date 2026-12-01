/**
 * 本地优先的同步层。
 *
 * 职责：
 *   1. 把本地待同步队列推给桌面（走已有的 /api/dsh-health/action）
 *   2. 从桌面拉成员与最新读数，刷新本地快照
 *
 * 现在没有服务端批量接口，所以逐条重放；每条失败只累加 attempts，
 * 不会丢弃本地数据。真正的增量拉取（sync/pull）要等 companion 插件补端点。
 */

const api = require('./api')
const { getDb } = require('./wxio')

const MAX_ATTEMPTS = 5

/** 把队列里的记录逐条推给桌面。返回 { sent, failed } */
async function pushPending() {
  const db = getDb()
  const ops = db.pendingOps().filter((op) => op.kind === 'record')
  let sent = 0
  let failed = 0

  for (const op of ops) {
    if ((op.attempts || 0) >= MAX_ATTEMPTS) {
      failed++
      continue
    }
    try {
      const payload = op.payload
      const result = await api.record(payload.memberId, payload.values, payload.context, payload.measuredAt)
      if (result && result.ok === false) {
        // 业务拒绝（比如成员不存在）不重试，避免死循环
        db.markSynced(op.opId)
        continue
      }
      db.markSynced(op.opId)
      sent++
    } catch (error) {
      db.failOp(op.opId)
      failed++
    }
  }
  return { sent, failed }
}

/** 拉取成员与最新读数，写入本地快照。返回是否成功 */
async function pullSnapshot(memberId) {
  const db = getDb()
  try {
    const result = await api.overview(memberId)
    if (Array.isArray(result.members) && result.members.length) {
      db.setMembers(result.members)
    }
    const current = result.member && result.member.id
    if (current && Array.isArray(result.latest)) {
      db.setLatest(current, result.latest)
    }
    return true
  } catch (error) {
    return false
  }
}

/** 一次完整同步：先推后拉 */
async function syncAll() {
  const pushed = await pushPending()
  const pulled = await pullSnapshot()
  return { sent: pushed.sent, failed: pushed.failed, pulled }
}

module.exports = { pushPending, pullSnapshot, syncAll, MAX_ATTEMPTS }
