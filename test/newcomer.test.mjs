/**
 * dsh-on-demand-tools 单元测试：会话中途新出现的工具默认休眠（newcomerHidden）。
 * 纯离线，不加载 DSH。
 */
import { newcomerHidden, computeDormant, META_TOOLS } from '../index.js'

let pass = 0
let fail = 0
const check = (label, ok) => {
  if (ok) { pass++; console.log('  PASS  ' + label) }
  else { fail++; console.log('  FAIL  ' + label) }
}

console.log('1) newcomerHidden 基本语义')
const frozen = new Set(['read', 'write', 'cua_run_code', 'pwsh'])
check('会话开始就有的工具不算 newcomer', newcomerHidden('read', frozen, new Set()) === false)
check('会话中途出现的工具算 newcomer', newcomerHidden('document_render', frozen, new Set()) === true)
check('frozenNames 未就绪时不启用（首轮构建）', newcomerHidden('document_render', undefined, new Set()) === false)
check('pinned 显式指定者豁免', newcomerHidden('document_render', frozen, new Set(['document_render'])) === false)
check('空 pinned 集合不豁免', newcomerHidden('document_render', frozen, new Set()) === true)

console.log('2) 与 dormant 规则叠加')
const dormant = computeDormant(['read', 'document_render', ...META_TOOLS], { dormant: ['document_*'], pinned: ['read'] })
check('dormant 规则仍命中 document_render', dormant.has('document_render'))
check('pinned 的 read 不被折', !dormant.has('read'))
check('元工具不被折', META_TOOLS.every((m) => !dormant.has(m)))

console.log(`\n结果：${pass} passed, ${fail} failed`)
if (fail > 0) process.exitCode = 1
