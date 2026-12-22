# agentfleet

**Parallel task orchestration for OpenCode.** Give it a task; agentfleet creates an isolated git worktree, runs an OpenCode session there, verifies the result with your own checks, sends failures back to the agent until it passes, then commits and (optionally) opens a pull request.

Built as a native [OpenCode V2](https://opencode.ai) plugin: one package with a server part (orchestrator) and a TUI part (dashboard).

> agentfleet is intentionally small and focused. It is not an agent harness like oh-my-opencode; think of it as the outer loop that runs tasks to completion in the background.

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
- A SSH remote on `origin` when using `autoPr`

## Install

Until the package is published, configure the local path in your `opencode.json(c)`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/agentfleet"]
}
```

Once published:

```jsonc
{
  "plugins": ["opencode-agentfleet"]
}
```

Global config (`~/.config/opencode/opencode.json`) is recommended so the plugin is available in every project.

## Usage

Open OpenCode in a repository and run the slash command:

```
/fleet
```

- `n` — new task (prompt dialog)
- `j` / `k` — move selection
- `o` — open the task's OpenCode session
- `a` — approve a pending permission request
- `r` — retry a failed/cancelled task
- `x` — cancel a running/queued task
- `c` — remove the selected task and its worktree (finished tasks only)
- `g` — refresh
- `q` — back to home

You can also submit tasks over the RPC HTTP API:

```sh
# RPC endpoint: POST /api/rpc/agentfleet/submit
curl -u "opencode:$OPENCODE_PASSWORD" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"input":{"prompt":"Fix the login redirect loop"}}' \
  "http://127.0.0.1:4097/api/rpc/agentfleet/submit?location%5Bdirectory%5D=/path/to/repo"
```

Methods: `ping`, `list`, `submit`, `cancel`, `retry`, `approve`, `clean`.

## Configuration

Create `.opencode/agentfleet.json` in the repository root:

```json
{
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

## How a task runs

```
queued → running → verifying ──(pass)──▶ pr → done
           ▲          │
           │       (fail)
           └── repairing (attempts < maxAttempts)
```

1. Create worktree at `~/.local/share/agentfleet/worktrees/<repo>/<task-id>` on branch `fleet/<task-id>`.
2. Create an OpenCode session whose location is that worktree and send the prompt.
3. Wait for `session.execution.succeeded` (or fail/interrupt/timeout).
4. Run `checks` in the worktree.
5. On failure, send the failing command and its output back to the same session and repeat.
6. On success, commit changes. If `autoPr` is enabled, push and run `gh pr create`.
7. State is stored in `~/.local/state/agentfleet/<project-id>.json` (per-project file).

## Architecture

```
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
- Plugin APIs are still evolving; pin `@opencode/plugin` to the OpenCode version you run.

## Development

```sh
npm install
npm run typecheck
```

Load the local plugin by pointing `plugins` in your test project's `opencode.json` at this directory, then run `opencode` and type `/fleet`.

## License

MIT
