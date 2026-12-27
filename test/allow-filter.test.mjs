/**
 * allow 白名单过滤：白名单外工具不能声明、查看或执行，
 * 也不应出现在 list_tools、/tools 和面板快照中。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ondemand-allow-test-'))
process.env.DSH_HOME = tmpHome
const { apply } = await import('../index.js')

let pass = 0
let fail = 0
const check = (label, ok, extra = '') => {
  if (ok) {
    pass++
    console.log('  PASS  ' + label)
  } else {
    fail++
    console.log('  FAIL  ' + label + (extra ? '  ' + extra : ''))
  }
}

const mkTool = (name) => ({
  name,
  description: `test tool ${name}`,
  parameters: { type: 'object', properties: {} },
  execute: async () => `${name} result`,
})

function makeHarness(config) {
  const registry = new Map([
    ['read', mkTool('read')],
    ['hidden_tool', mkTool('hidden_tool')],
    ['excluded_tool', mkTool('excluded_tool')],
  ])
  let activeRoot = null
  const tools = {
    register(definition) {
      registry.set(definition.name, definition)
      return () => registry.delete(definition.name)
    },
    setRoot(root) {
      activeRoot = root
      root.include({
        get: (name) => registry.get(name),
        getAll: () => [...registry.values()],
      })
      return () => { if (activeRoot === root) activeRoot = null }
    },
    get(name, scope) { return activeRoot ? activeRoot.get(name, scope) : registry.get(name) },
    getAll(scope) { return activeRoot ? activeRoot.getAll(scope) : [...registry.values()] },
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
          results.push({ result: { isError: false, content: [{ type: 'text', text: String(value) }] } })
        } catch (error) {
          results.push({ result: { isError: true, error: { message: String((error && error.message) || error) } } })
        }
      }
      return { results }
    },
  }
  const commands = new Map()
  const routes = new Map()
  const handlers = new Map()
  const agent = { id: 'agent-allow-filter', ctx: { tools } }
  const ctx = {
    tools,
    systemPrompt: { section() { return () => {} } },
    effect(fn) {
      const it = fn()
      if (it && typeof it.next === 'function') {
        let step = it.next()
        while (!step.done) step = it.next()
      }
    },
    get(name) {
      if (name === 'agents') return { list: () => [agent] }
      if (name === 'commands') return { register(definition) { commands.set(definition.name, definition); return () => {} } }
      return undefined
    },
    on(event, fn) { handlers.set(event, fn) },
    inject(names, callback) {
      if (!names.includes('webServer')) return
      callback({
        webServer: {
          register(route) { routes.set(route.path, route); return () => {} },
        },
        effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
      })
    },
  }
  apply(ctx, config)
  return { agent, registry, tools, commands, routes, handlers }
}

console.log('1) list_tools 只展示 allow 内工具')
const h = makeHarness({ allow: ['read', 'hidden_tool'], dormant: ['hidden_tool'], pinned: ['read'] })
const declared = h.tools.getAll(h.agent).map((tool) => tool.name)
check('首次声明不包含 allow 外工具', declared.includes('read') && !declared.includes('hidden_tool') && !declared.includes('excluded_tool'))
const listed = await h.registry.get('list_tools').execute({}, { agent: h.agent })
check('list_tools 不包含 allow 外工具', !listed.text.includes('excluded_tool'))
check('list_tools 休眠计数只统计 allow 内工具', listed.text.includes('共 2 个工具，其中休眠 1 个'))
check('list_tools 仍把 allow 内休眠工具标为休眠', listed.text.includes('hidden_tool [休眠]'))

console.log('2) /tools 与面板快照使用同一过滤口径')
const commandResult = await h.commands.get('tools').handler({ agent: h.agent })
check('/tools 不包含 allow 外工具', !commandResult.text.includes('excluded_tool'))
check('/tools 休眠名单只包含 hidden_tool', commandResult.text.includes('休眠（1）：hidden_tool'))
let infoBody = ''
h.routes.get('/api/dsh-on-demand-tools/info').handler(
  { method: 'GET', headers: {} },
  { writeHead() {}, end(text) { infoBody = text } },
)
const info = JSON.parse(infoBody)
check('面板快照不包含 allow 外工具', !info.snapshot.dormant.includes('excluded_tool') && !info.snapshot.resident.includes('excluded_tool'))
check('面板快照休眠名单只包含 hidden_tool', info.snapshot.dormant.length === 1 && info.snapshot.dormant[0] === 'hidden_tool')
check('面板快照只统计 allow 内工具', info.snapshot.total === 5 && info.snapshot.declaredCount === 4)

console.log('3) allow 外工具仍不可查看或执行')
check('root.get 拒绝 allow 外工具', !h.tools.get('excluded_tool', h.agent))
let describeErr = ''
try { await h.registry.get('describe_tool').execute({ name: 'excluded_tool' }, { agent: h.agent }) } catch (error) { describeErr = String(error.message || error) }
check('describe_tool 明确提示 allow 白名单', describeErr.includes('不在 allow 白名单内'))
let runErr = ''
try { await h.registry.get('run_tool').execute({ name: 'excluded_tool', arguments: {} }, { agent: h.agent }) } catch (error) { runErr = String(error.message || error) }
check('run_tool 明确提示 allow 白名单', runErr.includes('不在 allow 白名单内'))
const hiddenRun = await h.registry.get('run_tool').execute({ name: 'hidden_tool', arguments: {} }, { agent: h.agent })
check('allow 内休眠工具仍可执行', hiddenRun.text.includes('hidden_tool result'))

try { fs.rmSync(tmpHome, { recursive: true, force: true }) } catch { /* ignore */ }
console.log('')
console.log(fail === 0 ? `全部通过 (${pass} passed)` : `${fail} 项失败 / ${pass} 项通过`)
process.exit(fail === 0 ? 0 : 1)
