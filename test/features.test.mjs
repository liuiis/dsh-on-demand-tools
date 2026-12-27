/**
 * dsh-on-demand-tools 单元测试（新特性）：中缀通配、参数校验、computeDormant 组合。
 * 纯离线，不加载 DSH。
 */
import { matchesPattern, validateArgs, computeDormant, META_TOOLS } from '../index.js'

let pass = 0
let fail = 0
const check = (label, ok, extra = '') => {
  if (ok) { pass++; console.log('  PASS  ' + label + (extra ? '  ' + extra : '')) }
  else { fail++; console.log('  FAIL  ' + label + (extra ? '  ' + extra : '')) }
}

/* ── 1. 中缀/后缀通配 ─────────────────────────────────────── */
console.log('1) matchesPattern 通配')
check('精确', matchesPattern('pwsh', 'pwsh'))
check('尾部通配', matchesPattern('schedule_create', 'schedule_*'))
check('中缀通配 *_search', matchesPattern('web_search', '*_search') && matchesPattern('paper_search', '*_search'))
check('中缀不误伤', !matchesPattern('search', '*_search') && !matchesPattern('web_search_x', '*_search'))
check('双星 mcp__*__call', matchesPattern('mcp__github__call', 'mcp__*__call') && !matchesPattern('mcp__github__x', 'mcp__*__call'))
check('正则元字符被转义', matchesPattern('a.b', 'a.b') && !matchesPattern('axb', 'a.b'))
check('单星全匹配', matchesPattern('anything', '*'))

/* ── 2. validateArgs ─────────────────────────────────────── */
console.log('2) validateArgs')
const schema = {
  type: 'object',
  properties: {
    query: { type: 'string' },
    limit: { type: 'integer' },
    mode: { type: 'string', enum: ['a', 'b'] },
    tags: { type: 'array', items: { type: 'string' } },
  },
  required: ['query'],
}
check('合法通过', validateArgs({ query: 'x', limit: 3, mode: 'a', tags: ['t'] }, schema).length === 0)
check('缺必填报错', validateArgs({ limit: 3 }, schema).some((e) => e.includes('query')))
check('类型错报错', validateArgs({ query: 'x', limit: 'three' }, schema).some((e) => e.includes('limit')))
check('整数不许小数', validateArgs({ query: 'x', limit: 1.5 }, schema).some((e) => e.includes('limit')))
check('枚举越界报错', validateArgs({ query: 'x', mode: 'c' }, schema).some((e) => e.includes('mode')))
check('数组元素类型错', validateArgs({ query: 'x', tags: ['ok', 2] }, schema).some((e) => e.includes('tags')))
check('空 schema 放行', validateArgs({ anything: 1 }, {}).length === 0 && validateArgs({}, undefined).length === 0)

/* ── 3. computeDormant 与中缀规则协同 ────────────────────── */
console.log('3) computeDormant 中缀')
const names = ['web_search', 'paper_search', 'read', 'subagent', ...META_TOOLS]
const d = computeDormant(names, { dormant: ['*_search', 'subagent'], pinned: ['read'] })
check('中缀规则命中两个 search', d.has('web_search') && d.has('paper_search'))
check('pinned 不被折', !d.has('read'))
check('元工具不被折', META_TOOLS.every((m) => !d.has(m)))
check('显式名命中', d.has('subagent'))

console.log(`\n结果：${pass} passed, ${fail} failed`)
if (fail > 0) process.exitCode = 1
