/**
 * 快照口径单测：验证 buildSnapshot 的常驻/休眠/总数为“自行计算”且恒等 total = declared + dormant。
 */
import { buildSnapshot } from '../index.js'

let pass = 0
let fail = 0
const check = (label, ok, extra = '') => {
  if (ok) { pass++; console.log('  PASS  ' + label + (extra ? '  ' + extra : '')) }
  else { fail++; console.log('  FAIL  ' + label + (extra ? '  ' + extra : '')) }
}

// 1) 基本口径（含元工具、未声明休眠）
{
  const allNames = ['read', 'write', 'job_list', 'list_tools', 'zotero_search']
  const declared = new Set(['read', 'write', 'list_tools'])
  const s = buildSnapshot({ allNames, declared, metaTools: ['list_tools'], preset: 'standard', id: 'x' })
  check('total = 全集大小', s.total === 5, String(s.total))
  check('declaredCount = 已声明(含元)', s.declaredCount === 3, String(s.declaredCount))
  check('resident = 已声明非元', JSON.stringify(s.resident.sort()) === JSON.stringify(['read', 'write']), JSON.stringify(s.resident))
  check('dormant = 未声明', JSON.stringify(s.dormant.sort()) === JSON.stringify(['job_list', 'zotero_search']), JSON.stringify(s.dormant))
  check('meta = 已声明元工具', JSON.stringify(s.meta) === JSON.stringify(['list_tools']), JSON.stringify(s.meta))
  check('恒等 total = declared + dormant', s.total === s.declaredCount + s.dormant.length)
  check('preset 透传', s.preset === 'standard')
}

// 2) declared 传数组也可
{
  const s = buildSnapshot({ allNames: ['a', 'b', 'c'], declared: ['a', 'c'], metaTools: [] })
  check('数组声明：declared=2', s.declaredCount === 2)
  check('数组声明：dormant=[b]', JSON.stringify(s.dormant) === JSON.stringify(['b']))
}

// 3) 空集
{
  const s = buildSnapshot({ allNames: [], declared: new Set(), metaTools: [] })
  check('空集 total=0/declared=0/dormant=0', s.total === 0 && s.declaredCount === 0 && s.dormant.length === 0)
  check('空集 preset/id 为 null', s.preset === null && s.id === null)
}

// 4) 全声明（无休眠）
{
  const s = buildSnapshot({ allNames: ['x', 'y'], declared: new Set(['x', 'y']), metaTools: [] })
  check('全声明 dormant 为空', s.dormant.length === 0 && s.total === 2 && s.declaredCount === 2)
}

console.log(`\n结果：${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
