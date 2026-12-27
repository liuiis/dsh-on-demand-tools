# @liuiis/dsh-on-demand-tools

DeepSeek Harness（DSH）的**工具按需加载**插件：声明给模型的工具表保持固定（prompt cache 友好），暂时用不到的工具「休眠」——不在工具表里、但随时可以经 `list_tools` / `describe_tool` / `run_tool` 调用，走 DSH 原生执行管线（审批、沙箱、超时、取消照常生效）。

> 适用：DSH Desktop `0.4.0-rc.1` 及以上（`engines.dsh ^0.4.0-rc.1`）。

## 它解决什么问题

DSH 每次请求都把工具定义（`tools` 数组）放在提示词最前面，而前缀缓存要求前缀逐字节不变。于是：

- **工具表里工具太多** → 每个请求都为所有工具付 schema token，哪怕这一轮只用其中一个；
- **会话中途增删工具**（例如加载一个会注册新工具的 skill）→ 工具数组变了，整段前缀缓存失效，下一次请求要把整个上下文按新 token 重读一遍。

本插件的做法：装一个自定义 tool root，把「声明」与「执行」分开——

- `getAll(scope)` 过滤掉休眠工具 → 模型看不到 → **声明集固定**；
- `get(scope)` 不过滤 → 休眠工具仍能被解析、执行 → **藏而可调**。

在此基础上还有两条保护缓存前缀的规则：

1. **休眠目录段会话内冻结**：注入系统提示的「休眠工具清单」在每个会话首次构建工具表时生成一次，之后不再变化；
2. **会话中途新出现的工具默认休眠**（0.1.0 起）：首次构建时记下全量工具名；之后才出现的工具（技能注入、热加载插件等）一律不进入声明集，除非你在 `pinned` 里显式点名。

## 安装

```powershell
# npm 安装
dsh plugin --profile desktop add @liuiis/dsh-on-demand-tools

# 或从本地目录 / tarball 安装
dsh plugin --profile desktop add D:\path\to\dsh-on-demand-tools
```

安装后确认 `@liuiis/dsh-on-demand-tools` 已进入 profile 的 `dsh.profile.bundles`（用插件管理器或侧边栏面板安装会自动处理），重启 DSH 或在「设置 → 插件」里启用。

**默认是安全的**：随包的默认配置只把插件打开，`dormant: []` —— 不隐藏任何工具，除多出 3 个元工具外与不装时一致。要省 token / 稳缓存，需要你配置哪些工具休眠（见下文）。

## 快速开始

配置文件是 profile 的 `cordis.patch.yml`（`C:\Users\<你>\.dsh\profiles\desktop\cordis.patch.yml`），找到或新增 `id: on-demand-tools` 条目：

```yaml
- id: on-demand-tools
  name: '@liuiis/dsh-on-demand-tools'
  config:
    enabled: true
    directory: true
    pinned:            # 常驻：始终声明给模型，直接调用
      - read
      - write
      - edit
      - apply_patch
      - glob
      - grep
      - pwsh
      - skill
      - todo_write
      - ask_user_question
      - present
      - web_search
      - web_fetch
      - job_output
      - job_kill
      - job_list
      - cordis_inspect
      - plugin_manager
      - cua_run_code      # 例：需要图片返回的热工具
    dormant:           # 休眠：不在工具表，但可经 run_tool 调用；支持 * 通配
      - 'schedule_*'
      - 'zotero_*'
      - 'paper_*'
      - 'anysearch_*'
      - workflow
      - plugin_doctor
      - plugin_updates
      - plugin_snapshot
      - create_goal
      - update_goal
      - get_goal
      - reference_verify
      - save_paste
      - load_workspace_dependencies
      - subagent
      - subagent_fork
      - send_message
      - list_agents
      - wait_agent
      - list_subagent_models
      - 'document_*'
    allow: null
    skipPresets:
      - ptc
    maxResultChars: 16000
    maxBatch: 100
```

改完后**新会话**生效；在已有会话里改配置会让下一次请求重建一次前缀缓存（一次性成本，见「设计取舍」）。

不想手写 YAML：点侧边栏的**工具箱图标**打开「工具按需加载」面板——按类别列出全部工具，勾选常驻/休眠，保存时会二次确认并写回 `cordis.patch.yml`（插件随即重载）。也可以对 Agent 说 `/tools` 查看当前名单和可复制的 YAML 片段。

## 配置字段

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 关掉后插件不接管任何 agent |
| `directory` | `true` | 是否在系统提示里注入休眠工具清单（名字 + 极短描述 + 用法） |
| `pinned` | 内置默认列表 | **常驻**工具名（精确名）。不在 `dormant` 规则里、也不在 `pinned` 里的工具默认是常驻的——所以通常只需要配置 `pinned` 或 `dormant` 之一；同时写时 `pinned` 优先。省略 `pinned` 时使用内置默认：`read, read_image, write, edit, apply_patch, str_replace_editor, glob, grep, bash, pwsh, skill, todo_write, ask_user_question, present, subagent` |
| `dormant` | `[]` | **休眠**规则：工具名或 glob（`schedule_*`、`*_search`、`mcp__github__*`）。命中的工具不声明给模型，但可调用 |
| `allow` | `null` | 白名单：`null` 不限制；数组则只有列出的名字可声明、可调用（元工具自动并入） |
| `skipPresets` | `['ptc']` | 遇到这些 preset（自带 tool root，如官方 `ptc`）时不接管，避免两个 `setRoot` 抢同一个 agent |
| `maxResultChars` | `16000` | `run_tool` 每页正文的最大字符数；超过时完整结果进入续读缓存，以 cursor 分页返回 |
| `maxBatch` | `100` | 一次 `run_tool({calls})` 最多包含的目标数；超过整批拒绝并提示拆批 |

**元工具恒常驻**：`list_tools`、`describe_tool`、`run_tool` 永不休眠、不能被 `dormant` 命中。

## 怎么选：哪些工具常驻，哪些休眠

核心权衡：**常驻** = 每请求都为它的 schema 付 token（命中缓存后仍有上下文占用），但模型直接调用；**休眠** = 零常驻成本，但模型要先 `list_tools` 找到 → `describe_tool` 看参数（每个工具首次一次）→ `run_tool` 调用（每次一步，结果被压成文本；长结果会自动分页并可续读）。

### 建议常驻

- **每轮都会用的核心工具**：`read`、`read_image`、`write`、`edit`、`apply_patch`、`glob`、`grep`、`pwsh`/`bash`、`skill`、`todo_write`、`ask_user_question`、`present`；
- **结果带图片 / 非文本块的工具**：`cua_run_code`（截图）、`document_render` 等——`run_tool` 只返回文本，非文本块会被 `JSON.stringify` 后截断，**走 run_tool 会丢图**。这类工具只要你会用，就常驻；
- **你实际高频调用的工具**：参数复杂、容易在信封里拼错、或者一个会话要调好几次的。

### 建议休眠

- **低频 + schema 大**的整类工具：`schedule_*`、`zotero_*`、`paper_*`、`anysearch_*`、`workflow`、`plugin_doctor` / `plugin_updates` / `plugin_snapshot`、`create_goal` / `update_goal` / `get_goal`、`reference_verify`、`save_paste`、`load_workspace_dependencies`；
- **子代理编排系列**（`subagent`、`subagent_fork`、`send_message`、`wait_agent`、`list_agents`、`list_subagent_models`）：不常编排就休眠；
- **技能才启用的工具**（如 `document_*`）：本来就默认休眠（见下），不必常驻。

### 经验法则

1. **一个工具一个会话用 ≥2–3 次，或 schema > 1,000 字符且经常用 → 常驻**；一天用不到一次、schema 又大 → 休眠。
2. **别为了省小钱藏小工具**：每次经 `run_tool` 调用都多一层信封 + 可能一次 `describe_tool`；schema 只有几百字符的工具休眠省的 token 还不够多跑一轮的。休眠优先挑 schema 大、调用少的。
3. **先量再用**：翻会话日志统计最近 7–14 天每个工具的真实调用次数，别凭感觉。可以让 Agent 帮你算（下一节的提示词）。
4. **改名单要趁早**：`pinned`/`dormant` 变化会在下一次请求让前缀缓存重建一次（成本 ≈ 当时整个上下文重读）。在新会话开始前改好最省。
5. **技能注入的工具默认休眠**：加载 `office` 之类的 skill 时，它新加进工具表的工具（`document_*`）不会改变声明集，所以**不会再破缓存**；模型靠提示里的那句说明去 `list_tools({query})` 找。如果你把这类工具显式写进 `pinned`，它们在技能加载时会被直接声明——常用才这么做（会破一次缓存）。

## 给 AI 的提示词：让 Agent 帮你配置

把下面这段直接粘贴给你的 DSH Agent（可放在新会话开头）：

```text
请帮我配置 @liuiis/dsh-on-demand-tools（工具按需加载）插件的常驻 / 休眠名单。

背景：本插件把声明给模型的工具表固定住。`pinned` 里的工具常驻（直接调用）；`dormant` 规则命中的工具休眠（不在工具表里，但可经 list_tools / describe_tool / run_tool 调用）。休眠省 schema token，但调用多一步（首次 describe_tool，之后每次 run_tool）；run_tool 只回文本，非文本块会被转成 JSON；长结果自动分页，cursor 续读不会重跑工具。需要图片 / 原生结果的工具不要休眠。改名单会让下一次请求重建一次前缀缓存，尽量一次改好。

请按以下步骤做：
1. 读 profile 的 cordis.patch.yml 里 `id: on-demand-tools` 条目，列出当前 pinned / dormant / allow / skipPresets / maxResultChars / maxBatch。
2. 查看当前全部工具（`/tools` 命令，或调用 list_tools），记下每个工具的名字、schema 大小（describe_tool 返回的字符数）与用途。
3. 统计最近 7–14 天会话日志里每个工具的实际调用次数（会话文件在 ~/.dsh/sessions/<workspace>/<session>/session.v4.jsonl.zstd，多帧 zstd；没有数据就说明是估算）。
4. 给出建议名单并用表格列出：工具 / 组 → 建议常驻还是休眠 → 调用次数 → schema 字符数 → 理由。
   - pinned：每轮核心工具（文件读写、终端、搜索、提问、todo）、需要图片或原生返回的工具（如 cua_run_code）、调用频繁的工具；
   - dormant：低频且 schema 大的工具类，可用 glob（如 schedule_*、zotero_*、paper_*、anysearch_*、subagent 等）；
   - 元工具 list_tools / describe_tool / run_tool 由插件强制常驻，不用列。
   估算改完后每请求工具表的 token 变化。
5. 先备份 package.json 与 cordis.patch.yml，再按我确认的名单修改（或先给 YAML 片段让我确认，不要直接改）。改完校验 YAML 可解析、pinned 里没有拼错的名字。
6. 最后告诉我：改了什么、为什么、下次请求可能有一次前缀重建、如何回滚（备份路径）。

约束：不要删工具、不要改其它插件的配置；不确定的工具先保持现状；不要改 allow（保持 null）；不要把 ptc 从 skipPresets 里删掉。
```

一句话版（想省事时）：

```text
帮我看看 @liuiis/dsh-on-demand-tools 现在的常驻/休眠名单合不合理：统计最近两周每个工具的调用次数和 schema 大小，给出 pinned/dormant 调整建议和 YAML，先别改，等我确认。
```

## 模型侧：休眠工具怎么被调用

| 元工具 | 作用 |
|---|---|
| `list_tools({query?, limit?})` | 列出/搜索**全部**工具；常驻标 `[常驻·直接调用]`，休眠标 `[休眠]`；实时读取，不受目录冻结影响 |
| `describe_tool({name})` | 只返回休眠工具的紧凑参数 schema；常驻工具只收到“直接调用、不返回 schema”的提示 |
| `run_tool({name, arguments})` | 执行休眠工具；常驻工具仍可执行但结果前会附“可直接调用”的提示。执行前校验参数，错误会列出必填字段 |
| `run_tool({calls:[{name,arguments},...]})` | 批量：≤100 个（`maxBatch`），顺序执行，逐条返回 |
| `run_tool({cursor})` | 读取上一页长结果的下一页；只读本地缓存，不重新执行目标工具 |

- 执行走 `ctx.tools.execute`（原生管线）：审批、守卫、沙箱、超时、取消信号照常生效。
- 第一次调某个休眠工具前模型需要 `describe_tool` 拿参数；之后同一会话里 schema 已在上下文中，可以只发 `run_tool`。
- `run_tool` 结果超过 `maxResultChars` 时，开头会标明“结果未完整返回”并给出 cursor；模型继续 `run_tool({cursor})` 直到开头显示“结果已完整返回”。完整文本按会话写入 `$DSH_HOME/cache/on-demand-tools/results`，保留 7 天；cursor 不匹配会话或过期会被拒绝。目标工具自身已经截断的内容无法由本插件恢复。
- 系统提示里的休眠清单段（`directory: true` 时）列出休眠工具的**名字 + 60 字符短描述**和五步用法；它在会话内冻结，新出现的工具靠 `list_tools` 现查。

## 观测与日志

- 日志：`$DSH_HOME/logs/on-demand-tools.log`（默认 `~/.dsh/logs/on-demand-tools.log`），JSON 行，超过 512 KiB 轮转为 `.1`；只记事件、工具名、会话 id，不记参数内容。
- 常用事件：`plugin-loaded`、`root-installed`、`root-snapshot`（首次构建工具表的准确口径 `total/declared/dormant`）、`directory-frozen`、`newcomer-dormant`（某工具被自动休眠）、`tools-changed`（仅计数变化时记）、`list-tools`、`describe-tool` / `describe-resident`、`call-execute` / `call-ok` / `call-error` / `call-invalid-args`、`declared-detour`、`call-rejected`、`result-truncated` / `result-page` / `result-page-failed` / `result-cache-fail`、`config-save`。
- 命令：`/tools`（旧名 `/lazy`）打印当前 preset、常驻/休眠清单与可复制的 YAML 片段。
- 面板：侧边栏工具箱图标 →「工具按需加载」；打开期间每 4 秒自动刷新，新增工具会自动并入（按默认规则补勾）。
- HTTP（仅本机回环）：`GET /api/dsh-on-demand-tools/info`、`POST /api/dsh-on-demand-tools/save`。

## 设计取舍与已知限制

| 项 | 说明 |
|---|---|
| 一次安装成本 | 多出 3 个元工具 → 既有长会话第一次会全量重读一次（新会话几乎无感）；之后稳定 |
| 元工具常驻 | 3 个小工具，约几百 token，换来全部休眠工具 schema 不常驻 |
| 休眠清单段 | 会话内冻结；新工具不在段里，靠 `list_tools` 现查 |
| 多一轮往返 | 休眠工具首次要 `describe_tool`；之后每次 `run_tool` 一层信封 |
| 参数拼装 | `run_tool` 的 `arguments` 要传对象；已加执行前 schema 校验，报错会提示去 `describe_tool` |
| 结果形态 | `run_tool` 只回文本：非文本块 `JSON.stringify` 后并入；每页正文最多 `maxResultChars`（默认 16000），超出时自动分页并给出 cursor，完整结果可从本地 7 天缓存续读（按会话隔离）。图片类工具（`cua_run_code`、`document_render`）仍建议常驻，别走 `run_tool` |
| 中途新工具 | 默认休眠（newcomer 规则）；`pinned` 显式点名的新工具例外（会改工具表） |
| 只防新增不防删除 | 已声明工具若会话中途消失，工具数组变小仍会破一次缓存 |
| 配置变更 | 改 `pinned`/`dormant` 或启停插件，下一次请求会重建一次前缀缓存 |
| 重载/新会话 | 目录冻结与 newcomer 快照按会话/重载重新采样 |
| 替换原生 root | 被接管的 agent 原生 `allow` 配置不再生效（本插件自带 `allow`） |
| PTC | `skipPresets: ['ptc']`：`ptc` preset 自带 `tool-registry-ptc`，本插件不接管 |
| 平台 | Windows 桌面版 DSH 0.4.0-rc.1；其它平台未验证 |

## 常见问题

**装了没效果？** 默认配置不隐藏任何工具。配置 `dormant` 或到面板勾选休眠并保存，新会话生效。

**模型说找不到某个工具？** 它休眠了。让模型 `list_tools({query:"名字"})` → `describe_tool` → `run_tool`；或者把它加入 `pinned`（需要新会话或接受一次前缀重建）。

**为什么改了配置后第一条消息变慢/变贵？** 工具数组变了，前缀缓存重建一次；之后恢复命中。

**技能加载后模型看不到新工具？** 这是有意设计（避免破缓存）：工具仍然注册了，只是休眠；系统提示里有一句静态说明，模型用 `list_tools` 就能找到。想直接声明就把工具名加进 `pinned`。

**会不会把我的工具搞丢？** 不会。休眠工具一直在工具全集里，可经 `run_tool` 调用；关掉插件即恢复原生行为。

**怎么卸载 / 回滚？**

```powershell
dsh plugin --profile desktop remove @liuiis/dsh-on-demand-tools
```

或恢复改配置前备份的 `cordis.patch.yml` / `package.json`。

## 开发与测试

```powershell
node test/root.test.mjs          # 32 项：root 语义 / allow / dormant
node test/execute-path.test.mjs  # 8 项：执行路径
node test/features.test.mjs      # 18 项：通配 / 参数校验
node test/snapshot.test.mjs      # 12 项：快照口径
node test/newcomer.test.mjs      # 8 项：newcomer 规则
# 或：npm test
```

纯离线单测，不加载 DSH。

## License

MIT
