# @liuiis/dsh-on-demand-tools

English | [简体中文](README.md)

On-demand tool loading for DeepSeek Harness (DSH): mark infrequently used tools as **dormant** so their schemas are no longer declared to the model, then discover, inspect, and call them through `list_tools` / `describe_tool` / `run_tool` when needed. The plugin also reduces mid-session changes to the tool table and system prompt, helping keep the prompt-cache prefix stable.

> Compatibility: declares support for DSH `0.4.x` (`engines.dsh: ^0.4.0-rc.1`). Verified with DSH Desktop `0.4.0-rc.1` on Windows; other platforms have not been verified.

## Features

- **On-demand declarations**: dormant tools do not occupy schema space in the `tools` array but remain in the full tool registry.
- **Native execution**: `run_tool` invokes targets through `ctx.tools.execute`, preserving DSH's native approval, guard, sandbox, timeout, and cancellation pipeline.
- **A more stable session prefix**: after the initial snapshot, tools that appear later are dormant by default unless explicitly `pinned`. The dormant-tool directory is frozen for the session, including when it is empty.
- **Paged long results**: text beyond the page limit is stored in a local continuation cache. Reading a cursor does not execute the target again.
- **Batch calls**: execute multiple tools sequentially and receive per-item results.
- **Visual configuration**: a sidebar panel groups tools by category and writes resident/dormant choices back to `cordis.patch.yml`.

## How it works

The plugin installs a custom tool root that separates model declaration from name-based execution:

- `getAll(scope)` filters dormant tools from the table declared to the model;
- `get(name, scope)` still resolves dormant tools permitted by `allow`, so they can execute on demand;
- the three meta tools—`list_tools`, `describe_tool`, and `run_tool`—are always resident.

This mechanism **reduces prefix changes**; it does not guarantee cache hits. Explicitly pinned newcomers, tool removal, configuration changes, or plugin reloads can still change the tool table or system prompt.

## Installation

```powershell
# Install from npm
dsh plugin --profile desktop add @liuiis/dsh-on-demand-tools

# Or install from a local directory / tarball
dsh plugin --profile desktop add D:\path\to\dsh-on-demand-tools
```

After installation, open **Settings → Plugins** and confirm that `@liuiis/dsh-on-demand-tools` is installed and enabled, and that the `on-demand-tools` entry is active.

### Default behavior

The bundled configuration uses `dormant: []`: tools present when the initial tool table is built are not hidden, but the three meta tools are added. Tools that appear later in the session are still made dormant unless explicitly listed in `pinned`.

Installation alone therefore does not remove schemas from existing tools. Configure `dormant`, or select dormant tools in the sidebar panel, according to your actual usage.

## Quick start

The recommended approach is to open **On-demand tools** from the **toolbox icon** in the sidebar. Checked tools are resident; unchecked tools are dormant. Saving requires confirmation, writes the configuration, and reloads the plugin.

You can also edit the profile's `cordis.patch.yml` manually. A common path for the Desktop profile is:

```text
C:\Users\<your-user>\.dsh\profiles\desktop\cordis.patch.yml
```

Find or add the `id: on-demand-tools` entry. For example:

```yaml
- id: on-demand-tools
  name: '@liuiis/dsh-on-demand-tools'
  config:
    enabled: true
    directory: true
    # Omit pinned to use the built-in resident list.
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

Prefer finishing configuration before starting a new session. In an existing session, the next request may rebuild the prefix once if the tool table or system prompt changes.

## Configuration

| Field | Default | Description |
|---|---|---|
| `enabled` | `true` | Enables the plugin; when disabled, it does not take over agents. |
| `directory` | `true` | Injects the dormant-tool directory and calling instructions into the system prompt. The directory has a small prompt cost. It is enabled by default; when disabled, tools remain discoverable through `list_tools`. |
| `pinned` | Built-in list | Exact tool names that stay resident. These override `dormant` and are exempt from newcomer dormancy. This is not an exclusive allow-list: other tools in the initial snapshot remain resident unless matched by `dormant`. |
| `dormant` | `[]` | Dormancy rules using exact names or `*` globs, such as `schedule_*`, `*_search`, or `mcp__github__*`. |
| `allow` | `null` | An exact-name allow-list for both declaration and execution; `null` means unrestricted. Meta tools are added automatically. Tools outside the list do not appear in `list_tools`, `/tools`, or the sidebar panel, and cannot be inspected with `describe_tool` or executed with `run_tool`. |
| `skipPresets` | `['ptc']` | Presets that the plugin should not take over, avoiding conflicts with presets that provide their own tool root. |
| `maxResultChars` | `16000` | Maximum characters of **body text** per `run_tool` page. Banners, separators, and cursor instructions are additional. |
| `maxBatch` | `100` | Maximum calls in one `run_tool({ calls })` batch. An oversized batch is rejected as a whole. |

When `pinned` is omitted, the built-in list is:

```text
read, read_image, write, edit, apply_patch, str_replace_editor,
glob, grep, bash, pwsh, skill, todo_write, ask_user_question,
present, subagent
```

`list_tools`, `describe_tool`, and `run_tool` are always resident and cannot be hidden by `dormant`.

## Meta tools and calling

| Meta tool | Purpose |
|---|---|
| `list_tools({ query?, limit? })` | Lists or searches non-meta tools permitted by the `allow` list, showing up to 60 entries by default and marking their resident/dormant state. Results are read live and are not affected by directory freezing. |
| `describe_tool({ name })` | Returns a compact parameter schema for a dormant tool. For a resident tool, it only returns a reminder to call the tool directly. |
| `run_tool({ name, arguments })` | Executes a tool by name. Lightweight validation checks mainly required fields, types, and enums; it is not a complete JSON Schema validator. |
| `run_tool({ calls: [{ name, arguments }, ...] })` | Executes a batch sequentially and returns per-item successes or errors; up to 100 calls by default. |
| `run_tool({ cursor })` | Reads the next page of a long result from the local cache without executing the target again. |

Call resident tools directly. `run_tool` can execute them too, but prepends a reminder to call them directly next time. The `allow` list takes precedence: names outside it do not appear in lists or the panel and cannot be inspected with `describe_tool` or executed with `run_tool`.

### Results and pagination

- `run_tool` returns text only. Non-text content blocks are JSON-serialized, and images are not returned as native image blocks. Keep tools that require images or other native result forms resident.
- When the full text exceeds `maxResultChars`, the plugin attempts to store it in `$DSH_HOME/cache/on-demand-tools/results` and returns the first page with a cursor.
- Cursors are isolated by session and expire after 7 days. Cross-session or expired reads are rejected. Expired files are cleaned when the plugin starts, when another result is cached, or when that cursor is read; **physical deletion exactly at expiry is not guaranteed**.
- If caching fails, only a truncated prefix and an error notice are returned; no usable cursor is available.
- Pagination cannot recover content that the target tool has already truncated.

## Choosing resident versus dormant tools

### Prefer resident

- High-frequency core tools for files, shells, search, and user interaction;
- Tools that return images or depend on native non-text results, such as `cua_run_code` and `document_render`;
- Tools with complex parameters, frequent calls, or workflows where discovery and wrapper overhead is undesirable.

### Prefer dormant

- Infrequently used tools or tool groups with large schemas;
- Occasional orchestration, goal, scheduling, reference-library, and plugin-maintenance tools;
- Tools injected mid-session by a skill that you rarely call directly.

### Trade-offs

- A resident tool's schema continuously occupies context and adds prefill cost when the cache is missed.
- A dormant tool does not occupy `tools` schema space, but its directory entry still has a small prompt cost. The first call usually requires `describe_tool` as well.
- Every `run_tool` call adds an argument wrapper. Small, frequently used tools are usually poor dormancy candidates.
- Base adjustments on actual calls from the last 7–14 days, not merely on the number of installed tools.

## Cache behavior and known limitations

| Item | Behavior or limitation |
|---|---|
| Initial snapshot | Records the full set of registered tool names when the tool table is first built and freezes the dormant directory, including an empty directory. |
| Mid-session newcomers | Dormant by default unless explicitly listed in `pinned`. The initial snapshot is established when the tool table is first built, independent of whether `directory` is enabled. |
| Empty directory | No calling instructions are injected, so the system prompt remains unchanged. Use `list_tools` to discover tools that appear later. |
| Tool removal | Removing a declared tool still changes the tool table; the plugin does not prevent this. |
| Configuration changes/reloads | May rebuild the prefix once. Directory freezing and the newcomer snapshot are then sampled again. |
| Multi-session panel | The panel uses the snapshot from the most recently attached agent and does not necessarily represent every concurrent session. Confirm with `/tools` in the target session. |
| Native `allow` | Agents managed by this plugin use the plugin's own `allow` configuration. |
| PTC | Skipped by default through `skipPresets: ['ptc']`, avoiding a tool-root conflict. |

## Panel and command

- Sidebar toolbox icon → **On-demand tools**: inspect the current snapshot, change resident/dormant choices, and copy YAML. The panel refreshes every 4 seconds while open.
- `/tools`: shows the current preset, resident/dormant lists, and a copyable YAML snippet for the target session.

## Logs and local data

- Logs are written to `$DSH_HOME/logs/on-demand-tools.log` (by default, `~/.dsh/logs/on-demand-tools.log`) as JSON Lines and rotated to `.1` after exceeding 512 KiB.
- Entries contain plugin events, tool names, session ids, and diagnostic counts. `list_tools` also records the normalized `query` and the raw input as `raw`, truncated to 160 characters.
- The plugin does not intentionally log a target tool's `arguments`, but error messages returned by target tools may be written to the log.
- Pagination caches contain complete tool output in plaintext JSON and may contain sensitive data. Their location, expiry, and cleanup behavior are described above.

Common diagnostic events include `plugin-loaded`, `root-installed`, `root-snapshot`, `directory-frozen`, `newcomer-dormant`, `tools-changed`, `call-error`, `result-truncated`, `result-page`, and `config-save`.

## Ask an agent to review your configuration

You can paste this prompt into a new session:

```text
Review my @liuiis/dsh-on-demand-tools resident/dormant configuration read-only.
Use /tools or list_tools to inspect non-meta tools. Use describe_tool only for dormant tools; mark schema size as “unknown” when it is unavailable for a resident tool.
Measure actual calls over the last 7–14 days and recommend pinned/dormant changes and YAML based on schema size, result shape, and call frequency.
Do not modify any files or configuration before I confirm. Leave allow unchanged and keep ptc in skipPresets.
```

## Uninstall and rollback

```powershell
dsh plugin --profile desktop remove @liuiis/dsh-on-demand-tools
```

You can also disable the plugin in **Settings → Plugins**. To undo a configuration change, restore the backup of `cordis.patch.yml`, then reload the plugin or restart DSH.

## Development and tests

These commands apply to a source checkout; the npm package does not include `test/`.

```powershell
npm test
node --check index.js
node --check client.js
```

The tests run offline without loading a full DSH instance. They cover root semantics, execution paths, globs and argument validation, snapshots, newcomers, web routes, meta tools, pagination, directory freezing, and `allow` filtering.

## License

MIT
