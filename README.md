# @liuiis/dsh-on-demand-tools

[English](README.en.md) | 简体中文

DeepSeek Harness（DSH）的工具按需加载插件：将低频工具设为**休眠**，不再把它们的 schema 声明给模型；需要时仍可通过 `list_tools` / `describe_tool` / `run_tool` 搜索、查看参数并调用。插件同时减少会话中途工具表和系统提示的变化，以提高 prompt cache 前缀的稳定性。

> 兼容性：声明支持 DSH `0.4.x`（`engines.dsh: ^0.4.0-rc.1`）；已在 Windows 的 DSH Desktop `0.4.0-rc.1` 验证，其他平台尚未验证。

## 功能概览

- **按需声明**：休眠工具不占用 `tools` 数组中的 schema，但仍保留在工具全集中。
- **原生执行**：`run_tool` 通过 `ctx.tools.execute` 调用目标工具，审批、守卫、沙箱、超时和取消信号仍由 DSH 原生管线处理。
- **更稳定的会话前缀**：首次建立快照后，新出现且未显式 `pinned` 的工具默认休眠；休眠工具目录段在会话内冻结，包括空目录。
- **长结果分页**：超过单页上限的文本写入本地续读缓存，使用 cursor 读取后续页，不会重新执行目标工具。
- **批量调用**：一次顺序执行多个工具，并逐项返回结果。
- **可视化配置**：侧边栏面板按类别展示工具，支持设置常驻/休眠并写回 `cordis.patch.yml`。

## 工作原理

插件安装一个自定义 tool root，将“声明给模型”和“按名解析执行”分开：

- `getAll(scope)` 过滤休眠工具，控制模型可见的工具表；
- `get(name, scope)` 仍解析允许使用的休眠工具，因此可以按需执行；
- `list_tools`、`describe_tool`、`run_tool` 三个元工具始终常驻。

这是一种**减少前缀变化**的机制，不是缓存命中的绝对保证。显式 `pinned` 的新工具、工具删除、配置变更或插件重载仍可能改变工具表或系统提示。

## 安装

```powershell
# 从 npm 安装
dsh plugin --profile desktop add @liuiis/dsh-on-demand-tools

# 或从本地目录 / tarball 安装
dsh plugin --profile desktop add D:\path\to\dsh-on-demand-tools
```

安装后，在「设置 → 插件」中确认 `@liuiis/dsh-on-demand-tools` 已安装并启用，且 `on-demand-tools` 条目处于启用状态。

### 默认行为

随包配置为 `dormant: []`：不会隐藏首次构建工具表时已有的工具，但会新增三个元工具。会话中途出现且未列入 `pinned` 的工具仍会自动休眠。

因此，安装本身不会减少已有工具的 schema；需要根据实际使用情况配置 `dormant`，或在侧边栏面板中选择休眠工具。

## 快速开始

推荐使用侧边栏的**工具箱图标**打开「工具按需加载」面板。勾选表示常驻，取消勾选表示休眠；保存前会二次确认，保存后写回配置并重载插件。

也可以手动编辑 profile 的 `cordis.patch.yml`。Desktop profile 的常见路径为：

```text
C:\Users\<你的用户名>\.dsh\profiles\desktop\cordis.patch.yml
```

找到或新增 `id: on-demand-tools` 条目。例如：

```yaml
- id: on-demand-tools
  name: '@liuiis/dsh-on-demand-tools'
  config:
    enabled: true
    directory: true
    # 省略 pinned 时使用内置默认常驻名单。
    dormant:
      - 'schedule_*'
      - 'zotero_*'
      - 'paper_*'
      - 'anysearch_*'
      - 'document_*'
      - plugin_doctor
      - plugin_updates
      - plugin_snapshot
    allow: null
    skipPresets:
      - ptc
    maxResultChars: 16000
    maxBatch: 100
```

建议在新会话开始前完成配置。已有会话中的下一次请求可能因工具表或系统提示变化而重建一次前缀缓存。

## 配置字段

| 字段 | 默认值 | 说明 |
|---|---|---|
| `enabled` | `true` | 是否启用插件；关闭后不接管 agent。 |
| `directory` | `true` | 是否在系统提示中注入休眠工具目录和调用说明。目录会占用少量提示词；默认开启，关闭后仍可通过 `list_tools` 发现工具。 |
| `pinned` | 内置名单 | 显式常驻工具名，优先于 `dormant`，也豁免 newcomer 自动休眠。它不是排他白名单：首次快照中未被 `dormant` 命中的其他工具仍常驻。 |
| `dormant` | `[]` | 休眠规则，支持精确名称和 `*` 通配，例如 `schedule_*`、`*_search`、`mcp__github__*`。 |
| `allow` | `null` | 声明与执行的精确名称白名单；`null` 不限制。元工具会自动加入白名单。白名单外的工具不会出现在 `list_tools`、`/tools` 和侧边栏面板中，也不能通过 `describe_tool` 或 `run_tool` 调用。 |
| `skipPresets` | `['ptc']` | 不接管这些 preset，避免与自带 tool root 的 preset 冲突。 |
| `maxResultChars` | `16000` | `run_tool` 每页**正文**的最大字符数；分页标记、分隔符和 cursor 提示不计入该上限。 |
| `maxBatch` | `100` | 单次 `run_tool({ calls })` 最多包含的调用数；超限会拒绝整批。 |

省略 `pinned` 时的内置名单为：

```text
read, read_image, write, edit, apply_patch, str_replace_editor,
glob, grep, bash, pwsh, skill, todo_write, ask_user_question,
present, subagent
```

`list_tools`、`describe_tool`、`run_tool` 始终常驻，不能被 `dormant` 隐藏。

## 元工具与调用方式

| 元工具 | 用途 |
|---|---|
| `list_tools({ query?, limit? })` | 列出或搜索 `allow` 内的非元工具，默认最多显示 60 条；标注常驻/休眠状态。结果实时读取，不受目录冻结影响。 |
| `describe_tool({ name })` | 返回休眠工具的紧凑参数 schema；对常驻工具只提示直接调用，不返回 schema。 |
| `run_tool({ name, arguments })` | 按名执行工具。执行前进行轻量参数校验，主要检查必填字段、类型和枚举，不等同于完整 JSON Schema 校验器。 |
| `run_tool({ calls: [{ name, arguments }, ...] })` | 顺序批量执行，逐项返回成功或错误；默认最多 100 项。 |
| `run_tool({ cursor })` | 读取上一页长结果的下一页；只读本地缓存，不重新执行目标工具。 |

常驻工具应直接调用。`run_tool` 也能执行常驻工具，但会附加“下次直接调用”的提示。`allow` 白名单优先：白名单外的工具不会出现在列表或面板中，也不能通过 `describe_tool` 或 `run_tool` 调用。

### 返回结果与分页

- `run_tool` 只返回文本。非文本内容块会被 JSON 化，图片不会以原生图片块返回；需要图片或其他原生结果形态的工具应保持常驻。
- 完整文本超过 `maxResultChars` 时，插件尝试将完整结果写入 `$DSH_HOME/cache/on-demand-tools/results`，再返回第一页和 cursor。
- cursor 按会话隔离，7 天后过期；跨会话或过期读取会被拒绝。过期文件在插件启动、后续缓存写入或读取该 cursor 时清理，**不保证到期时立即物理删除**。
- 缓存写入失败时只返回截断前缀和错误提示，没有可用 cursor。
- 目标工具自身已经截断的内容无法通过续读恢复。

## 如何选择常驻与休眠

### 建议常驻

- 文件读写、终端、搜索、提问等高频核心工具；
- 返回图片或依赖原生非文本结果的工具，例如 `cua_run_code`、`document_render`；
- 参数复杂、调用频繁，或你不希望增加发现与封装步骤的工具。

### 建议休眠

- 低频且 schema 较大的工具或工具组；
- 偶尔使用的编排、目标管理、定时任务、文献库和插件维护工具；
- 会话中途由技能注入、且不常直接调用的工具。

### 权衡原则

- 常驻工具的 schema 持续占用上下文，并增加缓存未命中时的预填充成本。
- 休眠工具不占用 `tools` schema，但目录仍有少量提示词开销；首次调用前通常还需要 `describe_tool`。
- 每次经 `run_tool` 调用都会多一层参数封装。很小且高频的工具通常不值得休眠。
- 应根据最近 7–14 天的真实调用记录调整，而不是只按工具数量判断。

## 缓存行为与已知限制

| 项目 | 行为或限制 |
|---|---|
| 首次快照 | 在第一次构建工具表时记录当时注册的全量工具名，并冻结休眠目录段；空目录也会冻结。 |
| 中途新增工具 | 默认休眠，除非名称显式列入 `pinned`。首次快照在第一次构建工具表时建立，与 `directory` 是否开启无关。 |
| 空目录 | 为保持系统提示不变，空目录不会额外注入调用说明；需要时使用 `list_tools` 发现后续工具。 |
| 工具删除 | 已声明工具被删除仍会改变工具表，插件不会阻止这种变化。 |
| 配置变更/重载 | 可能触发一次前缀重建；目录冻结和 newcomer 快照随后重新采样。 |
| 多会话面板 | 面板使用最近一个被插件接管的 agent 的快照，不保证代表所有并行会话；在目标会话中用 `/tools` 再核对。 |
| 原生 `allow` | 被本插件接管的 agent 使用本插件的 `allow` 配置。 |
| PTC | 默认通过 `skipPresets: ['ptc']` 跳过，不与其 tool root 冲突。 |

## 面板与命令

- 侧边栏工具箱图标 →「工具按需加载」：查看当前快照、调整常驻/休眠、复制 YAML；打开期间每 4 秒刷新一次。
- `/tools`：在目标会话中查看当前 preset、常驻/休眠名单和可复制的 YAML 片段。

## 日志与本地数据

- 日志位于 `$DSH_HOME/logs/on-demand-tools.log`（默认 `~/.dsh/logs/on-demand-tools.log`），采用 JSON Lines；超过 512 KiB 后轮转为 `.1`。
- 日志记录插件事件、工具名、会话 id 和诊断计数。`list_tools` 还会记录规范化后的 `query`，以及截断到 160 字符的 `raw` 原始参数。
- 插件不主动记录目标工具的 `arguments`，但目标工具返回的错误消息可能写入日志。
- 分页缓存以明文 JSON 保存完整工具输出，可能包含敏感内容；其位置、过期和清理行为见上文。

常用诊断事件包括 `plugin-loaded`、`root-installed`、`root-snapshot`、`directory-frozen`、`newcomer-dormant`、`tools-changed`、`call-error`、`result-truncated`、`result-page` 和 `config-save`。

## 让 Agent 帮你审查配置

可将下面的提示词粘贴到新会话：

```text
请只读审查 @liuiis/dsh-on-demand-tools 的常驻/休眠配置。
用 /tools 或 list_tools 查看非元工具；describe_tool 只用于休眠工具，常驻工具的 schema 大小无法取得时标为“未知”。
统计最近 7–14 天的真实调用次数，结合 schema 大小、返回形态和调用频率给出 pinned/dormant 建议及 YAML。
不要修改任何文件或配置，先等我确认；不要修改 allow，也不要把 ptc 从 skipPresets 删除。
```

## 卸载与回滚

```powershell
dsh plugin --profile desktop remove @liuiis/dsh-on-demand-tools
```

也可以先在「设置 → 插件」中禁用插件。若只需撤销一次配置调整，恢复调整前备份的 `cordis.patch.yml`，然后重载插件或重启 DSH。

## 开发与测试

以下命令适用于源码 checkout；npm 发布包不包含 `test/`。

```powershell
npm test
node --check index.js
node --check client.js
```

测试为离线单元测试，不加载完整 DSH，覆盖 root 语义、执行路径、通配与参数校验、快照、newcomer、Web 路由、元工具、分页、目录冻结和 `allow` 过滤。

## License

MIT
