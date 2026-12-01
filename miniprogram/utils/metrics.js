/**
 * 指标目录 — 只决定「手机能记什么、用什么单位」，不承载任何判定逻辑。
 * 与桌面 health 插件的指标代码一一对应；未知代码会被桌面端拒收。
 */

const CONTEXTS = [
  { code: 'morning', name: '晨起' },
  { code: 'fasting', name: '空腹' },
  { code: 'postprandial', name: '餐后' },
  { code: 'evening', name: '睡前' },
  { code: 'random', name: '随机' },
]

const ITEMS = [
  {
    id: 'bp',
    name: '血压',
    unit: 'mmHg',
    fields: [
      { code: 'sbp', label: '收缩压', placeholder: '120' },
      { code: 'dbp', label: '舒张压', placeholder: '80' },
    ],
    contexts: ['morning', 'evening', 'random'],
  },
  {
    id: 'weight',
    name: '体重',
    unit: 'kg',
    fields: [{ code: 'weight', label: '体重', placeholder: '65.5' }],
    contexts: ['morning'],
  },
  {
    id: 'fpg',
    name: '空腹血糖',
    unit: 'mmol/L',
    fields: [{ code: 'fpg', label: '空腹血糖', placeholder: '5.6' }],
    contexts: ['fasting'],
  },
  {
    id: 'ppg',
    name: '餐后血糖',
    unit: 'mmol/L',
    fields: [{ code: 'ppg', label: '餐后2小时血糖', placeholder: '7.8' }],
    contexts: ['postprandial'],
  },
  {
    id: 'hr',
    name: '心率',
    unit: 'bpm',
    fields: [{ code: 'hr', label: '心率', placeholder: '72' }],
    contexts: ['morning', 'random'],
  },
  {
    id: 'waist',
    name: '腰围',
    unit: 'cm',
    fields: [{ code: 'waist', label: '腰围', placeholder: '85' }],
    contexts: ['morning'],
  },
  {
    id: 'bodyfat',
    name: '体脂率',
    unit: '%',
    fields: [{ code: 'bodyfat', label: '体脂率', placeholder: '20' }],
    contexts: ['morning'],
  },
  {
    id: 'sleep',
    name: '睡眠',
    unit: '小时',
    fields: [{ code: 'sleep', label: '睡眠时长', placeholder: '7.5' }],
    contexts: ['morning'],
  },
  {
    id: 'water',
    name: '饮水',
    unit: 'ml',
    fields: [{ code: 'water', label: '饮水量', placeholder: '300' }],
    contexts: ['random'],
  },
  {
    id: 'training',
    name: '力量训练',
    unit: '分钟',
    fields: [{ code: 'training', label: '力量训练时长', placeholder: '45' }],
    contexts: ['random'],
  },
  {
    id: 'activity',
    name: '中强度',
    unit: '分钟',
    fields: [{ code: 'activity', label: '中等强度活动时长', placeholder: '30' }],
    contexts: ['random'],
  },
  {
    id: 'sugary',
    name: '含糖饮料',
    unit: '份',
    fields: [{ code: 'sugary', label: '含糖饮料份数', placeholder: '1' }],
    contexts: ['random'],
  },
]

function findItem(id) {
  return ITEMS.find((item) => item.id === id) || null
}

function contextsFor(item) {
  if (!item) return CONTEXTS
  const allowed = new Set(item.contexts || [])
  return CONTEXTS.filter((ctx) => allowed.has(ctx.code))
}

module.exports = { CONTEXTS, ITEMS, findItem, contextsFor }
