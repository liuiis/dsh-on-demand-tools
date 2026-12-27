/**
 * 休眠目录段冻结：即使首次没有任何休眠工具，空目录也要冻结。
 * 否则会话中途新增的工具会让目录段从空变为非空，改变系统提示前缀。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ondemand-directory-test-'))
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
})

let agentSeq = 0
function makeHarness(config) {
  const registry = new Map([['read', mkTool('read')]])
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
  }
  const sections = []
  const handlers = new Map()
  const agent = { id: `agent-directory-${++agentSeq}`, ctx: { tools } }
  const ctx = {
    tools,
    systemPrompt: { section(definition) { sections.push(definition); return () => {} } },
    effect(fn) {
      const it = fn()
      if (it && typeof it.next === 'function') {
        let step = it.next()
        while (!step.done) step = it.next()
      }
    },
    get(name) {
      if (name === 'agents') return { list: () => [agent] }
      return undefined
    },
    on(event, fn) { handlers.set(event, fn) },
  }
  apply(ctx, config)
  return { agent, sections, registry, tools, handlers }
}

const logPath = path.join(tmpHome, 'logs', 'on-demand-tools.log')
const readEvents = () => fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
const frozenEventsFor = (id) => readEvents().filter((event) => event.event === 'directory-frozen' && event.id === id)
const directorySection = (harness) => harness.sections.find((section) => section.name === 'on-demand-tools:directory')

console.log('1) 空休眠目录也冻结')
const hEmpty = makeHarness({ dormant: [], pinned: ['read'] })
const sectionEmpty = directorySection(hEmpty)
check('目录段已注册', Boolean(sectionEmpty))
check('空休眠时目录段为空', sectionEmpty.text({ scope: hEmpty.agent }) === '')
check('首次声明构建建立工具表', hEmpty.tools.getAll(hEmpty.agent).length === 4)
const emptyEvents = frozenEventsFor(hEmpty.agent.id)
check('空目录记录 directory-frozen（dormant=0, chars=0）', emptyEvents.length === 1 && emptyEvents[0].dormant === 0 && emptyEvents[0].chars === 0)
hEmpty.registry.set('late_tool', mkTool('late_tool'))
check('新增工具已注册且按 newcomer 规则休眠', Boolean(hEmpty.tools.get('late_tool', hEmpty.agent)) && !hEmpty.tools.getAll(hEmpty.agent).some((tool) => tool.name === 'late_tool'))
check('后续新增工具不改写已冻结的空目录段', sectionEmpty.text({ scope: hEmpty.agent }) === '')
check('空目录只记录一次 directory-frozen', frozenEventsFor(hEmpty.agent.id).length === 1)

console.log('2) 非空休眠目录仍按首次结果冻结')
const hNonEmpty = makeHarness({ dormant: ['hidden_*'], pinned: ['read'] })
const sectionNonEmpty = directorySection(hNonEmpty)
hNonEmpty.registry.set('hidden_a', mkTool('hidden_a'))
hNonEmpty.tools.getAll(hNonEmpty.agent)
const firstDirectory = sectionNonEmpty.text({ scope: hNonEmpty.agent })
check('首次目录段列出已有休眠工具', firstDirectory.includes('hidden_a'))
hNonEmpty.registry.set('hidden_b', mkTool('hidden_b'))
const secondDirectory = sectionNonEmpty.text({ scope: hNonEmpty.agent })
check('后续新增休眠工具不改写已冻结目录段', secondDirectory === firstDirectory && !secondDirectory.includes('hidden_b'))
check('后续新增休眠工具仍保持休眠', !hNonEmpty.tools.getAll(hNonEmpty.agent).some((tool) => tool.name === 'hidden_b'))

console.log('3) directory:false 首次声明构建后新增工具仍休眠')
const hNoDirectory = makeHarness({ directory: false, dormant: [], pinned: ['read'] })
check('未启用目录段', !directorySection(hNoDirectory))
check('首次声明构建包含初始工具', hNoDirectory.tools.getAll(hNoDirectory.agent).some((tool) => tool.name === 'read'))
hNoDirectory.registry.set('late_tool', mkTool('late_tool'))
hNoDirectory.handlers.get('tools/change')()
const noDirectoryDeclared = hNoDirectory.tools.getAll(hNoDirectory.agent).map((tool) => tool.name)
check('tools/change 不会把 late_tool 写进快照', !noDirectoryDeclared.includes('late_tool'))
check('late_tool 仍可通过 root.get 解析（休眠可调）', Boolean(hNoDirectory.tools.get('late_tool', hNoDirectory.agent)))
const noDirectoryListed = await hNoDirectory.registry.get('list_tools').execute({}, { agent: hNoDirectory.agent })
check('list_tools 将 late_tool 标为休眠', noDirectoryListed.text.includes('late_tool [休眠]'))

console.log('4) tools/change 不会抢先建立首次快照')
const hBeforeBuild = makeHarness({ directory: false, dormant: [], pinned: ['read'] })
hBeforeBuild.registry.set('early_tool', mkTool('early_tool'))
hBeforeBuild.handlers.get('tools/change')()
check('首次构建前 tools/change 不记录 root-snapshot', !readEvents().some((event) => event.event === 'root-snapshot' && event.id === hBeforeBuild.agent.id))
check('首次构建将 early_tool 纳入初始工具表', hBeforeBuild.tools.getAll(hBeforeBuild.agent).some((tool) => tool.name === 'early_tool'))

try { fs.rmSync(tmpHome, { recursive: true, force: true }) } catch { /* ignore */ }
console.log('')
console.log(fail === 0 ? `全部通过 (${pass} passed)` : `${fail} 项失败 / ${pass} 项通过`)
process.exit(fail === 0 ? 0 : 1)
