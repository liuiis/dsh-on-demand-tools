/**
 * dsh-on-demand-tools — 浏览器半体（侧边栏面板：通用分类 + 勾选写配置 + 自动刷新 + 保存二次确认）。
 * 位置：sidebar.panellist 图标(id=on-demand-tools) + main 面板(key=on-demand-tools)。
 * 分类：内置官方工具按功能分几类；插件新增工具按「名称命名空间前缀」归组（工具对象无插件元数据，
 *       MCP 工具按 `mcp__<server>__*` 的 server 归组）。元工具锁定不可移除。
 * 数据/写入：GET /api/dsh-on-demand-tools/info、POST /api/dsh-on-demand-tools/save。不 import 宿主 Client 包；只用主题 token。
 */
window.__ModuleLoader__.load({
  id: '@liuiis/dsh-on-demand-tools',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const CSS = [
      '.ondemand-main{height:100%;box-sizing:border-box;overflow:auto;padding:18px 22px;color:var(--dsw-alias-label-primary);font:inherit}',
      '.ondemand-inner{display:flex;flex-direction:column;gap:12px;max-width:960px;min-width:0}',
      '.ondemand-head{display:flex;flex-direction:column;gap:4px}',
      '.ondemand-title{margin:0;font-size:18px;line-height:1.35;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.ondemand-hint{margin:0;font-size:13px;line-height:1.55;color:var(--dsw-alias-label-secondary)}',
      '.ondemand-note{margin:0;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary)}',
      '.ondemand-chips{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
      '.ondemand-chip{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;border:.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.ondemand-chip b{color:var(--dsw-alias-label-primary);font-weight:600}',
      '.ondemand-cta{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:12px;position:sticky;top:0;z-index:2}',
      '.ondemand-confirm{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 12px;border:.5px solid var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-bg-layer-1);border-radius:12px}',
      '.ondemand-confirmText{font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-primary);flex:1;min-width:200px}',
      '.ondemand-sectionTitle{margin:6px 0 0;font-size:13px;font-weight:700;line-height:20px;color:var(--dsw-alias-label-secondary)}',
      '.ondemand-card{border:.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:12px;padding:10px 14px;display:flex;flex-direction:column;gap:8px;min-width:0}',
      '.ondemand-card-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.ondemand-card-title{margin:0;font-size:13.5px;font-weight:600;line-height:22px;color:var(--dsw-alias-label-primary)}',
      '.ondemand-count{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.ondemand-spacer{flex:1}',
      '.ondemand-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;padding:0 12px;border:none;border-radius:8px;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff);font:inherit;font-size:12px;line-height:18px;white-space:nowrap;cursor:pointer}',
      '.ondemand-btn:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary))}',
      '.ondemand-btn:disabled{opacity:.45;cursor:not-allowed}',
      '.ondemand-btnGhost{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;height:24px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l2);border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;line-height:16px;white-space:nowrap;cursor:pointer}',
      '.ondemand-btnGhost:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.ondemand-btnGhost:disabled{opacity:.45;cursor:not-allowed}',
      '.ondemand-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:2px 14px}',
      '.ondemand-check{display:flex;align-items:center;gap:8px;padding:3px 4px;border-radius:6px;font-size:12.5px;line-height:20px;color:var(--dsw-alias-label-primary);cursor:pointer;min-width:0}',
      '.ondemand-check:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.ondemand-check input[type=checkbox]{width:15px;height:15px;margin:0;flex:none;cursor:pointer;accent-color:var(--dsw-alias-brand-primary)}',
      '.ondemand-check.ondemand-locked{cursor:default;color:var(--dsw-alias-label-secondary)}',
      '.ondemand-check.ondemand-locked:hover{background:transparent}',
      '.ondemand-check.ondemand-locked input{cursor:not-allowed;accent-color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary))}',
      '.ondemand-check span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--ds-font-family-code,monospace)}',
      '.ondemand-tagLock{font-size:10.5px;line-height:16px;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary));border:.5px solid var(--dsw-alias-border-l1);border-radius:5px;padding:0 5px;flex:none}',
      '.ondemand-ok{font-size:12px;line-height:18px;color:var(--dsw-alias-state-success-primary);margin:0}',
      '.ondemand-err{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary);white-space:pre-wrap}',
      '.ondemand-warn{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-warn-primary)}',
      '.ondemand-loading{font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary);padding:8px 0}',
      '.ondemand-pre{margin:0;padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-l1);font-family:var(--ds-font-family-code,monospace);font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary);white-space:pre;overflow:auto;max-height:300px}',
    ].join('\n')

    let styleEl
    function ensureStyle() {
      if (document.getElementById('dsh-on-demand-tools-style')) return
      styleEl = document.createElement('style')
      styleEl.id = 'dsh-on-demand-tools-style'
      styleEl.textContent = CSS
      document.head.appendChild(styleEl)
    }

    const NS = 'ondemand'
    const ZH = {
      'title': '工具按需加载',
      'hint': '勾选=常驻（模型可见），取消=休眠（藏起来，用 run_tool 调）。元工具始终常驻、不可移除。保存会改写本插件的 cordis.patch.yml 并重启插件。',
      'autoRefresh': '自动刷新', 'lastAt': '上次', 'btnRefresh': '刷新',
      'chipDeclared': '常驻', 'chipDormant': '休眠', 'chipTotal': '共',
      'allResident': '全部常驻', 'allDormant': '全部休眠',
      'btnSave': '保存配置', 'btnSaving': '保存中…',
      'confirmText': '保存会改写本插件的 cordis.patch.yml 并重启插件（工具表下次请求生效），确定写入？',
      'confirmOk': '确认写入', 'confirmCancel': '取消',
      'saveOk': '已保存。插件将按新配置重启，工具表在下次请求生效（可能触发一次前缀重建）。',
      'saveFail': '保存失败：',
      'loading': '加载中…', 'loadFail': '读取配置失败：',
      'noSnapshot': '宿主当前没有活跃会话，拿不到工具全集；先开一个会话再回来。',
      'secBuiltin': '内置工具', 'secPlugin': '插件工具', 'pluginNote': '插件工具按名称命名空间前缀归组（工具对象不含插件元数据；MCP 按 server 归组）。',
      'metaGroup': '元工具（始终常驻、不可移除）', 'locked': '锁定',
      'cat_resident': '常驻', 'cat_total': '共',
      'secPinned': '常驻（pinned）', 'secDormant': '休眠规则（dormant）', 'secSkip': '跳过 preset（skipPresets）',
      'btnCopyYaml': '复制 YAML', 'copied': '已复制', 'copyFail': '复制失败',
      'yamlHead': '当前配置（cordis.patch.yml 片段）：', 'empty': '（空）',
      'ocat_files': '文件与编辑', 'ocat_shell': '终端', 'ocat_web': '网页与检索', 'ocat_jobs': '后台任务',
      'ocat_interact': '交互与技能', 'ocat_orchestration': '子代理与编排', 'ocat_goal': '目标', 'ocat_schedule': '定时任务',
      'ocat_runtime': '插件 / 运行时', 'ocat_cua': '电脑操作',
    }
    const EN = {
      'title': 'On-demand tools',
      'hint': 'Checked = resident (model sees it), unchecked = dormant (hidden, callable via run_tool). Meta tools are always resident and cannot be removed. Saving rewrites cordis.patch.yml and restarts the plugin.',
      'autoRefresh': 'Auto-refresh', 'lastAt': 'updated', 'btnRefresh': 'Refresh',
      'chipDeclared': 'resident', 'chipDormant': 'dormant', 'chipTotal': 'total',
      'allResident': 'All resident', 'allDormant': 'All dormant',
      'btnSave': 'Save configuration', 'btnSaving': 'Saving…',
      'confirmText': 'Saving rewrites this plugin’s cordis.patch.yml and restarts it (the tool table applies on the next request). Write now?',
      'confirmOk': 'Write', 'confirmCancel': 'Cancel',
      'saveOk': 'Saved. The plugin restarts with the new config; the table applies on the next request (may trigger one prefix rebuild).',
      'saveFail': 'Save failed: ',
      'loading': 'Loading…', 'loadFail': 'Failed to load config: ',
      'noSnapshot': 'No active session, so the tool universe is unavailable; open a session and come back.',
      'secBuiltin': 'Built-in tools', 'secPlugin': 'Plugin tools', 'pluginNote': 'Plugin tools are grouped by name-namespace prefix (tool objects carry no plugin metadata; MCP groups by server).',
      'metaGroup': 'Meta tools (always resident, not removable)', 'locked': 'locked',
      'cat_resident': 'resident', 'cat_total': 'of',
      'secPinned': 'Resident (pinned)', 'secDormant': 'Dormant rules', 'secSkip': 'Skipped presets',
      'btnCopyYaml': 'Copy YAML', 'copied': 'Copied', 'copyFail': 'Copy failed',
      'yamlHead': 'Current config (cordis.patch.yml snippet):', 'empty': '(empty)',
      'ocat_files': 'Files & editing', 'ocat_shell': 'Shell', 'ocat_web': 'Web & search', 'ocat_jobs': 'Background jobs',
      'ocat_interact': 'Interaction & skills', 'ocat_orchestration': 'Sub-agents & orchestration', 'ocat_goal': 'Goals', 'ocat_schedule': 'Schedules',
      'ocat_runtime': 'Plugins / runtime', 'ocat_cua': 'Computer use',
    }
    let t = (key) => (ZH[key] !== undefined ? ZH[key] : key)
    function installI18n(ctx) {
      try {
        ctx.inject(['locale'], (c) => {
          const dz = c.locale.register(NS, 'zh', ZH)
          const de = c.locale.register(NS, 'en', EN)
          const bound = c.locale.bind(NS)
          t = (key) => bound(key)
          return () => { de(); dz(); t = (key) => (ZH[key] !== undefined ? ZH[key] : key) }
        })
      } catch { /* fallback */ }
    }

    /* 内置官方工具 → 功能分类（官方工具各安装一致；未列出者视为插件工具） */
    const OFFICIAL = {
      read: 'files', write: 'files', edit: 'files', apply_patch: 'files', glob: 'files', grep: 'files', read_image: 'files', str_replace_editor: 'files',
      pwsh: 'shell', bash: 'shell',
      web_search: 'web', web_fetch: 'web',
      job_output: 'jobs', job_kill: 'jobs', job_list: 'jobs',
      todo_write: 'interact', ask_user_question: 'interact', present: 'interact', skill: 'interact',
      subagent: 'orchestration', subagent_fork: 'orchestration', list_agents: 'orchestration', wait_agent: 'orchestration', send_message: 'orchestration', list_subagent_models: 'orchestration', workflow: 'orchestration',
      get_goal: 'goal', create_goal: 'goal', update_goal: 'goal',
      schedule_create: 'schedule', schedule_list: 'schedule', schedule_view: 'schedule', schedule_edit: 'schedule',
      cordis_inspect: 'runtime', plugin_manager: 'runtime',
      cua_run_code: 'cua',
    }
    const OFFICIAL_CATS = ['files', 'shell', 'web', 'jobs', 'interact', 'orchestration', 'goal', 'schedule', 'runtime', 'cua']

    function officialCat(n) { return OFFICIAL[n] }
    function pluginGroup(n) {
      if (n.startsWith('mcp__')) { const p = n.split('__'); return 'MCP: ' + (p[1] || 'server') }
      const m = n.match(/^([A-Za-z0-9]+)_/)
      return m ? m[1] : '（其他）'
    }

    function q(s) { return /[*:\s#'"]/.test(String(s)) ? "'" + String(s).replace(/'/g, "''") + "'" : String(s) }
    function yamlOf(cfg) {
      const lines = ['config:']
      lines.push('  enabled: ' + (cfg.enabled !== false ? 'true' : 'false'))
      lines.push('  directory: ' + (cfg.directory !== false ? 'true' : 'false'))
      lines.push('  pinned:')
      for (const n of cfg.pinned || []) lines.push('    - ' + q(n))
      lines.push('  dormant:')
      for (const p of cfg.dormant || []) lines.push('    - ' + q(p))
      lines.push('  skipPresets:')
      for (const p of cfg.skipPresets || []) lines.push('    - ' + p)
      lines.push('  allow: ' + (Array.isArray(cfg.allow) ? '\n' + cfg.allow.map((n) => '    - ' + q(n)).join('\n') : 'null'))
      lines.push('  maxResultChars: ' + Number(cfg.maxResultChars || 16000))
      lines.push('  maxBatch: ' + Number(cfg.maxBatch || 100))
      return lines.join('\n')
    }
    async function copyText(text) {
      try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true } } catch { /* */ }
      try {
        const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'
        document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); document.body.removeChild(ta); return ok
      } catch { return false }
    }
    function fmtTime(ms) {
      if (!ms) return '—'
      try { const d = new Date(ms); const p = (x) => String(x).padStart(2, '0'); return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` } catch { return '—' }
    }
    function CheckRow(name, checked, onChange, locked) {
      return h('label', { className: 'ondemand-check' + (locked ? ' ondemand-locked' : ''), key: 'ck-' + name, title: name },
        h('input', { type: 'checkbox', checked: checked === true, disabled: locked === true, onChange: locked ? undefined : () => onChange(name) }),
        h('span', null, name),
        locked ? h('span', { className: 'ondemand-tagLock' }, t('locked')) : null)
    }

    function Panel() {
      const [state, setState] = React.useState({ phase: 'loading', data: null, error: '', sel: {}, lastAt: 0 })
      const [save, setSave] = React.useState({ phase: 'idle', msg: '' })
      const [confirming, setConfirming] = React.useState(false)
      const [copyState, setCopyState] = React.useState('idle')

      const pull = React.useCallback((merge) => {
        let alive = true
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
        fetch('/api/dsh-on-demand-tools/info', { credentials: 'same-origin', headers: { accept: 'application/json' }, signal: ctrl ? ctrl.signal : undefined })
          .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
          .then(({ ok, j }) => {
            if (!alive) return
            if (!ok || !j || j.ok !== true) { if (!merge) setState((s) => ({ ...s, phase: 'error', error: (j && j.error) || 'HTTP' })); return }
            setState((s) => {
              const sel = {}
              const snap = j.snapshot
              if (snap) {
                const defaults = {}
                for (const n of snap.resident || []) defaults[n] = true
                for (const n of snap.dormant || []) defaults[n] = false
                const prev = merge ? s.sel : {}
                for (const n of Object.keys(defaults)) sel[n] = prev[n] !== undefined ? prev[n] : defaults[n]
              }
              return { phase: 'ready', data: j, error: '', sel, lastAt: Date.now() }
            })
          })
          .catch((e) => { if (alive && !merge) setState((s) => ({ ...s, phase: 'error', error: String((e && e.message) || e) })) })
        return () => { alive = false; try { ctrl && ctrl.abort() } catch { /* */ } }
      }, [])

      React.useEffect(() => {
        const stop = pull(false)
        const timer = setInterval(() => pull(true), 4000)
        const onVis = () => { if (typeof document !== 'undefined' && document.visibilityState === 'visible') pull(true) }
        try { document.addEventListener('visibilitychange', onVis) } catch { /* */ }
        return () => { stop && stop(); clearInterval(timer); try { document.removeEventListener('visibilitychange', onVis) } catch { /* */ } }
      }, [pull])

      const d = state.data
      const cfg = d && d.config ? d.config : null
      const snap = d && d.snapshot ? d.snapshot : null
      const names = snap ? Object.keys(state.sel).sort() : []
      const metaNames = snap && Array.isArray(snap.meta) ? snap.meta : []
      // 计数完全由实时工具数组长度计算（无写死、不依赖服务端预算字段）：
      const residentList = (snap && Array.isArray(snap.resident)) ? snap.resident : []
      const dormantList = (snap && Array.isArray(snap.dormant)) ? snap.dormant : []
      const declaredCount = residentList.length + metaNames.length // 已声明 = 非元常驻 + 元工具
      const dormantCount = dormantList.length
      const totalCount = declaredCount + dormantCount // 恒等：常驻 + 休眠 = 共
      const dirty = snap ? names.filter((n) => (state.sel[n] === true) !== ((snap.resident || []).includes(n))).length : 0

      const toggle = (name) => setState((s) => ({ ...s, sel: { ...s.sel, [name]: !s.sel[name] } }))
      const setAll = (val) => setState((s) => { const sel = {}; for (const n of Object.keys(s.sel)) sel[n] = val; return { ...s, sel } })
      const setGroup = (pred, val) => setState((s) => { const sel = { ...s.sel }; for (const n of Object.keys(sel)) if (pred(n)) sel[n] = val; return { ...s, sel } })

      const doSave = () => {
        if (!names.length) return
        setConfirming(false)
        const resident = names.filter((n) => state.sel[n] === true)
        const dormant = names.filter((n) => state.sel[n] !== true)
        setSave({ phase: 'saving', msg: '' })
        fetch('/api/dsh-on-demand-tools/save', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ resident, dormant }),
        })
          .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
          .then(({ ok, j }) => { if (!ok || !j || j.ok !== true) { setSave({ phase: 'error', msg: (j && j.error) || 'HTTP' }); return } setSave({ phase: 'ok', msg: t('saveOk') }); pull(false) })
          .catch((e) => setSave({ phase: 'error', msg: String((e && e.message) || e) }))
      }
      const onCopy = () => { if (!cfg) return; copyText(yamlOf(cfg)).then((ok) => { setCopyState(ok ? 'copied' : 'fail'); setTimeout(() => setCopyState('idle'), 1500) }) }

      const groupCard = (titleKey, titleText, list, pred) => {
        if (!list.length) return null
        const res = list.filter((n) => state.sel[n] === true).length
        return h('div', { className: 'ondemand-card', key: 'g-' + (titleText || titleKey) },
          h('div', { className: 'ondemand-card-head' },
            h('h4', { className: 'ondemand-card-title' }, titleText || t(titleKey)),
            h('span', { className: 'ondemand-count' }, `${t('cat_resident')} ${res} / ${t('cat_total')} ${list.length}`),
            h('div', { className: 'ondemand-spacer' }),
            h('button', { type: 'button', className: 'ondemand-btnGhost', onClick: () => setGroup(pred, true) }, t('allResident')),
            h('button', { type: 'button', className: 'ondemand-btnGhost', onClick: () => setGroup(pred, false) }, t('allDormant'))),
          h('div', { className: 'ondemand-grid' }, list.map((n) => CheckRow(n, state.sel[n], toggle, false))))
      }

      // 内置工具：按功能分类
      const builtinCards = snap ? OFFICIAL_CATS.map((cat) => {
        const list = names.filter((n) => officialCat(n) === cat)
        return groupCard('ocat_' + cat, null, list, (n) => officialCat(n) === cat)
      }) : []

      // 插件工具：按命名前缀归组
      const pluginNames = names.filter((n) => !metaNames.includes(n) && !officialCat(n))
      const pluginMap = new Map()
      for (const n of pluginNames) { const g = pluginGroup(n); if (!pluginMap.has(g)) pluginMap.set(g, []); pluginMap.get(g).push(n) }
      const pluginGroups = [...pluginMap.keys()].sort((a, b) => a.localeCompare(b))
      const pluginCards = snap ? pluginGroups.map((g) => groupCard(null, g, pluginMap.get(g).slice().sort(), (n) => pluginGroup(n) === g)) : []

      const metaCard = metaNames.length ? h('div', { className: 'ondemand-card', key: 'meta' },
        h('div', { className: 'ondemand-card-head' }, h('h4', { className: 'ondemand-card-title' }, t('metaGroup')), h('span', { className: 'ondemand-count' }, String(metaNames.length))),
        h('div', { className: 'ondemand-grid' }, [...metaNames].sort().map((n) => CheckRow(n, true, () => {}, true)))) : null

      const roCards = cfg ? [
        h('div', { className: 'ondemand-card', key: 'pin' },
          h('div', { className: 'ondemand-card-head' }, h('h4', { className: 'ondemand-card-title' }, t('secPinned')), h('span', { className: 'ondemand-count' }, String((cfg.pinned || []).length))),
          h('div', { className: 'ondemand-chips' }, (cfg.pinned || []).map((n) => h('span', { className: 'ondemand-chip', key: n }, n)))),
        h('div', { className: 'ondemand-card', key: 'dor' },
          h('div', { className: 'ondemand-card-head' }, h('h4', { className: 'ondemand-card-title' }, t('secDormant')), h('span', { className: 'ondemand-count' }, String((cfg.dormant || []).length))),
          h('div', { className: 'ondemand-chips' }, (cfg.dormant || []).map((p) => h('span', { className: 'ondemand-chip', key: p }, p)))),
        h('div', { className: 'ondemand-card', key: 'skip' },
          h('div', { className: 'ondemand-card-head' }, h('h4', { className: 'ondemand-card-title' }, t('secSkip')), h('span', { className: 'ondemand-count' }, String((cfg.skipPresets || []).length))),
          h('div', { className: 'ondemand-chips' }, (cfg.skipPresets || []).map((p) => h('span', { className: 'ondemand-chip', key: p }, p)))),
      ] : []

      const yamlCard = cfg ? h('div', { className: 'ondemand-card' },
        h('div', { className: 'ondemand-card-head' },
          h('h4', { className: 'ondemand-card-title' }, t('yamlHead')),
          h('div', { className: 'ondemand-spacer' }),
          h('button', { type: 'button', className: 'ondemand-btnGhost', onClick: onCopy }, copyState === 'copied' ? t('copied') : copyState === 'fail' ? t('copyFail') : t('btnCopyYaml'))),
        h('pre', { className: 'ondemand-pre' }, yamlOf(cfg))) : null

      const confirmBar = confirming ? h('div', { className: 'ondemand-confirm' },
        h('span', { className: 'ondemand-confirmText' }, t('confirmText')),
        h('button', { type: 'button', className: 'ondemand-btnGhost', onClick: () => setConfirming(false) }, t('confirmCancel')),
        h('button', { type: 'button', className: 'ondemand-btn', onClick: doSave }, t('confirmOk'))) : null

      return h('div', { className: 'ondemand-main' },
        h('div', { className: 'ondemand-inner' },
          h('div', { className: 'ondemand-head' }, h('h3', { className: 'ondemand-title' }, t('title')), h('p', { className: 'ondemand-hint' }, t('hint'))),
          state.phase === 'loading' && !d ? h('div', { className: 'ondemand-loading' }, t('loading')) : null,
          state.phase === 'error' ? h('p', { className: 'ondemand-err' }, t('loadFail') + state.error) : null,
          snap ? h('div', { className: 'ondemand-chips' },
            h('span', { className: 'ondemand-chip', key: 'res' }, t('chipDeclared') + ': ', h('b', null, String(declaredCount))),
            h('span', { className: 'ondemand-chip', key: 'dor' }, t('chipDormant') + ': ', h('b', null, String(dormantCount))),
            h('span', { className: 'ondemand-chip', key: 'tot' }, t('chipTotal') + ': ', h('b', null, String(totalCount))),
            h('span', { className: 'ondemand-chip', key: 'auto' }, `${t('autoRefresh')} · ${t('lastAt')} ${fmtTime(state.lastAt)}`)) : null,
          snap ? h('div', { className: 'ondemand-cta' },
            h('button', { type: 'button', className: 'ondemand-btnGhost', onClick: () => pull(true) }, t('btnRefresh')),
            h('button', { type: 'button', className: 'ondemand-btnGhost', onClick: () => setAll(true) }, t('allResident')),
            h('button', { type: 'button', className: 'ondemand-btnGhost', onClick: () => setAll(false) }, t('allDormant')),
            h('div', { className: 'ondemand-spacer' }),
            dirty > 0 ? h('span', { className: 'ondemand-count' }, '· ' + dirty) : null,
            h('button', { type: 'button', className: 'ondemand-btn', disabled: save.phase === 'saving', onClick: () => setConfirming(true) }, save.phase === 'saving' ? t('btnSaving') : t('btnSave'))) : null,
          confirmBar,
          save.phase === 'ok' ? h('p', { className: 'ondemand-ok' }, save.msg) : null,
          save.phase === 'error' ? h('p', { className: 'ondemand-err' }, t('saveFail') + save.msg) : null,
          state.phase === 'ready' && !snap ? h('p', { className: 'ondemand-warn' }, t('noSnapshot')) : null,
          snap ? h('h4', { className: 'ondemand-sectionTitle' }, t('secBuiltin')) : null,
          builtinCards,
          snap && pluginCards.length ? h('h4', { className: 'ondemand-sectionTitle' }, t('secPlugin')) : null,
          snap && pluginCards.length ? h('p', { className: 'ondemand-note' }, t('pluginNote')) : null,
          pluginCards,
          metaCard,
          roCards,
          yamlCard,
        ))
    }

    function SidebarIcon(owner) {
      const size = (owner && owner.size) || 20
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true, style: { display: 'block' } },
        h('path', { d: 'M8 8V6.4A1.6 1.6 0 0 1 9.6 4.8h4.8A1.6 1.6 0 0 1 16 6.4V8', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('rect', { x: '3.4', y: '8', width: '17.2', height: '11', rx: '2.4', stroke: 'currentColor', strokeWidth: 1.7 }),
        h('path', { d: 'M10 13.5h4', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' }))
    }

    const exports = {}
    exports.inject = ['slots']
    exports.apply = (ctx) => {
      installI18n(ctx)
      ctx.effect(() => {
        ensureStyle()
        return () => { try { styleEl && styleEl.remove() } catch { /* */ } styleEl = undefined }
      }, 'on-demand-tools: styles')
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'on-demand-tools', order: 25, label: () => t('title') }, SidebarIcon))
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'on-demand-tools' }, Panel))
    }
    return exports
  },
})
