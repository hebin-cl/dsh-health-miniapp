/**
 * 用官方 miniprogram-ci 上传小程序，不需要开发者工具、不需要扫码。
 *
 *   node upload.mjs <appid> <上传密钥路径> [version] [desc]
 *
 * 上传密钥在：小程序后台 → 开发管理 → 开发设置 → 小程序代码上传密钥。
 * 若该页面开启了 IP 白名单，必须把本机公网 IP 加进去，否则会报 invalid ip。
 */

const fs = require('node:fs')
const path = require('node:path')

const [appid, keyPath, version = '0.1.0', desc = 'miniprogram-ci 上传'] = process.argv.slice(2)

if (!appid || !keyPath) {
  console.error('用法: node upload.mjs <appid> <上传密钥路径> [version] [desc]')
  process.exit(2)
}
if (!fs.existsSync(keyPath)) {
  console.error(`找不到上传密钥: ${keyPath}`)
  process.exit(2)
}

// pnpm 隔离布局 + Windows junction 时，Node 不走 junction 的真实路径，
// 所以直接定位 .pnpm 里的真实包目录再 require。
const ciRoot = path.join(__dirname, 'node_modules', '.pnpm')
const pkgDirName = fs.readdirSync(ciRoot).find((name) => name.startsWith('miniprogram-ci@'))
if (!pkgDirName) {
  console.error('没找到 miniprogram-ci，先在本目录运行 pnpm install')
  process.exit(2)
}
const ci = require(path.join(ciRoot, pkgDirName, 'node_modules', 'miniprogram-ci'))

const projectPath = path.join(__dirname, '..', 'miniprogram')

async function main() {
  console.log(`项目: ${projectPath}`)
  console.log(`AppID: ${appid}`)
  console.log(`版本: ${version}`)

  const project = new ci.Project({
    appid,
    type: 'miniProgram',
    projectPath,
    privateKeyPath: keyPath,
    ignores: ['node_modules/**/*', '.git/**/*'],
  })

  const noCompile = process.env.NO_COMPILE === '1'
  const setting = noCompile
    ? { es6: false, es7: false, minify: false, codeProtect: false, autoPrefixWXSS: false }
    : { es6: true, es7: true, minify: true, codeProtect: false, autoPrefixWXSS: true }

  const result = await ci.upload({
    project,
    version,
    desc,
    setting,
    robot: 1,
    onProgressUpdate: (task) => {
      if (task && task._msg) process.stdout.write(`\r${task._msg}          `)
    },
  })

  process.stdout.write('\n')
  console.log('上传成功:', JSON.stringify(result, null, 2))
}

main().catch((error) => {
  console.error('\n上传失败:', error && error.message ? error.message : error)
  process.exit(1)
})
