// DSH 0.4.0-rc.1：WebRoute 由宿主认证；0.4 已移除 connection.requestRejection()。
// 非回环的已认证请求不能再被插件自己降级成 403；方法守卫仍应生效。
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Keep the plugin's JSONL log out of the real DSH_HOME during this test.
const testHome = mkdtempSync(join(tmpdir(), 'on-demand-routes-'))
process.env.DSH_HOME = testHome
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

const routes = new Map()
const ctx = {
  tools: { setRoot: () => () => {}, register: () => () => {}, getAll: () => [] },
  systemPrompt: { section: () => () => {} },
  get(name) {
    if (name === 'agents') return { list: () => [] }
    return undefined
  },
  on() {},
  effect(fn) {
    const it = fn()
    if (it && typeof it.next === 'function') {
      let step = it.next()
      while (!step.done) step = it.next()
    }
    return () => {}
  },
  inject(names, callback) {
    if (!names.includes('webServer')) return
    callback({
      webServer: {
        register(route) {
          routes.set(route.path, route)
          return () => routes.delete(route.path)
        },
      },
      effect(fn) {
        const dispose = fn()
        return typeof dispose === 'function' ? dispose : () => {}
      },
    })
  },
}

apply(ctx, { enabled: true, dormant: [] })
check('信息路由已注册', routes.has('/api/dsh-on-demand-tools/info'))
check('保存路由已注册', routes.has('/api/dsh-on-demand-tools/save'))

const info = routes.get('/api/dsh-on-demand-tools/info')
let status = 0
let body = ''
info.handler(
  { method: 'GET', socket: { remoteAddress: '10.0.0.5' }, headers: {} },
  {
    writeHead(code) { status = code },
    end(text) { body = text },
  },
)
check('非回环已认证请求不再被降级为 403', status === 200, `status=${status} body=${body.slice(0, 120)}`)
check('返回配置 JSON', body.includes('"ok":true') && body.includes('"config"'))

status = 0
body = ''
info.handler(
  { method: 'POST', socket: { remoteAddress: '10.0.0.5' }, headers: {} },
  {
    writeHead(code) { status = code },
    end(text) { body = text },
  },
)
check('信息路由仍只接受 GET', status === 405, `status=${status}`)

console.log('')
console.log(fail === 0 ? `全部通过 (${pass} passed)` : `${fail} 项失败 / ${pass} 项通过`)
try { rmSync(testHome, { recursive: true, force: true }) } catch { /* ignore */ }
process.exit(fail === 0 ? 0 : 1)
