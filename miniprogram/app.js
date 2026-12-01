const STORAGE_KEY = 'dsh-companion'

App({
  globalData: {
    baseUrl: '',
    token: '',
    defaultSessionId: '',
    /** 本次启动是否已经成功 ping 过 */
    connected: false,
  },

  onLaunch() {
    this.reloadConfig()
  },

  reloadConfig() {
    const saved = wx.getStorageSync(STORAGE_KEY) || {}
    this.globalData.baseUrl = typeof saved.baseUrl === 'string' ? saved.baseUrl : ''
    this.globalData.token = typeof saved.token === 'string' ? saved.token : ''
    this.globalData.defaultSessionId =
      typeof saved.defaultSessionId === 'string' ? saved.defaultSessionId : ''
    return this.globalData
  },

  saveConfig(patch) {
    const next = {
      baseUrl: patch.baseUrl !== undefined ? patch.baseUrl : this.globalData.baseUrl,
      token: patch.token !== undefined ? patch.token : this.globalData.token,
      defaultSessionId:
        patch.defaultSessionId !== undefined
          ? patch.defaultSessionId
          : this.globalData.defaultSessionId,
    }
    this.globalData.baseUrl = next.baseUrl
    this.globalData.token = next.token
    this.globalData.defaultSessionId = next.defaultSessionId
    wx.setStorageSync(STORAGE_KEY, next)
    return next
  },

  isConfigured() {
    const { baseUrl, token } = this.globalData
    return Boolean(baseUrl) && token.length >= 32
  },
})
