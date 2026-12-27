/**
 * Meta-tool contract tests with a small in-memory tools service.
 * Covers resident/dormant boundaries, batch cap, validation errors,
 * list_tools labels, long-result paging and cursor isolation/expiry.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ondemand-meta-test-'))
process.env.DSH_HOME = tmpHome
const mod = await import('../index.js')
const {
  apply,
  DEFAULT_MAX_RESULT_CHARS,
  DEFAULT_MAX_BATCH,
  parseResultCursor,
  renderResultPage,
} = mod

let pass = 0
let fail = 0
const check = (label, ok, extra = '') => {
  if (ok) {
    pass++
    console.log('  PASS  ' + label + (extra ? '  ' + extra : ''))
  } else {
    fail++
    console.log('  FAIL  ' + label + (extra ? '  ' + extra : ''))
  }
}
const count = (text, needle) => String(text).split(needle).length - 1

console.log('0) 默认值')
check('默认 maxResultChars = 16000', DEFAULT_MAX_RESULT_CHARS === 16000)
check('默认 maxBatch = 100', DEFAULT_MAX_BATCH === 100)

/* ── in-memory DSH tools service ─────────────────────────── */
const registry = new Map()
const execCounts = new Map()
const bump = (name) => execCounts.set(name, (execCounts.get(name) || 0) + 1)

const mkTool = (name, required = [], run) => ({
  name,
  description: `test tool ${name}`,
  parameters: {
    type: 'object',
    properties: Object.fromEntries(required.map((key) => [key, { type: 'string' }])),
    required,
  },
  execute: async (args, exec) => {
    bump(name)
    if (run) return run(args, exec)
    return `${name} result`
  },
})

const longText = '0123456789'.repeat(15) // 150 chars
registry.set('visible_tool', mkTool('visible_tool', []))
registry.set('hidden_tool', mkTool('hidden_tool', ['text'], (args) => `hidden:${args.text}`))
registry.set('needs_input_tool', mkTool('needs_input_tool', ['text']))
registry.set('long_tool', mkTool('long_tool', [], () => longText))

const baseSource = {
  get: (name) => registry.get(name),
  getAll: () => [...registry.values()],
}
let activeRoot = null
const toolsService = {
  register(definition) {
    registry.set(definition.name, definition)
    return () => registry.delete(definition.name)
  },
  setRoot(root) {
    activeRoot = root
    root.include(baseSource)
    return () => { if (activeRoot === root) activeRoot = null }
  },
  get(name, scope) { return activeRoot ? activeRoot.get(name, scope) : baseSource.get(name) },
  getAll(scope) { return activeRoot ? activeRoot.getAll(scope) : baseSource.getAll() },
  async execute(req) {
    const results = []
    for (const call of req.calls || []) {
      const tool = registry.get(call.name)
      if (!tool) {
        results.push({ result: { isError: true, error: { message: `UNKNOWN_TOOL ${call.name}` } } })
        continue
      }
      try {
        const value = await tool.execute(JSON.parse(call.arguments || '{}'), { agent: req.agent })
        const text = typeof value === 'string' ? value : String((value && value.text) || '')
        results.push({ result: { isError: false, value, content: [{ type: 'text', text }] } })
      } catch (error) {
        results.push({ result: { isError: true, error: { message: String((error && error.message) || error) } } })
      }
    }
    return { results }
  },
}

const agentA = { id: 'agent-meta-a', ctx: { tools: toolsService } }
const agentB = { id: 'agent-meta-b', ctx: { tools: toolsService } }
const handlers = new Map()
const cleanupRun = []
const ctx = {
  tools: toolsService,
  systemPrompt: { section() {} },
  effect(fn) {
    const result = fn()
    if (result && typeof result.next === 'function') {
      let step = result.next()
      while (!step.done) step = result.next()
    } else if (typeof result === 'function') cleanupRun.push(result)
  },
  get(name) {
    if (name === 'agents') return { list: () => [agentA] }
    return undefined
  },
  on(event, fn) { handlers.set(event, fn) },
}

apply(ctx, {
  dormant: ['hidden_tool', 'needs_input_tool', 'long_tool'],
  pinned: ['visible_tool'],
  maxResultChars: 100,
  maxBatch: 2,
})
const meta = (name) => registry.get(name)
const exec = (target, args, agent = agentA) => meta(target).execute(args, { agent, signal: undefined })

console.log('1) list_tools 标签')
const listed = await exec('list_tools', {})
check('常驻工具标 [常驻·直接调用]', listed.text.includes('visible_tool [常驻·直接调用]'))
check('休眠工具标 [休眠]', listed.text.includes('hidden_tool [休眠]'))
check('list_tools 不列元工具', !listed.text.includes('run_tool ['))

console.log('2) describe_tool')
const described = await exec('describe_tool', { name: 'hidden_tool' })
check('休眠工具返回紧凑 JSON', described.text.includes('"name":"hidden_tool"') && !/\n\s+"/.test(described.text))
const residentDescribe = await exec('describe_tool', { name: 'visible_tool' })
check('常驻工具只回提示，不返回 schema', residentDescribe.text.includes('不返回 schema') && !residentDescribe.text.includes('"parameters"'))

console.log('3) run_tool 常驻工具仍执行并加提示')
const beforeVisible = execCounts.get('visible_tool') || 0
const residentRun = await exec('run_tool', { name: 'visible_tool', arguments: {} })
check('常驻工具实际执行', (execCounts.get('visible_tool') || 0) === beforeVisible + 1 && residentRun.text.includes('visible_tool result'))
check('结果开头有“下次直接调用”提示', residentRun.text.startsWith('[on-demand-tools] "visible_tool" 已在工具表中（常驻）'))

console.log('4) run_tool 休眠工具与元工具边界')
const dormantRun = await exec('run_tool', { name: 'hidden_tool', arguments: { text: 'ok' } })
check('休眠工具执行成功', dormantRun.text === 'hidden:ok')
let metaErr = ''
try { await exec('run_tool', { name: 'describe_tool', arguments: { name: 'hidden_tool' } }) } catch (error) { metaErr = String(error.message || error) }
check('元工具仍被 run_tool 拒绝', metaErr.includes('不要用 run_tool 调用元工具'))

console.log('5) 批量上限与逐项结果')
const beforeHidden = execCounts.get('hidden_tool') || 0
let batchErr = ''
try { await exec('run_tool', { calls: Array.from({ length: 3 }, () => ({ name: 'hidden_tool', arguments: { text: 'x' } })) }) } catch (error) { batchErr = String(error.message || error) }
check('超过 maxBatch 整批拒绝', batchErr.includes('一次最多批量 2 个') && (execCounts.get('hidden_tool') || 0) === beforeHidden)
const batchOk = await exec('run_tool', { calls: [{ name: 'hidden_tool', arguments: { text: 'a' } }, { name: 'hidden_tool', arguments: { text: 'b' } }] })
check('批量执行并保留逐项结果', batchOk.text.includes('### hidden_tool ✅\nhidden:a') && batchOk.text.includes('### hidden_tool ✅\nhidden:b'))

console.log('6) 校验错误附带必填字段')
let argErr = ''
try { await exec('run_tool', { name: 'needs_input_tool', arguments: {} }) } catch (error) { argErr = String(error.message || error) }
check('错误含必填参数名', argErr.includes('参数校验未通过') && argErr.includes('必填参数：text'))

console.log('7) 长结果分页与 cursor')
const beforeLong = execCounts.get('long_tool') || 0
const firstPage = await exec('run_tool', { name: 'long_tool', arguments: {} })
check('第一页开头标明不完整', firstPage.text.startsWith('[on-demand-tools] 结果未完整返回：'))
const cursor1 = (firstPage.text.match(/run_tool\(\{ cursor: "([^"]+)" \}\)/) || [])[1]
check('给出 cursor', Boolean(cursor1) && Boolean(parseResultCursor(cursor1)))
const pageBody = (text) => text.split('\n---\n')[1].split('\n\n[on-demand-tools]')[0]
check('第一页正文是前 100 字符', pageBody(firstPage.text) === longText.slice(0, 100))
const secondPage = await exec('run_tool', { cursor: cursor1 })
const restBody = secondPage.text.split('\n---\n')[1]
check('第二页是剩余 50 字符', restBody === longText.slice(100))
check('最后一页标明完整', secondPage.text.startsWith('[on-demand-tools] 结果已完整返回：'))
check('续读不会重新执行目标工具', (execCounts.get('long_tool') || 0) === beforeLong + 1)
const secondPageAgain = await exec('run_tool', { cursor: cursor1 })
check('同一 cursor 可重复读取同一页', secondPageAgain.text.split('\n---\n')[1] === longText.slice(100))

console.log('8) cursor 边界')
let mixedErr = ''
try { await exec('run_tool', { cursor: cursor1, name: 'hidden_tool', arguments: { text: 'x' } }) } catch (error) { mixedErr = String(error.message || error) }
check('cursor 不能与 name/calls 同用', mixedErr.includes('cursor 不能与 name/calls 同时使用'))
let badErr = ''
try { await exec('run_tool', { cursor: 'not-a-cursor' }) } catch (error) { badErr = String(error.message || error) }
check('无效 cursor 报错', badErr.includes('无效的续读 cursor'))
let otherAgentErr = ''
try { await exec('run_tool', { cursor: cursor1 }, agentB) } catch (error) { otherAgentErr = String(error.message || error) }
check('cursor 跨会话被拒绝', otherAgentErr.includes('不属于当前会话'))

const parsed = parseResultCursor(cursor1)
const cacheFile = path.join(tmpHome, 'cache', 'on-demand-tools', 'results', `${parsed.id}.json`)
const cacheRecord = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
cacheRecord.expiresAt = Date.now() - 1
fs.writeFileSync(cacheFile, JSON.stringify(cacheRecord), 'utf8')
let expiredErr = ''
try { await exec('run_tool', { cursor: cursor1 }) } catch (error) { expiredErr = String(error.message || error) }
check('过期 cursor 报错', expiredErr.includes('已过期'))

console.log('9) 分页格式化纯函数（surrogate safety）')
const emojiRecord = { id: 'a'.repeat(32), text: `a${'😀'.repeat(8)}` }
const emojiPage = renderResultPage(emojiRecord, 4, 3)
check('不在 surrogate pair 中间切开', !/[\ud800-\udbff]$/.test(emojiPage.text.split('\n---\n')[1].split('\n\n')[0]))

console.log('10) 日志事件')
const logText = fs.readFileSync(path.join(tmpHome, 'logs', 'on-demand-tools.log'), 'utf8')
check('写了 describe-tool / describe-resident 事件', logText.includes('"event":"describe-tool"') && logText.includes('"event":"describe-resident"'))
check('写了 declared-detour / result-truncated / result-page 事件', logText.includes('"event":"declared-detour"') && logText.includes('"event":"result-truncated"') && logText.includes('"event":"result-page"'))

console.log('11) tools-changed 只在计数变化时记')
handlers.get('tools/change')()
handlers.get('tools/change')()
let currentLog = fs.readFileSync(path.join(tmpHome, 'logs', 'on-demand-tools.log'), 'utf8')
check('计数未变时只写一次 tools-changed', count(currentLog, '"event":"tools-changed"') === 1)
registry.set('later_tool', mkTool('later_tool', []))
handlers.get('tools/change')()
handlers.get('tools/change')()
currentLog = fs.readFileSync(path.join(tmpHome, 'logs', 'on-demand-tools.log'), 'utf8')
check('计数变化后再写一次', count(currentLog, '"event":"tools-changed"') === 2)

fs.rmSync(tmpHome, { recursive: true, force: true })
console.log('')
console.log(fail === 0 ? `全部通过 (${pass} passed)` : `${fail} 项失败 / ${pass} 项通过`)
process.exit(fail === 0 ? 0 : 1)
