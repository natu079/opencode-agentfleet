# agentfleet

[![CI](https://github.com/natu079/opencode-agentfleet/actions/workflows/ci.yml/badge.svg)](https://github.com/natu079/opencode-agentfleet/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/opencode-agentfleet)](https://www.npmjs.com/package/opencode-agentfleet)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**OpenCode 向けの並列タスクオーケストレーションプラグイン。** タスクを渡すと、隔離された git worktree を作り、そこで OpenCode セッションを実行し、リポジトリの `checks` で検証、失敗したら同じセッションに差し戻して修正させ、通ったらコミット(+必要なら PR 作成)まで面倒を見ます。

OpenCode V2 のネイティブプラグイン(サーバー部 = オーケストレーター、TUI 部 = ダッシュボード)です。

> oh-my-opencode のようなエージェントハーネスではなく、**タスクを裏で完走させる外側のループ**に特化しています。

English: [README.md](README.md)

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

## インストール

npm に公開されたら:

```sh
opencode plugin add opencode-agentfleet
```

`opencode plugin add` はパッケージをインストールしてグローバル設定に追加します。手動で書くなら:

```jsonc
// ~/.config/opencode/opencode.json(グローバル推奨)
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-agentfleet"]
}
```

まだ公開前 / ローカル開発中は、このディレクトリのパスを指定します:

```jsonc
{
  "plugins": ["/absolute/path/to/agentfleet"]
}
```

グローバル設定に入れると全プロジェクトで使えます。

## クイックスタート

1. リポジトリに `.opencode/agentfleet.json` を置く([設定](#設定)参照):

   ```json
   {
     "model": "opencode-go/deepseek-v4.1-flash-fast",
     "checks": ["npm run typecheck", "npm test"],
     "autoPr": false
   }
   ```

2. そのリポジトリで OpenCode を開き、スラッシュコマンドを実行:

   ```
   /fleet
   ```

3. `n` を押し、タスク内容を入力して Enter。worktree が作られ、エージェントが動き始めます。

4. 一覧を見守ります。`o` でそのタスクのセッションを OpenCode で開く、`a` で権限リクエストを承認、`x` でキャンセル、`r` でリトライ、`c` で完了タスクと worktree を削除。

### TUI キー操作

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

### ダッシュボードのイメージ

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

状態ラベル: `完了(検証済)` は全チェック合格、`完了(未検証)` は checks 未設定、`完了(PR済)` は PR 作成済み。完了したタスクはブランチに残るので、`git merge fleet/<id>` でマージします。`c` で完了タスクと worktree を削除できます。


### RPC API(スクリプト / CI 向け)

全操作は OpenCode の RPC HTTP エンドポイントから呼べます:

```sh
# POST /api/rpc/agentfleet/<method>
curl -u "opencode:$OPENCODE_PASSWORD" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"input":{"prompt":"Fix the login redirect loop","checks":["npm test"]}}' \
  "http://127.0.0.1:4097/api/rpc/agentfleet/submit?location%5Bdirectory%5D=/path/to/repo"
```

メソッド: `ping`, `list`, `submit`, `cancel`, `retry`, `approve`, `clean`。

OpenCode サーバー起動直後に API を叩くと、プラグインの読み込みが終わっておらず `rpc.unavailable` が返ることがあります。少し待って再試行してください。

## 設定

リポジトリルートに `.opencode/agentfleet.json` を置きます:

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

| キー | 既定値 | 説明 |
| --- | --- | --- |
| `language` | `"auto"` | UI の言語。`"auto"` は `LANG` / ロケールから自動判定、`"ja"` / `"en"` で固定。`AGENTFLEET_LANG` 環境変数でも上書き可能 |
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

`submit` RPC ではタスク単位で `checks`, `model`, `agent`, `autoPr`, `maxAttempts`, `base`, `title` を上書きできます。

### チェックの例

```json
{
  "checks": [
    "npm ci --no-audit --no-fund",
    "npm run typecheck",
    "npm test"
  ]
}
```

チェックは決定的でそれほど遅くないものにしましょう。失敗したコマンドの出力がそのままエージェントへの修正プロンプトになります。

## タスクの流れ

```text
queued → running → verifying ──(合格)──▶ pr → done
           ▲          │
           │       (不合格)
           └── repairing (attempts < maxAttempts)
```

1. `~/.local/share/agentfleet/worktrees/<repo>/<task-id>` にブランチ `fleet/<task-id>` で worktree を作成。
2. worktree をロケーションとする OpenCode セッションを作り、プロンプトを送信。
3. `session.execution.succeeded`(または failed / interrupted / timeout)を待つ。
4. worktree 内で `checks` を実行。
5. 失敗したら、失敗コマンドと出力を同じセッションへ差し戻して繰り返す(`maxAttempts` まで)。
6. 合格したらコミット。`autoPr` が有効なら push して `gh pr create`。
7. 状態は `~/.local/state/agentfleet/<project-id>.json` に保存。

権限リクエストが `ask` になった場合(例: `.env` の読み取り)、タスクは一時停止してダッシュボードに `! permission needed` と表示します。`a` で承認するか、`"autoApprove": true` にすると自動承認されます。

## 構成

```text
opencode-agentfleet (npm package)
├─ src/index.ts  サーバープラグイン: engine を OpenCode に配線(session / event / RPC)
├─ src/engine.ts  キュー・worktree・チェック・修復ループ・git/gh・状態保存
├─ src/rpc.ts     server ↔ TUI の型付き RPC 契約
├─ src/tui.tsx    TUI プラグイン: /fleet ルートとキーバインド
└─ src/types.ts   タスク・設定の型
```

## 制限事項

- タスク実行は OpenCode サーバープロセス上で動きます。実行中にサーバーが再起動するとタスクは `failed`(`Interrupted by server restart`)になり、リトライできます。
- 複数リポジトリ横断のキューは未対応(1リポジトリ = 1フリート)。
- `autoPr` には `origin` リモートと認証済みの `gh` が必要です。
- 権限リクエストが `ask` の場合は TUI から承認するか `autoApprove: true` を設定してください。
- プラグイン API はまだ進化中です。`@opencode/plugin` は動作確認した OpenCode のバージョン(2.5.1)に固定しています。
- OpenCode V2 専用です(V1 非対応)。

## 開発

```sh
npm install
npm run typecheck
npm test
```

テスト(`test/engine.test.ts`)は偽の OpenCode コンテキストと本物の git リポジトリで engine を駆動します。ハッピーパス、修復ループ、最大試行回数、`autoPr`(スタブ `gh`)、push 失敗、キャンセル、リトライ、権限承認、自動承認、コスト上限、worktree 掃除をカバーしています。

実際の OpenCode で試すには、テスト用リポジトリの `opencode.json` の `plugins` にこのディレクトリを指定し、`opencode` を起動して `/fleet` と入力します。

## リリース

メンテナーはバージョンタグを push するだけでリリースできます。GitHub Actions が npm の Trusted Publishing(OIDC)で provenance 付きで公開するため、手元に npm トークンは不要です:

```sh
npm version patch
git push --follow-tags
gh release create v$(node -p "require('./package.json').version") --generate-notes
```

公開ワークフローは `.github/workflows/publish.yml` です。このパッケージではトークンによる publish は無効化しています。

## ライセンス

MIT
