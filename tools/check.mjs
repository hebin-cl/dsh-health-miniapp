/**
 * 小程序工程自检：在没有微信开发者工具的机器上也能抓出大多数低级错误。
 *
 *   node tools/check.mjs
 *
 * 检查项：
 *   1. 所有 .json 能解析
 *   2. app.json 里每个 page 都有 .js / .json / .wxml
 *   3. tabBar 的 pagePath 都在 pages 里
 *   4. 所有 .js 通过 `node --check`
 *   5. WXML 里没有明显的未闭合标签、重复属性
 *   6. 没有残留的占位符（除 project.config.json 的 appid）
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, extname } from 'node:path'
import { Script } from 'node:vm'

const root = process.cwd()
const problems = []
const notes = []

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const stat = statSync(full)
    if (stat.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

const files = walk(root)
const rel = (file) => relative(root, file).replace(/\\/g, '/')

// 1. JSON
const jsonFiles = files.filter((file) => extname(file) === '.json')
const jsonCache = new Map()
for (const file of jsonFiles) {
  try {
    jsonCache.set(file, JSON.parse(readFileSync(file, 'utf8')))
  } catch (error) {
    problems.push(`${rel(file)}: JSON 解析失败 — ${error.message}`)
  }
}

// 2 & 3. pages
const appJsonPath = join(root, 'app.json')
const appJson = jsonCache.get(appJsonPath)
if (!appJson) {
  problems.push('app.json 缺失或无法解析')
} else {
  const pages = Array.isArray(appJson.pages) ? appJson.pages : []
  if (pages.length === 0) problems.push('app.json 没有声明任何 pages')
  for (const page of pages) {
    for (const ext of ['.js', '.json', '.wxml']) {
      const target = join(root, `${page}${ext}`)
      try {
        statSync(target)
      } catch {
        problems.push(`页面 ${page} 缺少 ${ext}`)
      }
    }
  }
  const tabList = appJson.tabBar && Array.isArray(appJson.tabBar.list) ? appJson.tabBar.list : []
  for (const item of tabList) {
    if (!pages.includes(item.pagePath)) {
      problems.push(`tabBar 指向不存在的页面：${item.pagePath}`)
    }
  }
  if (tabList.length > 0 && tabList.length < 2) {
    problems.push('tabBar 至少需要 2 项')
  }
}

// 4. JS syntax（用 vm.Script 就地编译：不拉起子进程，沙箱里也能跑）
const jsFiles = files.filter((file) => extname(file) === '.js')
for (const file of jsFiles) {
  const source = readFileSync(file, 'utf8')
  try {
    // 小程序页面都是 CommonJS；顶层 import/export 会被这里判为错误，
    // 那也确实是小程序运行时不支持的东西。
    new Script(source, { filename: rel(file) })
  } catch (error) {
    problems.push(`${rel(file)}: 语法错误 — ${error.message}`)
  }
}

// 5. WXML quick checks
const wxmlFiles = files.filter((file) => extname(file) === '.wxml')
const VOID_OK = new Set(['input', 'image', 'icon', 'progress', 'switch', 'slider', 'checkbox', 'radio'])
for (const file of wxmlFiles) {
  const text = readFileSync(file, 'utf8')
  const stack = []
  const tagRe = /<\/?([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g
  let match
  while ((match = tagRe.exec(text)) !== null) {
    const [raw, tag, attrs, selfClose] = match
    if (raw.startsWith('</')) {
      const open = stack.pop()
      if (open !== tag) {
        problems.push(`${rel(file)}: 标签不匹配，期望 </${open}>，遇到 </${tag}>`)
        break
      }
      continue
    }
    if (!selfClose && !VOID_OK.has(tag)) stack.push(tag)

    const seen = new Set()
    const attrRe = /(^|\s)([\w:-]+)\s*=/g
    let attrMatch
    while ((attrMatch = attrRe.exec(attrs)) !== null) {
      const name = attrMatch[2]
      if (seen.has(name)) {
        problems.push(`${rel(file)}: <${tag}> 重复属性 ${name}`)
      }
      seen.add(name)
    }
  }
  if (stack.length > 0) {
    problems.push(`${rel(file)}: 未闭合标签 ${stack.join(' > ')}`)
  }
}

// 6. 占位符
for (const file of files) {
  if (extname(file) !== '.json') continue
  if (rel(file) === 'project.config.json') continue
  const text = readFileSync(file, 'utf8')
  if (/PUT_YOUR|REPLACE_WITH|CHANGEME/.test(text)) {
    problems.push(`${rel(file)}: 仍含占位符`)
  }
}
if (jsonCache.get(join(root, 'project.config.json'))) {
  const appid = jsonCache.get(join(root, 'project.config.json')).appid
  if (!appid || /PUT_YOUR/.test(appid)) {
    notes.push('project.config.json 的 appid 还是占位符 —— 上传前必须换成真实 AppID')
  }
}

// ---------------------------------------------------------------- report

console.log(`检查 ${files.length} 个文件（${jsFiles.length} js / ${wxmlFiles.length} wxml / ${jsonFiles.length} json）`)
for (const note of notes) console.log(`  ! ${note}`)
if (problems.length === 0) {
  console.log('通过：结构、JSON、JS 语法、WXML 标签均无明显问题。')
  process.exit(0)
}
for (const problem of problems) console.log(`  x ${problem}`)
console.log(`\n${problems.length} 个问题`)
process.exit(1)
