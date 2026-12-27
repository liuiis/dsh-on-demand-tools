/**
 * dsh-on-demand-tools 单元测试：验证 root 的核心语义与 allow/dormant 规则。
 * 不加载 DSH，纯离线。
 */
import {
  META_TOOLS,
  createFilterRoot,
  computeDormant,
  matchesPattern,
} from '../index.js'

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

/* ── 1. 规则匹配 ─────────────────────────────────────────── */
console.log('1) matchesPattern')
check('精确匹配', matchesPattern('computer', 'computer'))
check('不匹配子串', !matchesPattern('computer_use', 'computer'))
check('前缀通配', matchesPattern('mcp__github__create_issue', 'mcp__github__*'))
check('通配不误伤', !matchesPattern('mcp__gitlab__x', 'mcp__github__*'))
check('空规则不匹配', !matchesPattern('x', ''))

/* ── 2. computeDormant ───────────────────────────────────── */
console.log('2) computeDormant')
const names = ['read', 'write', 'computer', 'computer_use', 'mcp__github__a', 'mcp__github__b', ...META_TOOLS]
const dormant = computeDormant(names, {
  dormant: ['computer*', 'mcp__github__*'],
  pinned: ['read', 'write'],
})
console.log('   dormant =', JSON.stringify([...dormant]))
check('通配命中 computer/computer_use', dormant.has('computer') && dormant.has('computer_use'))
check('MCP 前缀命中', dormant.has('mcp__github__a') && dormant.has('mcp__github__b'))
check('pinned 永不休眠', !dormant.has('read') && !dormant.has('write'))
check('元工具永不休眠', META_TOOLS.every((m) => !dormant.has(m)))
check('未匹配的不进休眠', !dormant.has('grep'))

console.log('3) pinned 优先于 dormant')
const d2 = computeDormant(['computer'], { dormant: ['computer'], pinned: ['computer'] })
check('既 pinned 又 dormant → 常驻', d2.size === 0)

console.log('4) 空 dormant → 什么都不休眠（默认安全）')
check('空规则零休眠', computeDormant(names, { dormant: [] }).size === 0)

/* ── 5. root 基本语义 ───────────────────────────────────── */
const mkTool = (name) => ({ name, description: name + ' desc', parameters: { type: 'object' } })
const registry = (tools) => ({
  get: (name) => tools.find((t) => t.name === name),
  getAll: () => tools,
})

console.log('5) 无 allow / 有 dormant')
const realTools = [mkTool('read'), mkTool('write'), mkTool('computer'), mkTool('computer_use'), mkTool('__spike_echo')]
const dSet = computeDormant(realTools.map((t) => t.name), { dormant: ['computer*', '__spike_*'], pinned: ['read', 'write'] })
const root = createFilterRoot({ isResident: (n) => !dSet.has(n) })
root.include(registry(realTools))

const declared = root.getAll(undefined).map((t) => t.name)
console.log('   declared =', JSON.stringify(declared))
check('read/write 已声明', declared.includes('read') && declared.includes('write'))
check('computer* 未声明', !declared.includes('computer') && !declared.includes('computer_use'))
check('__spike_echo 未声明', !declared.includes('__spike_echo'))
check('休眠工具仍可 get', root.get('computer', undefined)?.name === 'computer')
check('休眠工具 get 不受影响', root.get('__spike_echo', undefined)?.name === '__spike_echo')
check('声明集无重名', new Set(declared).size === declared.length)

/* ── 6. allow 白名单 ────────────────────────────────────── */
console.log('6) allow 白名单（对齐原生语义：可声明 且 可调用）')
const allowSet = new Set(['read', ...META_TOOLS])
const rootA = createFilterRoot({ allowSet, isResident: () => true })
rootA.include(registry(realTools))
const declaredA = rootA.getAll(undefined).map((t) => t.name)
console.log('   declared =', JSON.stringify(declaredA))
check('只声明 allow 内的', declaredA.includes('read') && !declaredA.includes('write'))
check('allow 外 get 不到（调不动）', rootA.get('write', undefined) === undefined)
check('allow 内 get 得到', rootA.get('read', undefined)?.name === 'read')
check('元工具自动并入 allow', META_TOOLS.every((m) => allowSet.has(m)))

console.log('7) allow 与 dormant 叠加（交集）')
const rootBoth = createFilterRoot({ allowSet: new Set(['read', 'computer', ...META_TOOLS]), isResident: (n) => !dSet.has(n) })
rootBoth.include(registry(realTools))
const declaredBoth = rootBoth.getAll(undefined).map((t) => t.name)
check('computer 在 allow 内但休眠 → 不声明', !declaredBoth.includes('computer'))
check('computer 仍在 allow 内 → 可执行', rootBoth.get('computer', undefined)?.name === 'computer')
check('write 不在 allow → 即使常驻也不声明', !declaredBoth.includes('write'))
check('write 不在 allow → 不可执行', rootBoth.get('write', undefined) === undefined)

/* ── 8. disposer ────────────────────────────────────────── */
console.log('8) disposer')
const rootD = createFilterRoot({ isResident: () => true })
const d = rootD.include(registry([mkTool('a')]))
check('include 后可枚举', rootD.resolveAll(undefined).size === 1)
d()
check('dispose 后为空', rootD.resolveAll(undefined).size === 0)

const ownDispose = rootD.register(mkTool('own'))
check('register 后可枚举', rootD.resolveAll(undefined).has('own'))
ownDispose()
check('dispose 后移除', !rootD.resolveAll(undefined).has('own'))

/* ── 9. 自身注册优先 ────────────────────────────────────── */
console.log('9) 自身注册优先于 include')
const conflicting = { name: 'read', description: 'from source', parameters: {} }
const ownRead = { name: 'read', description: 'from own', parameters: {} }
const rootOwn = createFilterRoot({ isResident: () => true })
rootOwn.include(registry([conflicting]))
rootOwn.register(ownRead)
check('get 返回自身注册', rootOwn.get('read', undefined)?.description === 'from own')
check('getAll 也返回自身注册', rootOwn.getAll(undefined).find((t) => t.name === 'read')?.description === 'from own')

console.log('')
console.log(fail === 0 ? `全部通过 (${pass} passed)` : `${fail} 项失败 / ${pass} 项通过`)
process.exit(fail === 0 ? 0 : 1)
