const api = require('../../utils/api')
const { getDb } = require('../../utils/wxio')
const { syncAll } = require('../../utils/sync')
const { parsePairPayload } = require('../../utils/pair')

function shortId(id) {
  const text = String(id || '')
  if (text.length <= 18) return text
  return `${text.slice(0, 10)}…${text.slice(-4)}`
}

Page({
  data: {
    baseUrl: '',
    token: '',
    defaultSessionId: '',
    tokenVisible: false,
    testing: false,
    testResult: '',
    testTone: '',
    sessions: [],
    loadingSessions: false,
    pending: 0,
    records: 0,
    members: 0,
    lastSync: '还没同步过',
    syncing: false,
    manualOpen: false,
  },

  onLoad() {
    const app = getApp()
    this.setData({
      baseUrl: app.globalData.baseUrl,
      token: app.globalData.token,
      defaultSessionId: app.globalData.defaultSessionId,
    })
  },

  onShow() {
    this.refreshStats()
  },

  toggleManual() {
    this.setData({ manualOpen: !this.data.manualOpen })
  },

  scanPair() {
    wx.scanCode({
      scanType: ['qrCode'],
      success: (res) => {
        const parsed = parsePairPayload(res.result)
        if (!parsed.ok) {
          wx.showToast({ title: parsed.error, icon: 'none' })
          return
        }
        const defaultSessionId = parsed.sessionId || this.data.defaultSessionId
        getApp().saveConfig({
          baseUrl: parsed.baseUrl,
          token: parsed.token,
          defaultSessionId,
        })
        this.setData({
          baseUrl: parsed.baseUrl,
          token: parsed.token,
          defaultSessionId,
          manualOpen: false,
        })
        wx.showToast({ title: '已连接', icon: 'success' })
        this.test()
      },
      fail: () => {
        // 用户取消扫码，什么都不做
      },
    })
  },

  refreshStats() {
    const db = getDb()
    const stats = db.stats()
    const at = getApp().globalData.lastSyncAt
    let lastSync = '还没同步过'
    if (at) {
      const diff = Math.floor((Date.now() - at) / 60000)
      lastSync = diff < 1 ? '刚刚同步' : diff < 60 ? `${diff} 分钟前` : `${Math.floor(diff / 60)} 小时前`
    }
    this.setData({
      pending: stats.pending,
      records: stats.records,
      members: stats.members,
      lastSync,
    })
  },

  onBaseUrl(event) { this.setData({ baseUrl: event.detail.value }) },
  onToken(event) { this.setData({ token: event.detail.value }) },
  toggleToken() { this.setData({ tokenVisible: !this.data.tokenVisible }) },
  onSessionInput(event) { this.setData({ defaultSessionId: event.detail.value }) },

  persist(showToast) {
    const baseUrl = api.normalizeBase(this.data.baseUrl)
    const token = this.data.token.trim()
    const defaultSessionId = this.data.defaultSessionId.trim()

    if (!baseUrl) {
      this.setData({ testResult: '先填服务器地址', testTone: 'note-bad' })
      return false
    }
    if (!/^https:\/\//i.test(baseUrl)) {
      this.setData({ testResult: '小程序只接受 https', testTone: 'note-bad' })
      return false
    }
    if (token.length < 32) {
      this.setData({ testResult: '令牌至少 32 位', testTone: 'note-bad' })
      return false
    }

    getApp().saveConfig({ baseUrl, token, defaultSessionId })
    this.setData({ baseUrl, token, defaultSessionId })
    if (showToast) wx.showToast({ title: '已保存', icon: 'success' })
    return true
  },

  save() {
    if (this.persist(true)) setTimeout(() => wx.navigateBack(), 500)
  },

  async test() {
    if (!this.persist(false)) return
    this.setData({ testing: true, testResult: '连接中…', testTone: '' })
    try {
      const result = await api.ping()
      this.setData({
        testResult: `连上了：${result.name} v${result.version}${result.hasDefaultSession ? '，默认会话已配置' : ''}`,
        testTone: 'note-ok',
      })
      this.loadSessions()
    } catch (error) {
      this.setData({ testResult: `失败：${error.message}`, testTone: 'note-bad' })
    } finally {
      this.setData({ testing: false })
    }
  },

  async loadSessions() {
    if (!this.persist(false)) return
    this.setData({ loadingSessions: true })
    try {
      const result = await api.sessions()
      const items = Array.isArray(result.items) ? result.items : []
      this.setData({
        sessions: items.slice(0, 20).map((item) => ({
          sessionId: item.sessionId,
          label: shortId(item.sessionId),
          running: Boolean(item.running),
        })),
        loadingSessions: false,
      })
    } catch (error) {
      this.setData({ loadingSessions: false, testResult: `读会话失败：${error.message}`, testTone: 'note-bad' })
    }
  },

  pickSession(event) {
    const sessionId = event.currentTarget.dataset.id
    this.setData({ defaultSessionId: sessionId })
    this.persist(false)
    wx.showToast({ title: '已设为默认会话', icon: 'none' })
  },

  async syncNow() {
    if (!getApp().isConfigured()) {
      wx.showToast({ title: '先配置服务器', icon: 'none' })
      return
    }
    this.setData({ syncing: true })
    const result = await syncAll()
    if (result.pulled) getApp().globalData.lastSyncAt = Date.now()
    this.setData({ syncing: false })
    this.refreshStats()
    wx.showToast({
      title: result.pulled ? `已同步，上传 ${result.sent} 条` : '桌面暂时连不上',
      icon: 'none',
    })
  },

  openLegal(event) {
    const doc = event.currentTarget.dataset.doc
    wx.navigateTo({ url: `/pages/legal/legal?doc=${doc}` })
  },

  clearLocal() {
    wx.showModal({
      title: '清除本机数据？',
      content: '会删除本机缓存的记录与待同步数据，不影响桌面上的档案。',
      confirmText: '清除',
      confirmColor: '#FF6B6B',
      success: (res) => {
        if (!res.confirm) return
        getDb().clear()
        this.refreshStats()
        wx.showToast({ title: '已清除', icon: 'none' })
      },
    })
  },

  clearConfig() {
    wx.showModal({
      title: '清除连接配置？',
      content: '只清服务器地址和令牌，不删数据。',
      confirmText: '清除',
      confirmColor: '#FF6B6B',
      success: (res) => {
        if (!res.confirm) return
        getApp().saveConfig({ baseUrl: '', token: '', defaultSessionId: '' })
        this.setData({ baseUrl: '', token: '', defaultSessionId: '', sessions: [] })
        wx.showToast({ title: '已清除', icon: 'none' })
      },
    })
  },
})
