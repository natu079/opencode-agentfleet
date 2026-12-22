# agentfleet

**OpenCode 向けの並列タスクオーケストレーションプラグイン。** タスクを渡すと、隔離された git worktree を作り、そこで OpenCode セッションを実行し、リポジトリの `checks` で検証、失敗したら同じセッションに差し戻して修正させ、通ったらコミット(+必要なら PR 作成)まで面倒を見ます。

OpenCode V2 のネイティブプラグイン(サーバー部 = オーケストレーター、TUI 部 = ダッシュボード)として作られています。

> oh-my-opencode のようなエージェントハーネスではなく、**タスクを裏で完走させる外側のループ**に特化しています。

## できること

- **タスクごとに worktree** — ブランチ `fleet/<id>` + 専用 worktree。作業中のチェックアウトを汚しません。
- **検証ループ** — `checks`(型チェック・テスト・lint など)が失敗したら、失敗コマンドと出力を同じセッションに投げて自動修正(`maxAttempts` まで)。
- **並列キュー** — `concurrency` に従って複数タスクを同時実行。
- **TUI ダッシュボード** — `/fleet` でタスク一覧・ログ・コスト・チェック結果を表示。セッションを開く、権限承認、リトライ、キャンセル、worktree 掃除ができます。
- **ヘッドレス対応** — 全操作が RPC なので、スクリプトや CI からも叩けます。
- **PR 自動作成(任意)** — `autoPr: true` で commit → push → `gh pr create`。
- **コスト・時間制限** — タスク単位のコスト上限と実行タイムアウト。

## 必要環境

- OpenCode **2.5.x**(2.5.1 で動作確認)
- `git`
- `gh` CLI(`autoPr` を使う場合)
- `autoPr` を使う場合は `origin` リモート

## インストール(ローカル開発時)

`opencode.json(c)` にパスを指定します:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/agentfleet"]
}
```

グローバル設定(`~/.config/opencode/opencode.json`)に入れると全プロジェクトで使えます。npm 公開後は `"plugins": ["opencode-agentfleet"]` で導入できます。

## 使い方

OpenCode でリポジトリを開き、スラッシュコマンドを実行:

```
/fleet
```

| キー | 操作 |
| --- | --- |
| `n` | 新しいタスクを投入 |
| `j` / `k` | 選択移動 |
| `o` | タスクの OpenCode セッションを開く |
| `a` | 保留中の権限リクエストを承認 |
| `r` | 失敗/キャンセルしたタスクをリトライ |
| `x` | 実行中/待機中のタスクをキャンセル |
| `c` | 選択中の完了タスクと worktree を削除 |
| `g` | 更新 |
| `q` | ホームへ戻る |

## 設定

リポジトリルートに `.opencode/agentfleet.json` を置きます:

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

| キー | 既定値 | 説明 |
| --- | --- | --- |
| `concurrency` | `2` | 同時実行するタスク数 |
| `maxAttempts` | `3` | 1タスクあたりのエージェント実行回数(初回 + 自動修正) |
| `maxCostUsd` | `5` | セッションコスト上限(超過で失敗) |
| `timeoutMinutes` | `30` | 1回のエージェント実行のタイムアウト |
| `checkTimeoutMinutes` | `10` | 1つのチェックコマンドのタイムアウト |
| `checks` | `[]` | worktree 内で実行する検証コマンド(全て exit 0 で合格) |
| `model` | OpenCode の既定 | `provider/model` 形式 |
| `agent` | OpenCode の既定 | セッションに使うエージェント ID |
| `autoPr` | `false` | 合格後に commit / push / PR 作成 |
| `autoApprove` | `false` | 権限リクエストを自動で `once` 承認 |
| `base` | 現在のブランチ | worktree の分岐元 |

## 仕組み

```
queued → running → verifying ──(合格)──▶ pr → done
           ▲          │
           │       (不合格)
           └── repairing (attempts < maxAttempts)
```

- worktree: `~/.local/share/agentfleet/worktrees/<repo>/<task-id>`
- 状態: `~/.local/state/agentfleet/<project-id>.json`
- サーバー再起動で実行中だったタスクは `failed`(`Interrupted by server restart`)になり、リトライ可能
- 複数リポジトリ横断のキューは未対応(1リポジトリ = 1フリート)

## ライセンス

MIT
