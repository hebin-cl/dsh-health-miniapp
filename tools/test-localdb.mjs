// 本地存储层的单元测试（Node 里跑，用内存 io 模拟文件）
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createLocalDb } = require('../miniprogram/utils/localdb.js')

let failed = 0
function check(name, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) console.log(`  ok   ${name}`)
  else {
    console.log(`  FAIL ${name}\n       期望 ${e}\n       实际 ${a}`)
    failed++
  }
}

function memoryIo(initial = null) {
  let value = initial
  return {
    read: () => value,
    write: (text) => {
      value = text
    },
    peek: () => value,
  }
}

console.log('LocalDb')
{
  const io = memoryIo()
  const db = createLocalDb(io)
  check('空库初始化', db.stats().records, 0)
  check('空库无 pending', db.pendingCount(), 0)
}

{
  const io = memoryIo()
  const db = createLocalDb(io)
  db.setMembers([{ id: 'm1', name: '我', sexCode: 'male' }])
  check('成员写入', db.getMembers(), [{ id: 'm1', name: '我', sex: 'male', relation: '' }])
  check('成员存在性', db.memberExists('m1'), true)
  check('未知成员', db.memberExists('m2'), false)
}

{
  const io = memoryIo()
  const db = createLocalDb(io)
  const record = db.addRecord({
    memberId: 'm1',
    values: { sbp: 128, dbp: 82 },
    context: 'morning',
    measuredAt: '2026-12-01 07:30',
  })
  check('落本地一条', db.listRecords('m1').length, 1)
  check('产生一条待同步', db.pendingCount(), 1)
  check('未同步标记', db.listRecords('m1')[0].synced, false)
  check('op 携带原值', db.pendingOps()[0].payload.values, { sbp: 128, dbp: 82 })

  db.markSynced(record.opId)
  check('同步后清空队列', db.pendingCount(), 0)
  check('同步后标记', db.listRecords('m1')[0].synced, true)
}

{
  const io = memoryIo()
  const db = createLocalDb(io)
  const record = db.addRecord({ memberId: 'm1', values: { weight: 65 }, measuredAt: '2026-12-01 07:00' })
  db.failOp(record.opId)
  db.failOp(record.opId)
  check('失败计数', db.pendingOps()[0].attempts, 2)
  check('失败不丢数据', db.listRecords('m1').length, 1)
}

{
  const io = memoryIo()
  const a = createLocalDb(io)
  a.addRecord({ memberId: 'm1', values: { hr: 70 }, measuredAt: '2026-12-01 08:00' })
  const b = createLocalDb(io)
  check('新实例读到旧数据', b.listRecords('m1').length, 1)
  check('新实例保留待同步', b.pendingCount(), 1)
}

{
  const io = memoryIo('{ not json')
  const db = createLocalDb(io)
  check('坏档不抛异常', db.stats().records, 0)
  const record = db.addRecord({ memberId: 'm1', values: { hr: 70 }, measuredAt: '2026-12-01 08:00' })
  check('坏档后可继续写', typeof record.id, 'string')
}

{
  const io = memoryIo()
  const db = createLocalDb(io, { maxRecords: 3 })
  for (let i = 0; i < 5; i++) {
    db.addRecord({ memberId: 'm1', values: { hr: 60 + i }, measuredAt: `2026-12-01 0${i}:00` })
  }
  check('超出上限被裁剪', db.listRecords('m1', 99).length, 3)
  check('保留最新三条', db.listRecords('m1', 1)[0].values.hr, 64)
}

{
  const io = memoryIo()
  const db = createLocalDb(io)
  db.setLatest('m1', [
    { code: 'sbp', name: '收缩压', unit: 'mmHg', display: '128', measuredAt: '2026-12-01', status: 'ok', band: { min: 90, max: 139 } },
  ])
  const latest = db.getLatest('m1')
  check('离线快照可读', latest.length, 1)
  check('快照保留参考区间', latest[0].band, { min: 90, max: 139 })
  check('未知成员的快照为空', db.getLatest('m2'), [])
}

{
  const io = memoryIo()
  const db = createLocalDb(io)
  db.setMembers([{ id: 'm1', name: '我' }])
  db.addRecord({ memberId: 'm1', values: { waist: 85 }, measuredAt: '2026-12-01 09:00' })
  const stat = db.stats()
  check('统计项数', [stat.members, stat.records, stat.pending], [1, 1, 1])
  check('有字节数', stat.bytes > 0, true)
  db.clear()
  check('清空后归零', db.stats().records, 0)
}

console.log('')
if (failed === 0) {
  console.log('全部通过')
  process.exit(0)
}
console.log(`${failed} 项失败`)
process.exit(1)
