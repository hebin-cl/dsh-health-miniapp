const api = require('../../utils/api')
const { getDb } = require('../../utils/wxio')
const { pushPending } = require('../../utils/sync')
const { ITEMS, findItem, contextsFor } = require('../../utils/metrics')

function emptyFields(item) {
  return item.fields.map((field) => ({
    code: field.code,
    label: field.label,
    placeholder: field.placeholder || '',
    value: '',
  }))
}

function pad(n) {
  return String(n).padStart(2, '0')
}

function nowText() {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 极简本地解析：只认数字 + 关键词，不联网也能用 */
function parseText(text) {
  const src = String(text || '')
  const numbers = (src.match(/\d+(\.\d+)?/g) || []).map(Number)
  if (numbers.length === 0) return null

  if (/血压|收缩|舒张|\d+\s*\/\s*\d+/.test(src) && numbers.length >= 2) {
    return { itemId: 'bp', values: { sbp: numbers[0], dbp: numbers[1] } }
  }
  if (/体重|公斤|kg/i.test(src)) return { itemId: 'weight', values: { weight: numbers[0] } }
  if (/血糖/.test(src)) {
    const code = /餐后/.test(src) ? 'ppg' : 'fpg'
    return { itemId: code, values: { [code]: numbers[0] } }
  }
  if (/心率/.test(src)) return { itemId: 'hr', values: { hr: numbers[0] } }
  if (/腰围/.test(src)) return { itemId: 'waist', values: { waist: numbers[0] } }
  if (/睡/.test(src)) return { itemId: 'sleep', values: { sleep: numbers[0] } }
  if (/水/.test(src)) return { itemId: 'water', values: { water: numbers[0] } }
  if (/训练/.test(src)) return { itemId: 'training', values: { training: numbers[0] } }
  return null
}

Page({
  data: {
    configured: false,
    members: [],
    memberIndex: 0,
    items: ITEMS.map((item) => ({ id: item.id, name: item.name, unit: item.unit })),
    item: ITEMS[0],
    itemId: ITEMS[0].id,
    fields: emptyFields(ITEMS[0]),
    contexts: contextsFor(ITEMS[0]),
    contextIndex: 0,
    pending: 0,
    submitting: false,
    savedHint: '',
    error: '',
    speakOpen: false,
    speakText: '',
  },

  onShow() {
    const app = getApp()
    const configured = app.isConfigured()
    this.setData({ configured })
    const db = getDb()
    const members = db.getMembers()
    this.setData({ members, pending: db.pendingCount() })
    if (configured) this.refreshMembers()
  },

  async refreshMembers() {
    try {
      const result = await api.overview()
      if (Array.isArray(result.members) && result.members.length) {
        const db = getDb()
        db.setMembers(result.members)
        this.setData({ members: db.getMembers() })
      }
    } catch (error) {
      // 离线时用本地缓存的成员
    }
  },

  onMemberTap(event) {
    this.setData({ memberIndex: Number(event.currentTarget.dataset.index) })
  },

  onItemTap(event) {
    const id = event.currentTarget.dataset.id
    const item = findItem(id)
    if (!item) return
    this.setData({
      item,
      itemId: id,
      fields: emptyFields(item),
      contexts: contextsFor(item),
      contextIndex: 0,
      error: '',
      savedHint: '',
    })
  },

  onContextTap(event) {
    this.setData({ contextIndex: Number(event.currentTarget.dataset.index) })
  },

  onFieldInput(event) {
    const index = Number(event.currentTarget.dataset.index)
    this.setData({ [`fields[${index}].value`]: event.detail.value })
  },

  toggleSpeak() {
    this.setData({ speakOpen: !this.data.speakOpen, speakText: '' })
  },

  onSpeakInput(event) {
    this.setData({ speakText: event.detail.value })
  },

  applySpeak() {
    const parsed = parseText(this.data.speakText)
    if (!parsed) {
      this.setData({ error: '没听懂，可以换成「血压 128 82」这种写法' })
      return
    }
    const item = findItem(parsed.itemId)
    if (!item) return
    const fields = emptyFields(item).map((field) => {
      const v = parsed.values[field.code]
      const next = Object.assign({}, field)
      next.value = v === undefined ? '' : String(v)
      return next
    })
    this.setData({
      item,
      itemId: item.id,
      fields,
      contexts: contextsFor(item),
      contextIndex: 0,
      speakOpen: false,
      speakText: '',
      error: '',
    })
  },

  async save() {
    const db = getDb()
    const member = this.data.members[this.data.memberIndex]
    if (!member) {
      this.setData({ error: '先在桌面端添加一位家庭成员' })
      return
    }

    const values = {}
    for (const field of this.data.fields) {
      const raw = String(field.value || '').trim()
      if (raw === '') {
        this.setData({ error: `请填 ${field.label}` })
        return
      }
      const num = Number(raw)
      if (!Number.isFinite(num)) {
        this.setData({ error: `${field.label} 不是有效数字` })
        return
      }
      values[field.code] = num
    }

    const context = this.data.contexts[this.data.contextIndex].code
    const measuredAt = nowText()

    // 先落本地，永远成功
    db.addRecord({ memberId: member.id, values, context, measuredAt })

    const summary = `${member.name} · ${
      this.data.fields.map((f) => `${f.label} ${f.value}`).join(' / ')
    }${this.data.item.unit || ''}`

    this.setData({
      fields: emptyFields(this.data.item),
      pending: db.pendingCount(),
      savedHint: `已存本机：${summary}`,
      error: '',
      submitting: true,
    })

    wx.showToast({ title: '已保存', icon: 'none' })

    // 再尝试同步（失败不影响本地数据）
    const result = await pushPending()
    this.setData({ pending: db.pendingCount(), submitting: false })
    if (result.sent > 0) {
      this.setData({ savedHint: `已存本机并同步：${summary}` })
    }
  },

  goSettings() {
    wx.navigateTo({ url: '/pages/settings/settings' })
  },
})
