# Changelog

## 0.1.0 — 2026-12-27

首个公开发布版本。

### 功能

- **工具按需加载**：尽量保持声明给模型的工具表稳定（对 prompt cache 友好）；休眠工具不占用每请求的 schema，但可经 `list_tools` / `describe_tool` / `run_tool` 调用。执行走 DSH 原生管线，审批、沙箱、超时、取消照常生效。
- **稳定的会话前缀**：休眠工具目录段在每个会话内冻结；会话中途新出现的工具（技能注入、热加载插件等）默认进入休眠，除非在 `pinned` 里显式点名。
- **长结果分页续读**：`run_tool` 每页正文默认最多 16,000 字符；超出时完整结果写入 `$DSH_HOME/cache/on-demand-tools/results`（按会话隔离，保留 7 天），`run_tool({ cursor })` 只读取下一页，不会重新执行目标工具。
- **批量调用**：`run_tool({ calls })` 一次最多 100 个目标（`maxBatch`），超过整批拒绝并提示拆批。
- **侧边栏面板与 `/tools` 命令**：按类别查看 `allow` 白名单内的工具、勾选常驻 / 休眠并写回 profile 的 `cordis.patch.yml`，附带可复制的 YAML 片段。

### 兼容性

- 需要 DSH Desktop `0.4.x`（`engines.dsh: ^0.4.0-rc.1`）；已在 `0.4.0-rc.1` 验证。
- 随包默认配置不会隐藏首次构建工具表时已有的工具（`dormant: []`）；会话中途新增且未列入 `pinned` 的工具仍会自动休眠。需要主动隐藏已有工具时，自行配置 `dormant` 或在面板中勾选。

### 配置项

- `enabled`、`directory`、`pinned`、`dormant`、`allow`、`skipPresets`、`maxResultChars`（默认 16000）、`maxBatch`（默认 100）。
