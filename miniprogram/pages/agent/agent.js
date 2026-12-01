const api = require('../../utils/api')

const QUICK_PROMPTS = [
  '把今天的健康记录整理成一页日报，写到 docs/ 下',
  '看看这个工作区今天改了哪些文件，用三句话总结',
  '我刚记了一条数据，帮我检查有没有填错',
]

function shortId(id) {
  const text = String(id || '')
  if (text.length <= 14) return text
  return `${text.slice(0, 8)}…${text.slice(-4)}`
}

Page({
  data: {
    configured: false,
    sessions: [],
    sessionIndex: 0,
    sessionId: '',
    sessionLabel: '',
    promptText: '',
    quickPrompts: QUICK_PROMPTS,
    busy: false,
    reply: '',
    reasonText: '',
    reasonTone: '',
    elapsed: '',
    error: '',
    loadingSessions: false,
  },

  onShow() {
    const app = getApp()
    const configured = app.isConfigured()
    this.setData({ configured })
    if (!configured) return
    this.prefill()
    this.loadSessions()
  },

  prefill() {
    const app = getApp()
    const id = app.globalData.defaultSessionId || ''
    if (id && !this.data.sessionId) {
      this.setData({ sessionId: id, sessionLabel: shortId(id) })
    }
  },

  async loadSessions() {
    this.setData({ loadingSessions: true })
    try {
      const result = await api.sessions()
      const items = Array.isArray(result.items) ? result.items : []
      const sessions = items.map((item) => ({
        sessionId: item.sessionId,
        label: shortId(item.sessionId),
        running: Boolean(item.running),
        blank: Boolean(item.blank),
        cwd: item.cwd ? String(item.cwd).split(/[\\/]/).pop() : '',
      }))
      const app = getApp()
      let index = sessions.findIndex((item) => item.sessionId === (this.data.sessionId || app.globalData.defaultSessionId))
      if (index < 0) index = 0
      const picked = sessions[index]
      this.setData({
        sessions,
        sessionIndex: index,
        sessionId: picked ? picked.sessionId : this.data.sessionId,
        sessionLabel: picked ? picked.label : this.data.sessionLabel,
        loadingSessions: false,
        error: '',
      })
    } catch (error) {
      this.setData({ loadingSessions: false, error: error.message })
    }
  },

  onSessionTap(event) {
    const index = Number(event.currentTarget.dataset.index)
    const picked = this.data.sessions[index]
    if (!picked) return
    this.setData({ sessionIndex: index, sessionId: picked.sessionId, sessionLabel: picked.label })
    // 记住这次选择，下次进来直接用。
    getApp().saveConfig({ defaultSessionId: picked.sessionId })
  },

  onPromptInput(event) {
    this.setData({ promptText: event.detail.value })
  },

  useQuick(event) {
    this.setData({ promptText: event.currentTarget.dataset.text })
  },

  send() {
    const text = this.data.promptText.trim()
    if (!text) {
      wx.showToast({ title: '先写要它做什么', icon: 'none' })
      return
    }
    if (!this.data.sessionId) {
      wx.showToast({ title: '先选一个会话', icon: 'none' })
      return
    }

    const startedAt = Date.now()
    this.setData({ busy: true, reply: '', reasonText: '', reasonTone: '', elapsed: '', error: '' })

    api
      .prompt(text, this.data.sessionId)
      .then((result) => {
        const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000))
        const reason = result.reason
        let reasonText = '完成'
        let reasonTone = 'note-ok'
        if (reason === 'input-required') {
          reasonText = '桌面上有一步等你确认（审批或提问），请回电脑继续。'
          reasonTone = 'note-warn'
        } else if (reason === 'timeout') {
          reasonText = '手机这边等超时了，任务可能还在桌面继续跑。'
          reasonTone = 'note-warn'
        } else if (!result.reply) {
          reasonText = '桌面没有返回文字结果。'
          reasonTone = 'note-warn'
        }
        this.setData({
          busy: false,
          reply: result.reply || '',
          reasonText,
          reasonTone,
          elapsed: `${seconds} 秒 · ${result.messages || 0} 条消息`,
        })
        this.loadSessions()
      })
      .catch((error) => {
        this.setData({ busy: false, error: error.message })
      })
  },

  stop() {
    if (!this.data.sessionId) return
    wx.showModal({
      title: '停止当前任务？',
      content: '会取消桌面上这个会话正在跑的回合，排队中的消息也一起清掉。',
      confirmText: '停止',
      confirmColor: '#ef4444',
      success: (res) => {
        if (!res.confirm) return
        api
          .cancel(this.data.sessionId)
          .then(() => wx.showToast({ title: '已请求停止', icon: 'none' }))
          .catch((error) => this.setData({ error: error.message }))
      },
    })
  },

  goSettings() {
    wx.navigateTo({ url: '/pages/settings/settings' })
  },
})
