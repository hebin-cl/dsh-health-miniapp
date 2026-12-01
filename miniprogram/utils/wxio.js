/**
 * 把 localdb 接到微信文件系统上。
 *
 * 为什么用文件而不是 wx.setStorage：
 *   setStorage 总量上限 10MB 且可能被系统清理；
 *   用户文件目录上限 200MB，更适合长期放健康记录。
 * 但文件系统也不能保证永存：用户删除小程序即清空，
 * 所以桌面 DSH 始终是权威副本，这里只是「本地缓存 + 待同步队列」。
 */

const { createLocalDb } = require('./localdb')

const FILE_NAME = 'dsh-health-local.json'

function filePath() {
  return `${wx.env.USER_DATA_PATH}/${FILE_NAME}`
}

function createWxIo() {
  const fsm = wx.getFileSystemManager()
  return {
    read() {
      try {
        return fsm.readFileSync(filePath(), 'utf8')
      } catch (error) {
        // 首次运行没有文件，属正常
        return null
      }
    },
    write(text) {
      try {
        // 先写临时文件再覆盖，降低写一半掉电导致坏档的概率
        const tmp = `${filePath()}.tmp`
        fsm.writeFileSync(tmp, text, 'utf8')
        try {
          fsm.unlinkSync(filePath())
        } catch {}
        fsm.renameSync(tmp, filePath())
      } catch (error) {
        console.error('[localdb] 写入失败', error)
        throw error
      }
    },
  }
}

let db = null

function getDb() {
  if (!db) db = createLocalDb(createWxIo())
  return db
}

module.exports = { getDb, createWxIo, FILE_NAME }
