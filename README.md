# agentfleet

[![CI](https://github.com/natu079/opencode-agentfleet/actions/workflows/ci.yml/badge.svg)](https://github.com/natu079/opencode-agentfleet/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/opencode-agentfleet)](https://www.npmjs.com/package/opencode-agentfleet)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Parallel task orchestration for OpenCode.** Give it a task; agentfleet creates an isolated git worktree, runs an OpenCode session there, verifies the result with your own checks, sends failures back to the agent until it passes, then commits and (optionally) opens a pull request.

Built as a native [OpenCode V2](https://opencode.ai) plugin: one package with a server part (orchestrator) and a TUI part (dashboard).

> agentfleet is intentionally small and focused. It is not an agent harness like oh-my-opencode; think of it as the outer loop that runs tasks to completion in the background.

日本語版: [README.ja.md](README.ja.md)

## Features

- **Worktree per task** — every task runs on its own branch (`fleet/<id>`) in a separate `git worktree`; your working copy is never touched.
- **Verification loop** — configure shell `checks` (typecheck, tests, lint). A failing check is sent back to the same OpenCode session for repair, up to `maxAttempts`.
- **Parallel queue** — tasks run concurrently according to `concurrency`.
- **TUI dashboard** — `/fleet` shows every task, live logs, cost, checks, and lets you open the session, approve permission requests, retry, cancel, or clean up worktrees.
- **Headless friendly** — every action is an RPC method, so the same engine can be driven from scripts or CI.
- **Optional PR creation** — commit + push + `gh pr create` when `autoPr` is enabled.
- **Cost and time limits** — per-task cost cap and per-attempt timeout.

## Requirements

- OpenCode **2.5.x** (built and tested against 2.5.1)
- `git`
- `gh` CLI (only when `autoPr` is enabled)
- A git remote named `origin` when using `autoPr`

## Install

Once published to npm:

```sh
opencode plugin add opencode-agentfleet
```

`opencode plugin add` installs the package and adds it to your global configuration. You can also register it manually:

```jsonc
// ~/.config/opencode/opencode.json  (global, recommended)
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-agentfleet"]
}
```

Or, before publishing / for local development, point at this directory:

```jsonc
{
  "plugins": ["/absolute/path/to/agentfleet"]
}
```

Global config is recommended so the plugin is available in every project.

## Quick start

1. Add `.opencode/agentfleet.json` to your repository (see [Configuration](#configuration)):

   ```json
   {
     "model": "opencode-go/deepseek-v4.1-flash-fast",
     "checks": ["npm run typecheck", "npm test"],
     "autoPr": false
   }
   ```

2. Start OpenCode in the repository and run the slash command:

   ```
   /fleet
   ```

3. Press `n`, describe the task, and press Enter. A worktree is created and the agent starts working.

4. Watch the list. Press `o` to open the task's session in OpenCode, `a` to approve a permission request, `x` to cancel, `r` to retry, `c` to remove a finished task and its worktree.

### TUI keys

| Key | Action |
| --- | --- |
| `n` | New task (prompt dialog) |
| `j` / `k` | Move selection |
| `o` | Open the task's OpenCode session |
| `a` | Approve a pending permission request |
| `r` | Retry a failed/cancelled task |
| `x` | Cancel a running/queued task |
| `c` | Remove the selected task and its worktree (finished tasks only) |
| `g` | Refresh |
| `q` | Back to home |

### Example dashboard

```text
 agentfleet
 /home/me/dev/web

 実行中 1  待機 1  完了 2  失敗 0  承認待ち 0  合計コスト $0.912

 ╭─ タスク一覧 (4) ──────────────────────────╮ ╭─ 選択中のタスク ─────────────────────────────────────────────────────────────╮
 │ ▸ ● 完了(検証済)  fix-login のリダイレクト… │ │ fix-login のリダイレクトループを修正                                        │
 │   ◐ 実行中        レート制限を追加           │ │ 状態        ● 完了(検証済) — チェック合格・コミット済み(ブランチは未マージ)   │
 │   ● 完了(未検証)  update docs                │ │ ブランチ    fleet/t-9f2a-1c (from main)                                     │
 │   ○ 待機中        キャッシュを有効化          │ │ 作業場所    /home/me/.local/share/agentfleet/worktrees/web/t-9f2a-1c        │
 │                                              │ │ 試行        2 / 3                                                           │
 │                                              │ │ コスト      $0.412                                                          │
 │                                              │ │ ⚠ 未マージ: ブランチ fleet/t-9f2a-1c にコミット済み(main は未変更)          │
 │                                              │ │ 検証                                                                        │
 │                                              │ │ ✓ npm run typecheck (exit 0, 2.1s)                                          │
 │                                              │ │ ✓ npm test (exit 0, 8.4s)                                                   │
 │                                              │ │ 最近の動き                                                                  │
 │                                              │ │ 14:03:42  ✗ npm test (exit 1, 2.1s)                                         │
 │                                              │ │ 14:05:10  ✓ npm test (exit 0, 2.0s)                                         │
 ╰──────────────────────────────────────────────╯ ╰─────────────────────────────────────────────────────────────────────────────╯
 操作  n 新規 · j/k 選択 · o セッション · a 承認 · r 再試行 · x 取消 · c 削除 · g 更新 · q 戻る
 記号  ● 完了  ◐ 実行中  ◇ 検証中  ↻ 修正中  ⇧ PR準備  ○ 待機  ! 承認待ち  ✗ 失敗  ⊘ 取消
```

Status labels: `完了(検証済)` passed all checks, `完了(未検証)` has no checks configured, `完了(PR済)` opened a PR. Completed tasks stay on their branch until you merge them (`git merge fleet/<id>`). Press `c` to remove a finished task and its worktree.


### RPC API (scripts / CI)

All actions are exposed over the OpenCode RPC HTTP endpoint:

```sh
# RPC endpoint: POST /api/rpc/agentfleet/<method>
curl -u "opencode:$OPENCODE_PASSWORD" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"input":{"prompt":"Fix the login redirect loop","checks":["npm test"]}}' \
  "http://127.0.0.1:4097/api/rpc/agentfleet/submit?location%5Bdirectory%5D=/path/to/repo"
```

Methods: `ping`, `list`, `submit`, `cancel`, `retry`, `approve`, `clean`.

If you call the API immediately after starting the OpenCode server, the plugin may still be loading and return `rpc.unavailable`; retry after a moment.

## Configuration

Create `.opencode/agentfleet.json` in the repository root:

```json
{
  "language": "auto",
  "concurrency": 2,
  "maxAttempts": 3,
  "maxCostUsd": 5,
  "timeoutMinutes": 30,
  "checkTimeoutMinutes": 10,
  "model": "opencode-go/deepseek-v4.1-flash-fast",
  "agent": "build",
  "checks": ["npm run typecheck", "npm test"],
  "autoPr": false,
  "autoApprove": false,
  "base": "main"
}
```

| Key | Default | Description |
| --- | --- | --- |
| `language` | `"auto"` | UI language: `"auto"` detects from `LANG` / locale, or force `"ja"` / `"en"`. `AGENTFLEET_LANG` overrides auto-detection. |
| `concurrency` | `2` | Maximum number of tasks running at once |
| `maxAttempts` | `3` | Total agent runs per task (initial run + automatic repairs) |
| `maxCostUsd` | `5` | Fail a task when accumulated session cost exceeds this value |
| `timeoutMinutes` | `30` | Timeout for a single agent run |
| `checkTimeoutMinutes` | `10` | Timeout for a single verification command |
| `checks` | `[]` | Shell commands run in the worktree; all must exit 0 |
| `model` | OpenCode default | Model as `provider/model` |
| `agent` | OpenCode default | Agent ID used for the session |
| `autoPr` | `false` | Commit, push, and open a PR with `gh` when checks pass |
| `autoApprove` | `false` | Automatically reply `once` to permission requests |
| `base` | current branch | Base branch for new worktrees |

Per-submit overrides (`checks`, `model`, `agent`, `autoPr`, `maxAttempts`, `base`, `title`) are accepted by the `submit` RPC method.

### Example checks

```json
{
  "checks": [
    "npm ci --no-audit --no-fund",
    "npm run typecheck",
    "npm test"
  ]
}
```

Keep checks deterministic and reasonably fast; each failing command's output is sent back to the agent as the repair prompt.

## How a task runs

```text
queued → running → verifying ──(pass)──▶ pr → done
           ▲          │
           │       (fail)
           └── repairing (attempts < maxAttempts)
```

1. Create worktree at `~/.local/share/agentfleet/worktrees/<repo>/<task-id>` on branch `fleet/<task-id>`.
2. Create an OpenCode session whose location is that worktree and send the prompt (plus a note that the agent works autonomously in the worktree).
3. Wait for `session.execution.succeeded` (or fail/interrupt/timeout).
4. Run `checks` in the worktree.
5. On failure, send the failing command and its output back to the same session and repeat (up to `maxAttempts`).
6. On success, commit changes. If `autoPr` is enabled, push and run `gh pr create`.
7. State is stored in `~/.local/state/agentfleet/<project-id>.json` (per-project file).

If a permission request resolves to `ask` (for example reading a `.env` file), the task pauses and shows `! permission needed` in the dashboard. Press `a` to approve it, or set `"autoApprove": true` to answer automatically.

## Architecture

```text
opencode-agentfleet (npm package)
├─ src/index.ts   server plugin: wires the engine to OpenCode (sessions, events, RPC)
├─ src/engine.ts  task queue, worktrees, checks, repair loop, git/gh, state file
├─ src/rpc.ts     typed RPC contract shared by server and TUI
├─ src/tui.tsx    TUI plugin: /fleet route and keybindings
└─ src/types.ts   task/config types
```

- Uses the OpenCode V2 server plugin context: `ctx.session.create/prompt/interrupt`, `ctx.event.subscribe`, `ctx.permission.reply`, `ctx.storage`, `ctx.rpc.register`.
- Uses `Rpc.define` + `client.rpc()` for typed server↔TUI communication.
- TUI uses `@opencode/plugin/tui` routes, dialogs, toasts, keymap layers, and session tabs.

## Limitations / notes

- Task execution lives in the OpenCode server process. If the server restarts while a task is running, the task is marked failed (`Interrupted by server restart`) and can be retried.
- Cross-repository fleets (one queue spanning multiple repositories) are not supported yet: one fleet per OpenCode location.
- `autoPr` requires a git remote named `origin` and authenticated `gh`.
- Permission requests that resolve to `ask` pause the task until approved from the TUI (or set `autoApprove: true`).
- Plugin APIs are still evolving; `@opencode/plugin` is pinned to the OpenCode version tested (2.5.1).
- The package targets OpenCode V2 only (not V1).

## Development

```sh
npm install
npm run typecheck
npm test
```

The unit/integration test suite (`test/engine.test.ts`) drives the engine with a fake OpenCode context and real git repositories. It covers the happy path, repair loop, max attempts, `autoPr` with a stub `gh`, push failures, cancel, retry, permission approval, auto-approve, cost limits, and worktree cleanup.

To try the plugin against real OpenCode, point `plugins` in a test repository's `opencode.json` at this directory, run `opencode`, and type `/fleet`.

## Releasing

Maintainers release by pushing a version tag; GitHub Actions publishes to npm using Trusted Publishing (OIDC) with provenance, so no npm token is required locally:

```sh
npm version patch
git push --follow-tags
gh release create v$(node -p "require('./package.json').version") --generate-notes
```

The publish workflow is `.github/workflows/publish.yml`. Token-based publishing is disabled for this package.

## License

MIT
