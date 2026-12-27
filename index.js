/**
 * dsh-on-demand-tools — 按需暴露工具（减少声明集变化 / 提高前缀稳定性 / 可按需加载执行）
 *
 * 原理：装一个自定义 tool root，把 `getAll` 与 `get` 的过滤分开。
 *   getAll(scope) → 过滤掉 dormant 工具  → 模型看不到 → 声明集在会话内稳定 → 前缀更稳
 *   get(name)     → 不过滤（除非 allow 限制）→ ctx.tools.execute 能解析到 → 走原生管线执行
 *
 * 与官方 `@deepseek-ai/dsh-tool-registry-native` 的 `allow` 语义对齐：
 *   allow 未配置 → 不限制；配置为数组 → 只有列出的名字能被声明、也只能被调用。
 *
 * 默认安全：`dormant` 默认为空 → 不隐藏首次构建工具表时已有的工具；
 * 会话中途新增且未列入 `pinned` 的工具仍会自动休眠。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'

// Cordis 插件名（宿主按 Loader entry 的模块路径加载，此名不是解析名）。
// 注意：浏览器半体 client.js 里 __ModuleLoader__.load 的 id 必须等于 package.json 的 name
// （现为 @liuiis/dsh-on-demand-tools），否则侧栏面板不会注册/显示。
export const name = 'dsh-on-demand-tools'
export const inject = ['tools', 'systemPrompt']

// 日志写到用户可写目录：$DSH_HOME/logs（默认 ~/.dsh/logs），不依赖安装位置。
const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const LOG_DIR = path.join(DSH_HOME, 'logs')
const LOG_PATH = path.join(LOG_DIR, 'on-demand-tools.log')
const LOG_MAX_BYTES = 512 * 1024
const RESULT_CACHE_DIR = path.join(DSH_HOME, 'cache', 'on-demand-tools', 'results')
const RESULT_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const RESULT_CACHE_ID_RE = /^[a-f0-9]{32}$/

/** 单页正文上限与批量上限的默认值（可在 profile 的 on-demand-tools.config 覆盖）。 */
export const DEFAULT_MAX_RESULT_CHARS = 16000
export const DEFAULT_MAX_BATCH = 100

/** 元工具永远可见、永不休眠。 */
export const META_TOOLS = Object.freeze(['list_tools', 'describe_tool', 'run_tool'])

/** 默认常驻集：高频核心工具，避免把主链路也折叠掉。 */
export const DEFAULT_PINNED = Object.freeze([
  'read',
  'read_image',
  'write',
  'edit',
  'apply_patch',
  'str_replace_editor',
  'glob',
  'grep',
  'bash',
  'pwsh',
  'skill',
  'todo_write',
  'ask_user_question',
  'present',
  'subagent',
])

/* ── 日志 ────────────────────────────────────────────────── */

function rotate() {
  try {
    if (fs.existsSync(LOG_PATH) && fs.statSync(LOG_PATH).size > LOG_MAX_BYTES) {
      fs.renameSync(LOG_PATH, LOG_PATH + '.1')
    }
  } catch {
    /* ignore */
  }
}

export function log(event, data = {}) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true })
    rotate()
    fs.appendFileSync(LOG_PATH, JSON.stringify({ t: new Date().toISOString(), event, ...data }) + '\n', 'utf8')
  } catch {
    /* 日志失败不影响会话 */
  }
}

/* ── 纯函数（可单测） ────────────────────────────────────── */

/**
 * 匹配休眠规则。支持两种写法：
 *   "computer"     精确匹配
 *   "mcp__github__*"  尾部通配（前缀匹配）
 *   "*_search"     中缀/任意位置通配（glob）
 * @param toolName - 待判定的工具名
 * @param pattern - 规则
 * @returns 是否匹配
 */
export function matchesPattern(toolName, pattern) {
  const p = String(pattern || '').trim()
  const n = String(toolName || '')
  if (!p || !n) return false
  if (!p.includes('*')) return n === p
  // glob：先转义正则元字符，再把 * 变成 .*；支持前缀/中缀/后缀通配。
  const re = new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$')
  return re.test(n)
}

/**
 * 计算休眠集合。
 * 优先级：元工具 > allow 之外（不算休眠，直接不可见）> pinned（常驻）> dormant 规则。
 * @param names - 当前全部工具名
 * @param options - { dormant, pinned }
 * @returns 休眠工具名集合
 */
export function computeDormant(names, options = {}) {
  const dormantPatterns = Array.isArray(options.dormant) ? options.dormant : []
  const pinned = new Set(Array.isArray(options.pinned) ? options.pinned : [])
  const out = new Set()
  for (const toolName of names || []) {
    if (META_TOOLS.includes(toolName)) continue
    if (pinned.has(toolName)) continue
    if (dormantPatterns.some((pattern) => matchesPattern(toolName, pattern))) out.add(toolName)
  }
  return out
}

/**
 * 会话开始后才出现的工具（不在首次构建工具表时的全量名集合里）默认按休眠处理，
 * 这样任何来源的新工具（技能注入、插件热加载）都不会改变已声明的 tools 数组。
 * pinned 显式指定者除外。
 * @param name - 工具名
 * @param frozenNames - 会话首次构建工具表时的全量工具名 Set；未就绪时传 undefined
 * @param pinnedSet - pinned 的 Set
 */
export function newcomerHidden(name, frozenNames, pinnedSet) {
  if (!frozenNames) return false
  if (pinnedSet && pinnedSet.has(name)) return false
  return !frozenNames.has(name)
}

/**
 * 由「实时工具全集 + 已声明集合」计算一份快照口径（纯函数，可单测）。
 * 常驻/休眠数量**完全由此计算**，不写死任何数字：
 *   total   = 工具全集大小
 *   declared= 已声明给模型的工具（含元工具）
 *   resident= 已声明中非元工具
 *   dormant = 全集里未声明者
 *   meta    = 已声明中的元工具
 * 恒等：total === declaredCount + dormant.length。
 */
export function buildSnapshot({ allNames, declared, metaTools, preset, id } = {}) {
  const names = Array.isArray(allNames) ? allNames.map((n) => String(n)) : []
  let has
  if (declared instanceof Set) has = (n) => declared.has(n)
  else if (Array.isArray(declared)) { const s = new Set(declared); has = (n) => s.has(n) }
  else has = () => false
  const meta = Array.isArray(metaTools) ? metaTools : []
  const declaredNames = names.filter((name) => has(name))
  const metaNames = declaredNames.filter((name) => meta.includes(name))
  const resident = declaredNames.filter((name) => !meta.includes(name))
  const dormant = names.filter((name) => !has(name))
  return { preset: preset || null, id: id || null, total: names.length, declaredCount: declaredNames.length, resident, dormant, meta: metaNames }
}

/** 把可能是数组 / Map / 可迭代的返回值统一成数组。 */
function toArray(list) {
  if (!list) return []
  if (Array.isArray(list)) return list
  if (list instanceof Map) return [...list.values()]
  if (typeof list[Symbol.iterator] === 'function') return [...list]
  return []
}

/**
 * 构造自定义 root。
 * @param options.allowSet - Set<string> | null；非 null 时只有这些名字可声明可调用
 * @param options.isResident - (name) => boolean；true 表示常驻可声明，false 表示休眠
 * @param options.beforeDeclare - (scope) => void；每次 getAll 前调用，用于首次声明时冻结快照
 * @param options.onLog - (event, data) => void
 * @returns { register, include, get, getAll, resolveAll }
 */
export function createFilterRoot(options = {}) {
  const allowSet = options.allowSet instanceof Set ? options.allowSet : null
  const isResident = typeof options.isResident === 'function' ? options.isResident : () => true
  const onLog = typeof options.onLog === 'function' ? options.onLog : () => {}
  const beforeDeclare = typeof options.beforeDeclare === 'function' ? options.beforeDeclare : null

  const own = new Map()
  const sources = []

  /** 全量解析（按名去重，自身注册优先）。 */
  function resolveAll(scope) {
    const map = new Map()
    for (const source of sources) {
      if (typeof source.getAll !== 'function') continue
      try {
        for (const tool of toArray(source.getAll(scope))) {
          if (tool && typeof tool.name === 'string') map.set(tool.name, tool)
        }
      } catch (error) {
        onLog('source-getAll-fail', { error: String((error && error.message) || error).slice(0, 200) })
      }
    }
    for (const [n, t] of own) map.set(n, t)
    return map
  }

  const root = {
    register(tool) {
      if (!tool || typeof tool.name !== 'string') throw new Error('on-demand-tools: register() requires a named tool')
      own.set(tool.name, tool)
      return () => {
        own.delete(tool.name)
      }
    },
    include(source) {
      if (!source || typeof source.get !== 'function') throw new Error('on-demand-tools: include() requires a tool source')
      sources.push(source)
      return () => {
        const i = sources.indexOf(source)
        if (i >= 0) sources.splice(i, 1)
      }
    },
    resolveAll,
    /**
     * 执行侧的解析：allow 限制之外不做任何过滤，因此休眠工具也能被 execute 解析到。
     * 走定向查找（source.get），与原生 registry 的 registered() 同构。
     */
    get(toolName, scope) {
      if (allowSet !== null && !allowSet.has(toolName)) return undefined
      const ownHit = own.get(toolName)
      if (ownHit !== undefined) return ownHit
      for (let i = sources.length - 1; i >= 0; i--) {
        const source = sources[i]
        if (typeof source.get !== 'function') continue
        try {
          const hit = source.get(toolName, scope)
          if (hit !== undefined) return hit
        } catch (error) {
          onLog('source-get-fail', { name: toolName, error: String((error && error.message) || error).slice(0, 160) })
        }
      }
      // 兜底：只实现 getAll 的源
      for (let i = sources.length - 1; i >= 0; i--) {
        const source = sources[i]
        if (typeof source.get === 'function' || typeof source.getAll !== 'function') continue
        try {
          const hit = toArray(source.getAll(scope)).find((tool) => tool && tool.name === toolName)
          if (hit !== undefined) return hit
        } catch {
          /* ignore */
        }
      }
      return undefined
    },
    /** 声明侧：模型只看到这一份。 */
    getAll(scope) {
      if (beforeDeclare) beforeDeclare(scope)
      return [...resolveAll(scope).values()].filter(
        (tool) => (allowSet === null || allowSet.has(tool.name)) && isResident(tool.name, scope),
      )
    },
  }
  return root
}

/* ── 工具定义（不 import @deepseek-ai/dsh-tools；profile 里解析不到该包） ── */

const textOutput = () => ({
  schema: { type: 'object', additionalProperties: true, properties: {}, required: [] },
  render: (_args, value) => [{ type: 'text', text: String((value && value.text) || '') }],
})

function clip(text, max = 100) {
  const s = String(text || '').replace(/\s+/g, ' ').trim()
  return s.length > max ? s.slice(0, max) + '…' : s
}

/* ── run_tool 长结果续读 ─────────────────────────────────── */

export function makeResultCursor(id, offset) {
  return `odt1:${id}:${offset}`
}

/** @returns {{id: string, offset: number} | null} */
export function parseResultCursor(cursor) {
  const match = /^odt1:([a-f0-9]{32}):(\d+)$/.exec(String(cursor || '').trim())
  if (!match) return null
  const offset = Number(match[2])
  if (!Number.isSafeInteger(offset) || offset < 0) return null
  return { id: match[1], offset }
}

/** 不从 UTF-16 surrogate pair 中间切开；返回实际使用的区间。 */
function safePageSlice(text, offset, limit) {
  const total = text.length
  let start = Math.max(0, Math.min(Number(offset) || 0, total))
  if (start > 0 && start < total) {
    const code = text.charCodeAt(start)
    if (code >= 0xdc00 && code <= 0xdfff) start += 1
  }
  let end = Math.min(total, start + Math.max(1, Number(limit) || DEFAULT_MAX_RESULT_CHARS))
  if (end > start && end < total) {
    const code = text.charCodeAt(end - 1)
    if (code >= 0xd800 && code <= 0xdbff) end -= 1
  }
  // 极端小的页大小也不能一页零进展。
  if (end <= start) end = Math.min(total, start + 2)
  return { start, end, chunk: text.slice(start, end) }
}

function pruneResultCache(now = Date.now()) {
  try {
    for (const name of fs.readdirSync(RESULT_CACHE_DIR)) {
      if (!/^[a-f0-9]{32}\.json$/.test(name)) continue
      const file = path.join(RESULT_CACHE_DIR, name)
      try {
        if (now - fs.statSync(file).mtimeMs > RESULT_CACHE_TTL_MS) fs.unlinkSync(file)
      } catch {
        /* 单个缓存清理失败不影响主流程 */
      }
    }
  } catch {
    /* 缓存目录尚不存在 */
  }
}

function saveResultCache(text, sessionId, label = '') {
  fs.mkdirSync(RESULT_CACHE_DIR, { recursive: true })
  pruneResultCache()
  const now = Date.now()
  for (let attempt = 0; attempt < 3; attempt++) {
    const id = randomBytes(16).toString('hex')
    const file = path.join(RESULT_CACHE_DIR, `${id}.json`)
    try {
      fs.writeFileSync(
        file,
        JSON.stringify({
          v: 1,
          id,
          sessionId,
          label,
          createdAt: now,
          expiresAt: now + RESULT_CACHE_TTL_MS,
          text,
        }),
        { encoding: 'utf8', flag: 'wx' },
      )
      return id
    } catch (error) {
      if (error && error.code === 'EEXIST') continue
      throw error
    }
  }
  throw new Error('无法创建续读缓存文件')
}

function loadResultCache(id, sessionId) {
  if (!RESULT_CACHE_ID_RE.test(String(id || ''))) throw new Error('无效的续读 cursor。')
  const file = path.join(RESULT_CACHE_DIR, `${id}.json`)
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    throw new Error('续读结果不存在或已被清理；请重新调用目标工具。')
  }
  let record
  try {
    record = JSON.parse(raw)
  } catch {
    throw new Error('续读缓存损坏；请重新调用目标工具。')
  }
  if (!record || record.v !== 1 || record.id !== id || typeof record.text !== 'string') {
    throw new Error('续读缓存无效；请重新调用目标工具。')
  }
  if (record.sessionId !== sessionId) throw new Error('续读 cursor 不属于当前会话。')
  if (Number.isFinite(record.expiresAt) && Date.now() > record.expiresAt) {
    try { fs.unlinkSync(file) } catch { /* ignore */ }
    throw new Error('续读结果已过期；请重新调用目标工具。')
  }
  return record
}

/** 生成带完整性标记的一页；页内正文最多 pageSize 字符，标记另计。 */
export function renderResultPage(record, offset, pageSize) {
  const { start, end, chunk } = safePageSlice(record.text, offset, pageSize)
  const total = record.text.length
  const more = end < total
  const banner = more
    ? `[on-demand-tools] 结果未完整返回：本页正文为第 ${start + 1}–${end} 字符，共 ${total} 字符。未读完全部前不要对未显示内容下结论。`
    : `[on-demand-tools] 结果已完整返回：本页正文为第 ${start + 1}–${end} 字符，共 ${total} 字符。`
  const tail = more
    ? `\n\n[on-demand-tools] 还有 ${total - end} 字符未显示。继续读取（不会重新执行目标工具）：\nrun_tool({ cursor: "${makeResultCursor(record.id, end)}" })`
    : ''
  return {
    text: `${banner}\n---\n${chunk}${tail}`,
    complete: !more,
    total,
    start,
    end,
  }
}

/** 宽松解析目标工具参数：对象直接用，JSON 串尝试解析，其余归为 {}。 */
function parseInner(raw) {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
      return { input: raw }
    } catch {
      return { input: raw }
    }
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw
  return {}
}

/**
 * 防御性解包：某些调用路径会把参数再包一层 `{ arguments: {...} }`。
 * 若外层只有 arguments 一个键，就把它当作真正的参数对象。
 */
function unwrapArgs(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return {}
  const keys = Object.keys(args)
  if (keys.length === 1 && keys[0] === 'arguments') {
    const inner = args.arguments
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) return inner
  }
  return args
}

/**
 * 轻量 JSON-Schema 参数校验（只为「拼错参数」止血，不做完整校验器）。
 * 只报三类硬错误：必填缺失、类型不符、枚举越界；遇到不认识的 schema 关键字直接忽略。
 * @returns 错误信息数组；空数组表示通过。
 */
export function validateArgs(args, schema, rootPath = '参数') {
  const errors = []
  const typeOf = (v) => {
    if (v === null) return 'null'
    if (Array.isArray(v)) return 'array'
    if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number'
    return typeof v
  }
  const checkType = (v, t) => {
    if (!t) return true
    if (t === 'integer') return typeof v === 'number' && Number.isInteger(v)
    if (t === 'number') return typeof v === 'number'
    if (t === 'array') return Array.isArray(v)
    if (t === 'object') return v !== null && typeof v === 'object' && !Array.isArray(v)
    return typeof v === t
  }
  const walk = (v, s, path) => {
    if (!s || typeof s !== 'object') return
    if (Array.isArray(s.enum) && !s.enum.some((e) => e === v)) errors.push(`${path} 不在枚举 ${JSON.stringify(s.enum)} 内`)
    if (s.type) {
      const types = Array.isArray(s.type) ? s.type : [s.type]
      if (!types.some((t) => checkType(v, t))) errors.push(`${path} 类型应为 ${types.join('|')}，实际为 ${typeOf(v)}`)
    }
    if (s.properties && v !== null && typeof v === 'object' && !Array.isArray(v)) {
      for (const req of Array.isArray(s.required) ? s.required : []) {
        if (v[req] === undefined) errors.push(`${path}.${req} 为必填但缺失`)
      }
      for (const [k, sub] of Object.entries(s.properties)) {
        if (v[k] !== undefined) walk(v[k], sub, `${path}.${k}`)
      }
    }
    if (s.type === 'array' && Array.isArray(v) && s.items) {
      v.forEach((item, i) => walk(item, s.items, `${path}[${i}]`))
    }
  }
  if (!schema || typeof schema !== 'object' || Object.keys(schema).length === 0) return errors
  walk(args, schema, rootPath)
  return errors
}

/* ── 插件主体 ────────────────────────────────────────────── */

export function apply(ctx, config = {}) {
  const enabled = config.enabled !== false
  log('plugin-loaded', { pid: process.pid, enabled })

  if (!enabled) {
    log('disabled-by-config', {})
    return
  }
  pruneResultCache()

  const toolsService = ctx.tools
  if (!toolsService || typeof toolsService.setRoot !== 'function') {
    log('incompatible-tools-service', {})
    return
  }

  // allow：undefined = 不限制；数组 = 白名单（元工具自动并入，否则本插件会自锁）
  let allowSet = null
  if (Array.isArray(config.allow)) {
    allowSet = new Set(config.allow.filter((n) => typeof n === 'string' && n))
    for (const meta of META_TOOLS) allowSet.add(meta)
    log('allow-configured', { count: allowSet.size })
  }

  const dormantPatterns = Array.isArray(config.dormant) ? config.dormant.filter((p) => typeof p === 'string' && p.trim()) : []
  const pinned = Array.isArray(config.pinned) ? config.pinned : [...DEFAULT_PINNED]
  const includeDirectory = config.directory !== false

  // 某些 preset 自带自己的 tool root（如官方 ptc preset 里的 tool-registry-ptc）。
  // 本插件是 Host 级、对所有 agent 生效，无法被某个 preset 单独禁用；因此在代码里按 preset 跳过，
  // 让 ptc 等 preset 的 root 正常工作，避免两个 setRoot 抢同一个 agent。默认跳过 'ptc'。
  const skipPresets = new Set(
    (Array.isArray(config.skipPresets) ? config.skipPresets : ['ptc']).filter((n) => typeof n === 'string' && n),
  )
  // run_tool 每页正文的最大字符数（可配）；超过时把完整结果写入会话缓存并分页续读。
  const maxResultChars = Number.isFinite(config.maxResultChars) && config.maxResultChars > 0 ? Math.floor(config.maxResultChars) : DEFAULT_MAX_RESULT_CHARS
  const maxBatch = Number.isFinite(config.maxBatch) && config.maxBatch > 0 ? Math.floor(config.maxBatch) : DEFAULT_MAX_BATCH

  const pinnedSet = new Set(pinned)
  const isAllowed = (name) => allowSet === null || allowSet.has(name)

  /**
   * 当前是否算"常驻可声明"。
   * 除 dormant 规则外，还有一条会话级兜底：scope 有值且已冻结工具全集时，
   * 不在冻结集合里的工具（技能注入、插件热加载等中途出现的）一律按休眠处理 → 声明集恒定 → 缓存前缀不被改写。
   */
  const isResident = (toolName, scope) => {
    if (computeDormant([toolName], { dormant: dormantPatterns, pinned }).has(toolName)) return false
    const allowed = scope && scope.id ? frozenNames.get(scope.id) : undefined
    if (allowed && newcomerHidden(toolName, allowed, pinnedSet)) {
      const key = String(scope.id) + '\u0000' + toolName
      if (!newcomerLogged.has(key)) {
        newcomerLogged.add(key)
        log('newcomer-dormant', { id: scope.id, name: toolName })
      }
      return false
    }
    return true
  }

  /** agent.id -> { root, dispose, agent }。按 id 而非对象标识做键：Scoped/代理可能给出不同对象。 */
  const installed = new Map()
  /** agent.id -> 上一次已记录的 `${total}/${declared}`，用于只在实际变化时写 tools-changed。 */
  const lastToolsCounts = new Map()

  /** agent.id -> 休眠清单段文本。会话内首次生成后冻结：之后工具全集再变（技能注入等），这段 system prompt 也不动。 */
  const frozenDirectory = new Map()

  /** agent.id -> 会话首次构建工具表时的全量工具名 Set。之后新出现的工具一律按休眠处理（见 isResident）。 */
  const frozenNames = new Map()

  /** newcomer-dormant 日志去重：agent.id + 工具名 */
  const newcomerLogged = new Set()

  const rootFor = (agent) => (agent && agent.id ? installed.get(agent.id)?.root : undefined)

  function presetIdFor(agent) {
    try {
      const ap = ctx.get && ctx.get('agentPresets')
      if (!ap) return undefined
      if (typeof ap.composedPreset === 'function' && agent.ctx) return ap.composedPreset(agent.ctx) || undefined
      if (typeof ap.presetForSession === 'function' && agent.session) return ap.presetForSession(agent.session) || undefined
    } catch {
      /* 读取 preset 失败不影响主流程 */
    }
    return undefined
  }

  function installFor(agent, source) {
    if (!agent || !agent.id || !agent.ctx) return
    if (installed.has(agent.id)) return
    const preset = presetIdFor(agent)
    if (preset && skipPresets.has(preset)) {
      log('root-skip-preset', { id: agent.id, preset })
      return
    }
    try {
      const root = createFilterRoot({ allowSet, isResident, onLog: log, beforeDeclare: ensureSnapshot })
      const dispose = agent.ctx.tools.setRoot(root)
      installed.set(agent.id, { root, dispose: typeof dispose === 'function' ? dispose : null, agent })
      const all = root.resolveAll(agent)
      // 安装瞬间**不要**记录 total/declared：此刻其它插件的工具、本插件元工具可能还没注册完，
      // 此刻记录的计数不稳定；准确口径改由首次构建工具表时的 root-snapshot 记录（见 ensureSnapshot），tools-changed 也会记稳定值。
      const dormantNames = [...all.keys()].filter((n) => isAllowed(n) && !isResident(n))
      log('root-installed', { source, id: agent.id, allowLimited: allowSet !== null, dormantCount: dormantNames.length })
    } catch (error) {
      // fail-open：保持原 root，不影响可用性；若只是暂时被占用（例如旧插件残留），做有界重试
      const message = String((error && error.message) || error)
      log('root-install-fail', { source, id: agent && agent.id, error: message.slice(0, 300) })
      scheduleRetry(agent, source)
    }
  }

  /** agent.id -> 重试次数 */
  const retries = new Map()
  const MAX_RETRIES = 5

  function scheduleRetry(agent, source) {
    if (!agent || !agent.id) return
    const used = retries.get(agent.id) || 0
    if (used >= MAX_RETRIES) {
      log('root-retry-exhausted', { id: agent.id, attempts: used })
      return
    }
    retries.set(agent.id, used + 1)
    const timer = setTimeout(() => {
      if (!installed.has(agent.id)) installFor(agent, `${source}:retry${used + 1}`)
    }, 2000 * (used + 1))
    if (timer && typeof timer.unref === 'function') timer.unref()
  }

  function uninstallFor(agent) {
    if (!agent || !agent.id) return
    const rec = installed.get(agent.id)
    if (!rec) return
    installed.delete(agent.id)
    lastToolsCounts.delete(agent.id)
    frozenDirectory.delete(agent.id)
    frozenNames.delete(agent.id)
    try {
      if (rec.dispose) rec.dispose()
      log('root-disposed', { id: agent && agent.id })
    } catch (error) {
      log('root-dispose-fail', { id: agent && agent.id, error: String((error && error.message) || error).slice(0, 200) })
    }
  }

  /** 供元工具读取的全量视图（含休眠）。 */
  function allToolsFor(agent) {
    const root = agent ? rootFor(agent) : null
    try {
      return root ? [...root.resolveAll(agent).values()] : toArray(ctx.tools.getAll(agent))
    } catch (error) {
      log('enumerate-fail', { error: String((error && error.message) || error).slice(0, 200) })
      return []
    }
  }

  function declaredNamesFor(agent) {
    try {
      const root = agent ? rootFor(agent) : null
      if (root) {
        const all = root.resolveAll(agent)
        return new Set([...all.keys()].filter((n) => isAllowed(n) && isResident(n, agent)))
      }
      return new Set(toArray(ctx.tools.getAll(agent)).map((t) => t.name))
    } catch {
      return new Set()
    }
  }

  // 首次为某 agent 真正构建工具表时冻结工具名并记录准确口径。
  // 只由 root.getAll 的 beforeDeclare 触发，不依赖 directory、list_tools 或 tools/change。
  function ensureSnapshot(agent) {
    if (!agent || !agent.id || frozenNames.has(agent.id)) return
    // 若该 agent 中途切到了 skipPresets（如 ptc），及时释放 root，把控制权交还给对应 preset 的 root。
    const preset = presetIdFor(agent)
    if (preset && skipPresets.has(preset)) {
      if (installed.has(agent.id)) {
        uninstallFor(agent)
        log('root-release-preset', { id: agent.id, preset })
      }
      return
    }
    const root = rootFor(agent)
    if (!root) return
    try {
      const all = root.resolveAll(agent)
      const names = new Set(all.keys())
      frozenNames.set(agent.id, names)
      const allowedNames = [...names].filter(isAllowed)
      const declaredCount = allowedNames.filter((n) => isResident(n, agent)).length
      log('root-snapshot', {
        id: agent.id,
        total: names.size,
        declared: declaredCount,
        dormant: allowedNames.length - declaredCount,
        blocked: names.size - allowedNames.length,
      })
    } catch {
      /* 仅日志，失败不影响会话 */
    }
  }

  /* ── 元工具 ───────────────────────────────────────────── */

  const toolDefs = [
    {
      name: 'list_tools',
      description:
        '列出或搜索可用的非元工具（受 allow 白名单限制）。常驻工具标 [常驻·直接调用]，休眠工具标 [休眠]。'
        + '不带参数返回全部可用工具名与标记；带 query 按名字/描述搜索。常驻工具直接调用，不要用 describe_tool 或 run_tool。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: { type: 'string', description: '关键词，匹配工具名或描述；省略则列出全部。' },
          limit: { type: 'integer', description: '最多返回条数，默认 60。' },
        },
      },
      output: textOutput(),
      execute(rawArgs, exec) {
        const args = unwrapArgs(rawArgs)
        const agent = exec && exec.agent
        const q = String(args.query || '').toLowerCase().trim()
        const limit = Number.isFinite(args.limit) && args.limit > 0 ? Math.floor(args.limit) : 60
        const all0 = allToolsFor(agent)
        // 诊断：确认 args 解析与 root 是否命中
        log('list-tools', {
          id: agent && agent.id,
          via: rootFor(agent) ? 'root' : 'fallback',
          resolved: all0.length,
          declared: declaredNamesFor(agent).size,
          raw: JSON.stringify(rawArgs || {}).slice(0, 160),
          limit,
          query: q,
        })
        const all = all0.filter((t) => isAllowed(t.name) && !META_TOOLS.includes(t.name))
        const declared = declaredNamesFor(agent)
        const matched = q
          ? all.filter(
              (t) => t.name.toLowerCase().includes(q) || String(t.description || '').toLowerCase().includes(q),
            )
          : all
        if (matched.length === 0) return { text: q ? `没有匹配 "${q}" 的工具。` : '当前没有可列出的工具。' }
        const dormantCount = all.filter((t) => !declared.has(t.name)).length
        const lines = [`共 ${all.length} 个工具，其中休眠 ${dormantCount} 个；本次显示 ${Math.min(matched.length, limit)} 个：`]
        for (const t of matched.slice(0, limit)) {
          lines.push(`- ${t.name}${declared.has(t.name) ? ' [常驻·直接调用]' : ' [休眠]'}: ${clip(t.description)}`)
        }
        lines.push('')
        lines.push('休眠工具看参数：describe_tool；执行：run_tool({ name, arguments })。常驻工具直接调用。')
        return { text: lines.join('\n') }
      },
    },
    {
      name: 'describe_tool',
      description: '查看休眠工具的参数 schema（紧凑 JSON，只读，不执行）。常驻工具直接调用；不要用本工具查常驻工具。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: { name: { type: 'string', description: '工具名。' } },
        required: ['name'],
      },
      output: textOutput(),
      execute(rawArgs, exec) {
        const args = unwrapArgs(rawArgs)
        const agent = exec && exec.agent
        const target = String(args.name || '')
        if (!target) throw new Error('必须提供 name')
        const id = agent && agent.id
        if (!isAllowed(target)) throw new Error(`工具 "${target}" 不在 allow 白名单内，不可调用。`)
        if (agent && declaredNamesFor(agent).has(target)) {
          log('describe-resident', { id, target })
          return { text: `工具 "${target}" 已在工具表中（常驻），直接调用即可；不返回 schema。` }
        }
        const root = agent ? rootFor(agent) : null
        const def = root ? root.get(target, agent) : ctx.tools.get(target, agent)
        if (!def) throw new Error(`找不到工具 "${target}"`)
        const text = JSON.stringify({ name: def.name, description: def.description, parameters: def.parameters || {} })
        log('describe-tool', { id, target, chars: text.length })
        return { text }
      },
    },
    {
      name: 'run_tool',
      description:
        '按名字执行工具，优先用于休眠工具；常驻工具也可以执行，但会附加“可直接调用”的提示。执行走原生管线：审批、守卫、沙箱、超时、取消信号照常生效。'
        + `单个调用用 { name, arguments }；一次最多 ${maxBatch} 个用 { calls: [{ name, arguments }, ...] }（按顺序执行，逐条返回结果）。`
        + '执行前按目标工具的 schema 校验参数。'
        + `结果超过 ${maxResultChars} 字符时会写入续读缓存并在开头标明不完整；用 run_tool({ cursor }) 读取后续页，cursor 模式不会重新执行目标工具。`,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', description: '目标工具名（单个调用时用）；常驻工具直接调用，不要走这里。' },
          arguments: { description: '目标工具的参数对象（单个调用时用）。' },
          calls: {
            type: 'array',
            description: '批量调用：每项 { name, arguments }。与 name/arguments 二选一。',
            items: {
              type: 'object',
              properties: { name: { type: 'string' }, arguments: {} },
              required: ['name'],
            },
          },
          cursor: { type: 'string', description: '续读上一页的 cursor（由未完整结果给出）。只能单独使用，不会重新执行目标工具。' },
        },
      },
      output: textOutput(),
      async execute(rawArgs, exec) {
        const args = unwrapArgs(rawArgs)
        const agent = exec && exec.agent
        const id = agent && agent.id
        const sessionId = agent && agent.id ? agent.id : '(anonymous)'
        const root = agent ? rootFor(agent) : null

        if (args.cursor !== undefined) {
          if (args.name !== undefined || args.calls !== undefined) {
            throw new Error('cursor 不能与 name/calls 同时使用。')
          }
          const parsed = parseResultCursor(args.cursor)
          if (!parsed) throw new Error('无效的续读 cursor。')
          let record
          try {
            record = loadResultCache(parsed.id, sessionId)
          } catch (error) {
            log('result-page-failed', { id, cacheId: parsed.id, error: String((error && error.message) || error).slice(0, 160) })
            throw error
          }
          const page = renderResultPage(record, parsed.offset, maxResultChars)
          log('result-page', { id, cacheId: record.id, offset: parsed.offset, chars: page.text.length, total: page.total, complete: page.complete })
          return { text: page.text }
        }

        const presentResult = (fullText, label) => {
          if (fullText.length <= maxResultChars) return { text: fullText }
          let cacheId
          try {
            cacheId = saveResultCache(fullText, sessionId, label)
          } catch (error) {
            const message = String((error && error.message) || error).slice(0, 160)
            log('result-cache-fail', { id, label, chars: fullText.length, error: message })
            return {
              text: `[on-demand-tools] 结果超过单页上限（${fullText.length} 字符），但续读缓存写入失败：${message}。以下只有前 ${maxResultChars} 字符，结果不完整。\n---\n${fullText.slice(0, maxResultChars)}`,
            }
          }
          log('result-truncated', { id, label, chars: fullText.length, pageSize: maxResultChars, cacheId })
          return { text: renderResultPage({ id: cacheId, text: fullText }, 0, maxResultChars).text }
        }

        const runOne = async (target0, rawInner) => {
          const target = String(target0 || '')
          if (!target) throw new Error('缺少工具名 name')
          const declaredNow = agent ? declaredNamesFor(agent).has(target) : false
          if (META_TOOLS.includes(target)) {
            log('call-rejected', { target, id, reason: 'meta-target' })
            throw new Error(`不要用 run_tool 调用元工具 "${target}"，直接调用它。`)
          }
          if (!isAllowed(target)) {
            log('call-rejected', { target, id, reason: 'not-allowed' })
            throw new Error(`工具 "${target}" 不在 allow 白名单内，不可调用。`)
          }
          if (declaredNow) log('declared-detour', { target, id })
          const inner = parseInner(rawInner)
          const def = root ? root.get(target, agent) : ctx.tools.get(target, agent)
          if (!def) {
            log('call-target-missing', { target, id })
            throw new Error(`找不到工具 "${target}"。用 list_tools 搜索可用工具名。`)
          }
          const argErrors = validateArgs(inner, def.parameters)
          if (argErrors.length) {
            const required = def.parameters && Array.isArray(def.parameters.required)
              ? def.parameters.required.filter((name) => typeof name === 'string')
              : []
            log('call-invalid-args', { target, id, errors: argErrors.slice(0, 5) })
            throw new Error(
              `参数校验未通过（${target}）：\n- ${argErrors.join('\n- ')}`
              + (required.length ? `\n必填参数：${required.join(', ')}。` : '')
              + `\n用 describe_tool({ name: "${target}" }) 查看正确 schema。`,
            )
          }
          const callId = 'ondemand-' + Math.random().toString(36).slice(2, 12)
          log('call-execute', { target, id, declared: declaredNow })
          // 不带 toolStep → 不受"该 step 是否声明过"限制；root.get 不过滤 → 休眠工具也能解析。
          const batch = await ctx.tools.execute({
            calls: [{ type: 'tool-call', id: callId, name: target, arguments: JSON.stringify(inner) }],
            signal: exec.signal,
            ...(agent === undefined ? {} : { agent }),
          })
          const result = batch && batch.results && batch.results[0] && batch.results[0].result
          if (!result) throw new Error(`工具 "${target}" 没有返回结果`)
          if (result.isError) {
            const message = (result.error && result.error.message) || '调用失败'
            log('call-error', { target, message: String(message).slice(0, 200) })
            throw new Error(message)
          }
          let text = toArray(result.content)
            .map((b) => (b && typeof b.text === 'string' ? b.text : JSON.stringify(b)))
            .join('\n')
          if (declaredNow) {
            text = `[on-demand-tools] "${target}" 已在工具表中（常驻）；本次按调用执行。下次直接调用即可。\n${text}`
          }
          log('call-ok', { target, chars: text.length, id })
          return text
        }

        const callsInput = Array.isArray(args.calls) ? args.calls : null
        if (callsInput) {
          if (callsInput.length === 0) throw new Error('calls 不能为空')
          if (callsInput.length > maxBatch) {
            log('call-rejected', { id, reason: 'batch-over-limit', count: callsInput.length, maxBatch })
            throw new Error(`一次最多批量 ${maxBatch} 个调用（本次 ${callsInput.length} 个）；请拆成更小批量。`)
          }
          const parts = []
          for (const c of callsInput) {
            const name = c && (c.name || c.tool)
            try {
              parts.push(`### ${name} ✅\n${await runOne(name, c && c.arguments)}`)
            } catch (error) {
              parts.push(`### ${name} ❌\n${String((error && error.message) || error)}`)
            }
          }
          return presentResult(parts.join('\n\n'), `batch:${callsInput.length}`)
        }
        if (!args.name) throw new Error('必须提供 name，或用 calls 批量调用')
        return presentResult(await runOne(args.name, args.arguments), String(args.name))
      },
    },
  ]

  ctx.effect(function* registerMetaTools() {
    for (const definition of toolDefs) {
      try {
        yield ctx.tools.register(definition)
      } catch (error) {
        log('register-fail', { name: definition.name, error: String((error && error.message) || error).slice(0, 200) })
      }
    }
  }, 'on-demand-tools: meta tools')

  /* ── 休眠清单段（每会话冻结：首次生成后不再随工具全集变化，保证前缀稳定） ── */

  if (includeDirectory) {
    try {
      ctx.systemPrompt.section({
        name: 'on-demand-tools:directory',
        order: 4950,
        interpolate: false,
        text: ({ scope }) => {
          const agent = scope
          if (!agent) return ''
          const cacheKey = agent.id || '(anonymous)'
          const frozen = frozenDirectory.get(cacheKey)
          if (frozen !== undefined) return frozen
          const all = allToolsFor(agent)
          const declared = declaredNamesFor(agent)
          const dormant = all.filter((t) => isAllowed(t.name) && !META_TOOLS.includes(t.name) && !declared.has(t.name))
          if (dormant.length === 0) {
            frozenDirectory.set(cacheKey, '')
            log('directory-frozen', { id: agent.id, dormant: 0, chars: 0 })
            return ''
          }
          const lines = [
            '## Tools on demand (Dormant tools)',
            'The tool table declared for this session is fixed. The tools below are **not in the table but are callable**, in any directory or task — **no need to switch or distinguish scenarios**.',
            'When a capability you need is not in the current table, do not give up or use a worse substitute. Discover and call it on demand (these run through the native pipeline: approval, sandbox, timeout and cancellation apply as usual):',
            '1. Search: `list_tools({ query })` searches all allowed non-meta tools by keyword. `[休眠]` tools need this discovery; `[常驻·直接调用]` tools are already directly callable.',
            '2. Inspect: `describe_tool({ name })` returns the compact parameter schema for dormant tools only. For resident tools, use the schema already in your tool table; do not call `describe_tool` on them.',
            '3. Execute: `run_tool({ name, arguments })` for dormant tools. Call resident tools directly; `run_tool` still accepts them but adds a reminder. Arguments are validated against the schema first; missing-required or wrong-type arguments fail fast with a clear message.',
            `4. Batch: \`run_tool({ calls: [{ name, arguments }, ...] })\` (<=${maxBatch}, sequential, per-item results).`,
            '5. Long results are paged: an incomplete result starts with `结果未完整返回` and gives a next cursor. Call `run_tool({ cursor })` until the first line says `结果已完整返回`. Cursor reads never re-run the tool. Do not draw conclusions about omitted content while a result is incomplete.',
            '',
            'Tools enabled later by a skill are kept dormant here too (the declared tool table is frozen for this session): find them with `list_tools({ query })`, inspect with `describe_tool`, then call via `run_tool`.',
            '',
          ]
          for (const t of dormant.slice(0, 120)) lines.push(`- \`${t.name}\`: ${clip(t.description, 60)}`)
          if (dormant.length > 120) lines.push(`- …另有 ${dormant.length - 120} 个，用 list_tools 查看`)
          const text = lines.join('\n')
          frozenDirectory.set(cacheKey, text)
          log('directory-frozen', { id: agent.id, dormant: dormant.length, chars: text.length })
          return text
        },
      })
      log('directory-installed', {})
    } catch (error) {
      log('directory-fail', { error: String((error && error.message) || error).slice(0, 200) })
    }
  }

  /* ── 只读查看命令 /tools（GUI 勾选面板的只读前身；输出当前常驻/休眠 + 可复制 YAML） ── */
  /*    /lazy 作为旧名保留为别名，避免已有习惯失效。 */

  try {
    const commands = ctx.get && ctx.get('commands')
    if (commands && typeof commands.register === 'function') {
      ctx.effect(function* registerToolsCommand() {
        const handler = async (invocation) => {
            const agent = invocation && invocation.agent
            const preset = agent ? (presetIdFor(agent) || '(未绑定)') : '(无会话)'
            const all = agent ? allToolsFor(agent).filter((t) => isAllowed(t.name)) : []
            const declared = agent ? declaredNamesFor(agent) : new Set()
            const residentAll = [...declared].sort()
            const residentBusiness = residentAll.filter((n) => !META_TOOLS.includes(n))
            const dormant = all.map((t) => t.name).filter((n) => !META_TOOLS.includes(n) && !declared.has(n)).sort()
            const yaml = [
              'config:',
              '  pinned:',
              ...residentBusiness.map((n) => `    - ${n}`),
              '  dormant:',
              ...[...dormantPatterns].map((p) => `    - '${p}'`),
              '  skipPresets:',
              ...[...skipPresets].map((p) => `    - ${p}`),
              `  allow: ${allowSet ? "[...]" : 'null'}`,
              `  maxResultChars: ${maxResultChars}`,
              `  maxBatch: ${maxBatch}`,
            ]
            return {
              kind: 'success',
              text: [
                `preset: ${preset}`,
                `常驻（${residentAll.length}，含元工具 ${META_TOOLS.length}）：${residentAll.join(', ') || '(无)'}`,
                `休眠（${dormant.length}）：${dormant.join(', ') || '(无)'}`,
                '',
                '可复制到 cordis.patch.yml 的片段（dormant 为规则，非展开名）：',
                '```yaml',
                ...yaml,
                '```',
              ].join('\n'),
            }
        }
        yield commands.register({
          name: 'tools',
          description: '只读查看 on-demand-tools：当前 preset、常驻/休眠工具清单，以及可复制进 cordis.patch.yml 的 YAML 片段。',
          handler,
        })
        // 旧命令名（改名前的 /lazy）保留为别名
        yield commands.register({
          name: 'lazy',
          description: '（旧名，等同 /tools）只读查看 on-demand-tools 的常驻/休眠清单与 YAML 片段。',
          handler,
        })
      }, 'on-demand-tools: /tools command')
    }
  } catch (error) {
    log('command-register-fail', { error: String((error && error.message) || error).slice(0, 200) })
  }

  /* ── 只读信息路由（供插件详情页只读面板读取当前配置 + 最近会话快照） ── */
  // 面板(client.js)走同源 GET /api/dsh-on-demand-tools/info 读取；只读、只含非敏感配置与工具名。
  // 改名前的 /api/dsh-lazy-root/* 作为兼容别名保留（旧客户端半体在重启前仍可能请求它）。
  // 准入：交给宿主 WebRoute 认证（0.4 起默认 auth: 'required'）。0.4 已移除
  // connection.requestRejection()，不能再把非回环的已认证请求降级成 403。
  try {
    const writeJson = (res, status, body) => {
      try {
        res.writeHead(status, {
          'content-type': 'application/json; charset=utf-8',
          'referrer-policy': 'no-referrer',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        })
        res.end(JSON.stringify(body))
      } catch {
        /* ignore */
      }
    }
    const readJsonBody = async (req, maxBytes = 256 * 1024) => {
      const chunks = []
      let size = 0
      try {
        for await (const chunk of req) {
          size += chunk.length
          if (size > maxBytes) return undefined
          chunks.push(chunk)
        }
      } catch {
        return undefined
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined
      } catch {
        return undefined
      }
    }
    // 把「勾选结果」写成配置：pinned = 勾选(常驻)集；dormant = 现有规则 + 未被现有规则覆盖的未勾选名。
    // 保留 enabled/directory/skipPresets/allow/maxResultChars（来自 inherited/current 的展开）。
    const saveConfig = async (resident, dormantNames) => {
      const entry = ctx.fiber && ctx.fiber.entry
      const editor = ctx.get && ctx.get('configEditor')
      if (entry === undefined || !editor || typeof editor.edit !== 'function') {
        throw new Error('当前 profile 无法保存配置（configEditor 或 entry 不可用）')
      }
      await editor.edit(entry, (current, inherited) => {
        const base = { ...(inherited || {}), ...(current || {}) }
        const existingDormant = Array.isArray(base.dormant) ? base.dormant : [...dormantPatterns]
        const uncovered = dormantNames.filter((n) => !existingDormant.some((p) => matchesPattern(n, p)))
        const nextDormant = [...existingDormant]
        for (const n of uncovered) if (!nextDormant.includes(n)) nextDormant.push(n)
        return { ...base, pinned: [...resident], dormant: nextDormant }
      })
    }
    const buildInfo = () => {
      const cfg = {
        enabled: enabled !== false,
        directory: includeDirectory,
        pinned: [...pinned],
        dormant: [...dormantPatterns],
        skipPresets: [...skipPresets],
        allow: allowSet ? [...allowSet] : null,
        maxResultChars,
        maxBatch,
      }
      let snapshot = null
      try {
        let latest = null
        for (const rec of installed.values()) latest = rec
        if (latest && latest.root && latest.agent) {
          const agent = latest.agent
          const allNames = [...latest.root.resolveAll(agent).values()].map((tool) => tool.name).filter(isAllowed)
          const declared = declaredNamesFor(agent)
          snapshot = buildSnapshot({
            allNames,
            declared,
            metaTools: META_TOOLS,
            preset: presetIdFor(agent) || null,
            id: agent && agent.id,
          })
        }
      } catch {
        /* 快照只作锦上添花，失败不影响配置返回 */
      }
      return { ok: true, config: cfg, snapshot }
    }
    ctx.inject(['webServer'], (webCtx) => {
      webCtx.effect(() => {
        const server = webCtx.webServer
        if (!server || typeof server.register !== 'function') return () => {}
        const infoHandler = (req, res) => {
            if (req.method !== 'GET') {
              writeJson(res, 405, { error: 'method not allowed' })
              return
            }
            try {
              writeJson(res, 200, buildInfo())
            } catch (error) {
              writeJson(res, 500, { error: String((error && error.message) || error) })
            }
        }
        const disposeInfo = server.register({
          kind: 'exact',
          path: '/api/dsh-on-demand-tools/info',
          handler: infoHandler,
        })
        const disposeInfoLegacy = server.register({
          kind: 'exact',
          path: '/api/dsh-lazy-root/info',
          handler: infoHandler,
        })
        const cleanNames = (list) =>
          Array.isArray(list)
            ? [...new Set(list.filter((n) => typeof n === 'string' && n.trim()).map((n) => n.trim()))].slice(0, 500)
            : []
        const saveHandler = async (req, res) => {
            if (req.method !== 'POST') {
              writeJson(res, 405, { error: 'method not allowed' })
              return
            }
            const body = await readJsonBody(req)
            if (body === undefined) {
              writeJson(res, 400, { error: 'invalid JSON body' })
              return
            }
            const resident = cleanNames(body.resident)
            const dormantNames = cleanNames(body.dormant)
            if (resident.length === 0 && dormantNames.length === 0) {
              writeJson(res, 400, { error: 'resident 与 dormant 不能同时为空' })
              return
            }
            try {
              await saveConfig(resident, dormantNames)
              log('config-save', { pin: resident.length, dormant: dormantNames.length })
              writeJson(res, 200, { ok: true, applied: true, pin: resident.length, dormant: dormantNames.length })
            } catch (error) {
              const message = String((error && error.message) || error)
              log('config-save-fail', { error: message.slice(0, 240) })
              writeJson(res, 500, { error: message })
            }
        }
        const disposeSave = server.register({
          kind: 'exact',
          path: '/api/dsh-on-demand-tools/save',
          handler: saveHandler,
        })
        const disposeSaveLegacy = server.register({
          kind: 'exact',
          path: '/api/dsh-lazy-root/save',
          handler: saveHandler,
        })
        log('info-route-installed', {})
        return () => {
          try { disposeInfo() } catch { /* ignore */ }
          try { disposeSave() } catch { /* ignore */ }
          try { disposeInfoLegacy() } catch { /* ignore */ }
          try { disposeSaveLegacy() } catch { /* ignore */ }
        }
      }, 'on-demand-tools: info+save routes')
    })
  } catch (error) {
    log('info-route-fail', { error: String((error && error.message) || error).slice(0, 200) })
  }

  /* ── 生命周期 ──────────────────────────────────────────── */

  try {
    const agents = ctx.get && ctx.get('agents')
    if (agents && typeof agents.list === 'function') {
      for (const agent of agents.list() || []) installFor(agent, 'existing')
    }
  } catch (error) {
    log('list-agents-fail', { error: String((error && error.message) || error).slice(0, 200) })
  }

  try {
    ctx.on('agent/created', (payload) => {
      installFor((payload && (payload.agent || payload)) || null, 'created')
    })
    ctx.on('agent/disposed', (payload) => {
      uninstallFor((payload && (payload.agent || payload)) || null)
    })
    ctx.on('tools/change', () => {
      // dormant 由规则实时求值，无需重建 root；工具全集变化时记录一次稳定口径（逐 agent 核对）
      try {
        const agents = ctx.get && ctx.get('agents')
        const list = agents && typeof agents.list === 'function' ? (agents.list() || []) : []
        for (const agent of list) {
          const root = rootFor(agent)
          if (root) {
            const total = root.resolveAll(agent).size
            const declared = declaredNamesFor(agent).size
            const key = `${total}/${declared}`
            if (lastToolsCounts.get(agent.id) !== key) {
              lastToolsCounts.set(agent.id, key)
              log('tools-changed', { id: agent && agent.id, total, declared })
            }
          }
        }
      } catch {
        /* ignore */
      }
    })
  } catch (error) {
    log('listener-fail', { error: String((error && error.message) || error).slice(0, 200) })
  }

  // 卸载时清掉所有 agent 的 root 选择
  ctx.effect(() => () => {
    for (const record of [...installed.values()]) {
      try {
        if (record.dispose) record.dispose()
      } catch (error) {
        log('cleanup-dispose-fail', { error: String((error && error.message) || error).slice(0, 160) })
      }
    }
    installed.clear()
  }, 'on-demand-tools: cleanup')
}
