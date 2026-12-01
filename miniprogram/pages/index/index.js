const api = require('../../utils/api')
const { getDb } = require('../../utils/wxio')
const { syncAll } = require('../../utils/sync')

const TODAY_ITEMS = [
  { key: 'bp', name: '血压', fields: ['sbp', 'dbp'] },
  { key: 'weight', name: '体重', fields: ['weight'] },
  { key: 'sleep', name: '睡眠', fields: ['sleep'] },
]

function pad(n) {
  return String(n).padStart(2, '0')
}

function todayKey() {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function greeting() {
  const h = new Date().getHours()
  if (h < 6) return '夜深了'
  if (h < 11) return '早上好'
  if (h < 14) return '中午好'
  if (h < 19) return '下午好'
  return '晚上好'
}

Page({
  data: {
    configured: false,
    memberName: '',
    members: [],
    memberIndex: 0,
    greeting: '你好',
    primary: { kicker: '', title: '正在读取…', meta: '', cta: '记一笔' },
    secondary: null,
    latest: [],
    week: [],
    weekCount: 0,
    pending: 0,
    lastSync: '',
    error: '',
  },

  onShow() {
    const app = getApp()
    if (!app.isConfigured()) {
      this.setData({ configured: false })
      return
    }
    this.setData({ configured: true, greeting: greeting() })
    this.refresh()
  },

  onPullDownRefresh() {
    this.syncAndRender().then(() => wx.stopPullDownRefresh())
  },

  refresh() {
    this.render()
    this.syncAndRender()
  },

  async syncAndRender() {
    const result = await syncAll()
    const app = getApp()
    if (result.pulled) {
      app.globalData.lastSyncAt = Date.now()
    }
    this.render()
    return result
  },

  render() {
    const db = getDb()
    const members = db.getMembers()
    // 本地没有成员时回退到全局配置
    const index = Math.min(this.data.memberIndex, Math.max(members.length - 1, 0))
    const member = members[index] || null
    const memberId = member ? member.id : undefined

    const records = db.listRecords(memberId, 500)
    const today = todayKey()
    const todayRecords = records.filter((r) => (r.measuredAt || '').indexOf(today) === 0)
    const todayCodes = new Set()
    for (const r of todayRecords) {
      Object.keys(r.values || {}).forEach((code) => todayCodes.add(code))
    }

    const primary = this.pickPrimary({ records, todayCodes, db })
    const secondary = this.pickSecondary({ records, db, memberId })
    const { week, count } = this.buildWeek(records)

    this.setData({
      members,
      memberIndex: index,
      memberName: member ? member.name : '',
      primary,
      secondary,
      latest: memberId ? (db.getLatest(memberId) || []).slice(0, 6) : [],
      week,
      weekCount: count,
      pending: db.pendingCount(),
      lastSync: this.formatLastSync(),
    })
  },

  pickPrimary({ records, todayCodes, db }) {
    const pending = db.pendingCount()
    if (pending > 0) {
      return {
        kicker: '待同步',
        title: `${pending} 条记录还没传上去`,
        meta: '桌面在线时会自动补传，数据已存在本机',
        cta: '立即重试',
        action: 'sync',
      }
    }

    const missing = TODAY_ITEMS.find((item) => !item.fields.some((f) => todayCodes.has(f)))
    if (missing) {
      return {
        kicker: '还差一件事',
        title: `${missing.name}还没记`,
        meta: '点一下，3 秒完成',
        cta: '记这一次',
        action: 'record',
      }
    }

    if (records.length === 0) {
      return {
        kicker: '开始',
        title: '还没有任何记录',
        meta: '说一句、拍一张，或点一下',
        cta: '记第一笔',
        action: 'record',
      }
    }

    return {
      kicker: '今天',
      title: '记录得不错',
      meta: `本周已记录 ${new Set(records.map((r) => (r.measuredAt || '').slice(0, 10))).size} 天`,
      cta: '再补一项',
      action: 'record',
    }
  },

  pickSecondary({ records, db, memberId }) {
    const latest = memberId ? db.getLatest(memberId) : []
    if (latest && latest.length) {
      return {
        tag: '最近读数',
        title: latest
          .slice(0, 2)
          .map((item) => `${item.name} ${item.display}${item.unit}`)
          .join(' · '),
        meta: latest[0].measuredAt || '',
        action: 'record',
      }
    }
    return {
      tag: '提示',
      title: '把一次化验单拍下来，以后复查能对比',
      meta: '照片只存在本机',
      action: 'record',
    }
  },

  buildWeek(records) {
    const days = []
    const now = new Date()
    const counts = []
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      const n = records.filter((r) => (r.measuredAt || '').indexOf(key) === 0).length
      counts.push(n)
      days.push({ label: '日一二三四五六'[d.getDay()], n })
    }
    const max = counts.reduce((m, n) => Math.max(m, n), 1)
    const week = days.map((d, i) => ({
      label: d.label,
      h: 16 + Math.round((d.n / max) * 84),
      state: i === 6 ? 'today' : d.n > 0 ? 'on' : '',
    }))
    return { week, count: counts.filter((n) => n > 0).length }
  },

  formatLastSync() {
    const at = getApp().globalData.lastSyncAt
    if (!at) return '还没同步过'
    const diff = Math.floor((Date.now() - at) / 60000)
    if (diff < 1) return '刚刚同步'
    if (diff < 60) return `${diff} 分钟前同步`
    return `${Math.floor(diff / 60)} 小时前同步`
  },

  onPrimary() {
    const action = this.data.primary.action
    if (action === 'sync') {
      this.doResync()
      return
    }
    wx.switchTab({ url: '/pages/record/record' })
  },

  async doResync() {
    wx.showLoading({ title: '同步中', mask: true })
    const result = await this.syncAndRender()
    wx.hideLoading()
    if (result.sent > 0 || result.pulled) {
      wx.showToast({ title: `已上传 ${result.sent} 条`, icon: 'none' })
    } else if (result.failed > 0) {
      wx.showToast({ title: '桌面暂时连不上', icon: 'none' })
    } else {
      wx.showToast({ title: '已是最新', icon: 'none' })
    }
    this.render()
  },

  onMemberTap(event) {
    const index = Number(event.currentTarget.dataset.index)
    this.setData({ memberIndex: index })
    this.render()
  },

  goRecord() {
    wx.switchTab({ url: '/pages/record/record' })
  },

  goAgent() {
    wx.switchTab({ url: '/pages/agent/agent' })
  },

  goSettings() {
    wx.navigateTo({ url: '/pages/settings/settings' })
  },
})
