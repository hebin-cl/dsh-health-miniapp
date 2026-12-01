/**
 * 回归测试：assistant/message 的真实事件结构下，回复不能被拼接两遍。
 *
 *   node tools/test-extract.mjs
 *
 * 样本取自一次真实回合的会话日志：
 *   data.message.content 里是提交后的正文，
 *   data.stream 里又有一份等价的 block-end / text-chunks。
 * 旧实现遍历全部字段，于是把同一句话输出两次。
 */

import { extractReply } from '../plugin/index.js'

let failed = 0
function check(name, actual, expected) {
  if (actual === expected) {
    console.log(`  ok   ${name}`)
  } else {
    console.log(`  FAIL ${name}\n       期望: ${JSON.stringify(expected)}\n       实际: ${JSON.stringify(actual)}`)
    failed++
  }
}

const realData = {
  turn: 1,
  step: 1,
  message: {
    role: 'assistant',
    content: [
      { type: 'reasoning', text: '' },
      { type: 'text', text: '已连通' },
    ],
    id: 'bc594fe8-c745-4940-8a25-41bd944af5d3',
  },
  usage: { inputTokens: 867, outputTokens: 3 },
  stream: [
    { type: 'chunk', chunk: { type: 'block-end', index: 1, block: { type: 'text', text: '已连通' } } },
    { type: 'text-chunks', index: 1, dt: [0], texts: ['已', '连通'] },
  ],
}

check(
  '真实结构只输出一次',
  extractReply([{ type: 'event', event: { type: 'assistant/message', data: realData } }]),
  '已连通',
)

check(
  '多段正文按顺序拼接',
  extractReply([
    {
      type: 'event',
      event: {
        type: 'assistant/message',
        data: { message: { content: [{ type: 'text', text: '第一段' }] } },
      },
    },
    {
      type: 'event',
      event: {
        type: 'assistant/message',
        data: { message: { content: [{ type: 'text', text: '第二段' }] } },
      },
    },
  ]),
  '第一段\n\n第二段',
)

check(
  'reasoning 不应混进回复',
  extractReply([
    {
      type: 'event',
      event: {
        type: 'assistant/message',
        data: { message: { content: [{ type: 'reasoning', text: '思考中' }, { type: 'text', text: '答案' }] } },
      },
    },
  ]),
  '答案',
)

check(
  'tools 事件被忽略',
  extractReply([{ type: 'event', event: { type: 'tool/result', data: { message: { content: [{ type: 'text', text: 'x' }] } } } }]),
  '',
)

check('空记录返回空串', extractReply([]), '')

check(
  '未知结构走兜底扫描',
  extractReply([
    { type: 'event', event: { type: 'assistant/message', data: { odd: { nested: [{ type: 'text', text: '兜底' }] } } } },
  ]),
  '兜底',
)

console.log('')
if (failed === 0) {
  console.log('全部通过')
  process.exit(0)
}
console.log(`${failed} 项失败`)
process.exit(1)
