/**
 * 模拟 harness 的 execute 判定（复刻 dsh-tools/src/index.ts:556-575）：
 *   get: (name, scope, toolStep) => {
 *     const entry = root.get(name, scope)
 *     return entry !== undefined && (toolStep?.declares(entry) ?? true) ? entry : undefined
 *   }
 * 验证：休眠工具（getAll 不可见）仍能被 execute 解析并执行；allow 外的则被拒。
 */
import { META_TOOLS, computeDormant, createFilterRoot } from '../index.js'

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

const ran = []
const mkTool = (name) => ({
  name,
  description: name,
  parameters: { type: 'object' },
  output: { schema: { type: 'object' }, render: () => [{ type: 'text', text: name }] },
  execute: async (args) => {
    ran.push(name)
    return `${name}(${JSON.stringify(args)})`
  },
})

const tools = [mkTool('read'), mkTool('computer'), mkTool('mcp__github__create_issue')]
const registry = { get: (n) => tools.find((t) => t.name === n), getAll: () => tools }

function harness(root) {
  return async function execute({ calls, toolStep }) {
    const results = []
    for (const call of calls) {
      const entry = root.get(call.name, undefined)
      const admitted = entry !== undefined && (toolStep === undefined || toolStep.declares?.(entry) === true)
      if (!admitted) {
        results.push({ result: { isError: true, error: { message: `UNKNOWN_TOOL ${call.name}` } } })
        continue
      }
      const value = await entry.execute(JSON.parse(call.arguments || '{}'), {})
      results.push({ result: { isError: false, value, content: [{ type: 'text', text: value }] } })
    }
    return { results, additionalContexts: [], concluded: false }
  }
}

const dormant = computeDormant(tools.map((t) => t.name), { dormant: ['computer', 'mcp__github__*'], pinned: ['read'] })
const root = createFilterRoot({ isResident: (n) => !dormant.has(n) })
root.include(registry)
const run = harness(root)

console.log('1) 声明集')
const declared = root.getAll(undefined).map((t) => t.name)
check('只有 read 声明', JSON.stringify(declared) === JSON.stringify(['read']))

console.log('2) 休眠工具可执行（无 toolStep，等同 run_tool 内部）')
const r1 = await run({ calls: [{ type: 'tool-call', id: 'c1', name: 'computer', arguments: '{"a":1}' }] })
check('computer 未被 UNKNOWN_TOOL', !r1.results[0].result.isError)
check('computer 真的执行了', ran.includes('computer'))
check('参数正确传递', r1.results[0].result.value === 'computer({"a":1})')

console.log('3) MCP 前缀休眠工具可执行')
const r2 = await run({ calls: [{ type: 'tool-call', id: 'c2', name: 'mcp__github__create_issue', arguments: '{}' }] })
check('MCP 工具执行成功', !r2.results[0].result.isError && ran.includes('mcp__github__create_issue'))

console.log('4) 常驻工具照常')
const r3 = await run({ calls: [{ type: 'tool-call', id: 'c3', name: 'read', arguments: '{}' }] })
check('read 执行成功', !r3.results[0].result.isError)

console.log('5) allow 之外的即使休眠也调不动')
const allowRoot = createFilterRoot({ allowSet: new Set(['read', ...META_TOOLS]), isResident: (n) => !dormant.has(n) })
allowRoot.include(registry)
const runAllow = harness(allowRoot)
const r4 = await runAllow({ calls: [{ type: 'tool-call', id: 'c4', name: 'computer', arguments: '{}' }] })
check('allow 外被拒', r4.results[0].result.isError === true, r4.results[0].result.error?.message)

console.log('6) 反证：get 也过滤 → 休眠工具调不动')
const broken = {
  get: (n) => (dormant.has(n) ? undefined : registry.get(n)),
  getAll: () => registry.getAll().filter((t) => !dormant.has(t.name)),
}
const r5 = await harness(broken)({ calls: [{ type: 'tool-call', id: 'c5', name: 'computer', arguments: '{}' }] })
check('反证成立', r5.results[0].result.isError === true, r5.results[0].result.error?.message)

console.log('')
console.log(fail === 0 ? `全部通过 (${pass} passed)` : `${fail} 项失败 / ${pass} 项通过`)
process.exit(fail === 0 ? 0 : 1)
