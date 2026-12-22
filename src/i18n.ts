export type Language = "ja" | "en"
export type LanguagePreference = "auto" | Language

export interface StatusText {
  glyph: string
  label: string
  detail: string
}

export interface Strings {
  newTaskTitle: string
  newTaskDescription: string
  newTaskPlaceholder: string
  submitted: (id: string) => string
  actionNotAllowed: (id: string, status: string) => string
  removedWorktrees: (count: number) => string
  noSession: string
  taskListTitle: (count: number) => string
  selectedTaskTitle: string
  noTasks: string
  noTasksHint: string
  selectTask: string
  summaryActive: string
  summaryQueued: string
  summaryDone: string
  summaryFailed: string
  summaryPending: string
  summaryCost: string
  pendingWarning: (count: number) => string
  unverifiedWarning: (count: number) => string
  rpcError: (message: string) => string
  stateLabel: string
  branchLabel: string
  worktreeLabel: string
  attemptsLabel: string
  costLabel: string
  modelLabel: string
  sessionLabel: string
  prLabel: string
  prError: (message: string) => string
  unmerged: (branch: string) => string
  verificationTitle: string
  noChecksConfigured: string
  checksPending: (commands: string) => string
  checkResult: (ok: boolean, command: string, exit: string, seconds: string) => string
  recentActivityTitle: string
  noActivity: string
  errorTitle: string
  pendingBoxTitle: string
  keysLine: string
  legendLine: string
  openCommandTitle: string
  status: {
    pending: StatusText
    queued: StatusText
    running: StatusText
    verifying: StatusText
    repairing: StatusText
    pr: StatusText
    donePr: StatusText
    doneVerified: StatusText
    doneUnverified: StatusText
    doneOther: StatusText
    failed: StatusText
    cancelled: StatusText
    unknown: (status: string) => StatusText
  }
}

const ja: Strings = {
  newTaskTitle: "新しいタスク",
  newTaskDescription: "タスクの内容を入力してください。専用の git worktree でエージェントが実行します。",
  newTaskPlaceholder: "例: ログインのリダイレクトループを修正して",
  submitted: (id) => `タスクを投入しました: ${id}`,
  actionNotAllowed: (id, status) => `${id} は現在の状態(${status})では実行できません`,
  removedWorktrees: (count) => `worktree を ${count} 件削除しました`,
  noSession: "このタスクにはまだセッションがありません",
  taskListTitle: (count) => ` タスク一覧 (${count}) `,
  selectedTaskTitle: " 選択中のタスク ",
  noTasks: "まだタスクがありません。",
  noTasksHint: "n キーで新しいタスクを投入してください。",
  selectTask: "タスクを選択してください。",
  summaryActive: "実行中",
  summaryQueued: "待機",
  summaryDone: "完了",
  summaryFailed: "失敗",
  summaryPending: "承認待ち",
  summaryCost: "合計コスト",
  pendingWarning: (count) =>
    `! 承認待ちが ${count} 件あります — 対象を選択して a で承認してください`,
  unverifiedWarning: (count) =>
    `⚠ 未検証の完了が ${count} 件あります — checks 未設定のため、エージェントの完了をそのまま採用しています`,
  rpcError: (message) => `エラー: ${message}`,
  stateLabel: "状態",
  branchLabel: "ブランチ",
  worktreeLabel: "作業場所",
  attemptsLabel: "試行",
  costLabel: "コスト",
  modelLabel: "モデル",
  sessionLabel: "セッション",
  prLabel: "PR",
  prError: (message) => `PR エラー: ${message}`,
  unmerged: (branch) => `⚠ 未マージ: ブランチ ${branch} にコミット済み(main は未変更)`,
  verificationTitle: "検証",
  noChecksConfigured: "⚠ チェック未設定(自動検証なし)",
  checksPending: (commands) => `チェック待ち: ${commands}`,
  checkResult: (ok, command, exit, seconds) =>
    `${ok ? "✓" : "✗"} ${command} (exit ${exit}, ${seconds}s)`,
  recentActivityTitle: "最近の動き",
  noActivity: "まだログがありません。",
  errorTitle: "エラー",
  pendingBoxTitle: "! 承認待ち — a キーで承認",
  keysLine:
    "操作  n 新規 · j/k 選択 · o セッション · a 承認 · r 再試行 · x 取消 · c 削除 · g 更新 · q 戻る",
  legendLine:
    "記号  ● 完了  ◐ 実行中  ◇ 検証中  ↻ 修正中  ⇧ PR準備  ○ 待機  ! 承認待ち  ✗ 失敗  ⊘ 取消",
  openCommandTitle: "AgentFleet: フリートダッシュボードを開く",
  status: {
    pending: {
      glyph: "!",
      label: "承認待ち",
      detail: "権限リクエストを承認してください(a キー)",
    },
    queued: { glyph: "○", label: "待機中", detail: "順番待ちです" },
    running: { glyph: "◐", label: "実行中", detail: "エージェントが作業中です" },
    verifying: { glyph: "◇", label: "検証中", detail: "チェックを実行中です" },
    repairing: {
      glyph: "↻",
      label: "修正中",
      detail: "チェック失敗をエージェントに差し戻しました",
    },
    pr: { glyph: "⇧", label: "PR準備", detail: "コミット・PR 作成を準備中です" },
    donePr: {
      glyph: "●",
      label: "完了(PR済)",
      detail: "ブランチはまだマージされていません",
    },
    doneVerified: {
      glyph: "●",
      label: "完了(検証済)",
      detail: "チェック合格・コミット済み(ブランチは未マージ)",
    },
    doneUnverified: {
      glyph: "●",
      label: "完了(未検証)",
      detail: "チェック未設定のままコミット(未マージ)",
    },
    doneOther: {
      glyph: "●",
      label: "完了(未検証)",
      detail: "コミット済み(ブランチは未マージ)",
    },
    failed: {
      glyph: "✗",
      label: "失敗",
      detail: "失敗しました。下のエラーとログを確認してください",
    },
    cancelled: {
      glyph: "⊘",
      label: "取消",
      detail: "キャンセルされました(r で再試行できます)",
    },
    unknown: (status) => ({ glyph: "?", label: status, detail: "" }),
  },
}

const en: Strings = {
  newTaskTitle: "New task",
  newTaskDescription: "Describe the task. The agent will run it in its own git worktree.",
  newTaskPlaceholder: "e.g. Fix the login redirect loop",
  submitted: (id) => `Task submitted: ${id}`,
  actionNotAllowed: (id, status) => `Cannot run this action on ${id} in status ${status}`,
  removedWorktrees: (count) => `Removed ${count} worktree(s)`,
  noSession: "This task has no session yet",
  taskListTitle: (count) => ` Tasks (${count}) `,
  selectedTaskTitle: " Selected task ",
  noTasks: "No tasks yet.",
  noTasksHint: "Press n to submit a new task.",
  selectTask: "Select a task.",
  summaryActive: "Running",
  summaryQueued: "Queued",
  summaryDone: "Done",
  summaryFailed: "Failed",
  summaryPending: "Needs approval",
  summaryCost: "Total cost",
  pendingWarning: (count) =>
    `! ${count} task(s) need approval — select one and press a to approve`,
  unverifiedWarning: (count) =>
    `⚠ ${count} completed task(s) were not verified — no checks configured, so the agent result was accepted as-is`,
  rpcError: (message) => `Error: ${message}`,
  stateLabel: "State",
  branchLabel: "Branch",
  worktreeLabel: "Worktree",
  attemptsLabel: "Attempts",
  costLabel: "Cost",
  modelLabel: "Model",
  sessionLabel: "Session",
  prLabel: "PR",
  prError: (message) => `PR error: ${message}`,
  unmerged: (branch) => `⚠ Unmerged: committed to branch ${branch} (main is unchanged)`,
  verificationTitle: "Verification",
  noChecksConfigured: "⚠ No checks configured (not verified)",
  checksPending: (commands) => `Checks pending: ${commands}`,
  checkResult: (ok, command, exit, seconds) =>
    `${ok ? "✓" : "✗"} ${command} (exit ${exit}, ${seconds}s)`,
  recentActivityTitle: "Recent activity",
  noActivity: "No activity yet.",
  errorTitle: "Error",
  pendingBoxTitle: "! Needs approval — press a to approve",
  keysLine:
    "Keys  n new · j/k select · o session · a approve · r retry · x cancel · c clean · g refresh · q back",
  legendLine:
    "Legend  ● done  ◐ running  ◇ verifying  ↻ repairing  ⇧ PR prep  ○ queued  ! approval  ✗ failed  ⊘ cancelled",
  openCommandTitle: "AgentFleet: Open fleet dashboard",
  status: {
    pending: {
      glyph: "!",
      label: "Needs approval",
      detail: "Approve the permission request (a)",
    },
    queued: { glyph: "○", label: "Queued", detail: "Waiting for a free slot" },
    running: { glyph: "◐", label: "Running", detail: "The agent is working" },
    verifying: { glyph: "◇", label: "Verifying", detail: "Running checks" },
    repairing: {
      glyph: "↻",
      label: "Repairing",
      detail: "Sending failed checks back to the agent",
    },
    pr: { glyph: "⇧", label: "PR prep", detail: "Preparing commit and PR" },
    donePr: {
      glyph: "●",
      label: "Done (PR)",
      detail: "Branch is not merged yet",
    },
    doneVerified: {
      glyph: "●",
      label: "Done (verified)",
      detail: "Checks passed, committed (branch not merged)",
    },
    doneUnverified: {
      glyph: "●",
      label: "Done (unverified)",
      detail: "Committed without checks configured (not merged)",
    },
    doneOther: {
      glyph: "●",
      label: "Done (unverified)",
      detail: "Committed (branch not merged)",
    },
    failed: {
      glyph: "✗",
      label: "Failed",
      detail: "Failed. Check the error and logs below",
    },
    cancelled: {
      glyph: "⊘",
      label: "Cancelled",
      detail: "Cancelled (press r to retry)",
    },
    unknown: (status) => ({ glyph: "?", label: status, detail: "" }),
  },
}

export function strings(language: Language): Strings {
  return language === "ja" ? ja : en
}

export function detectLanguage(preference?: string): Language {
  if (preference === "ja" || preference === "en") return preference
  const envOverride = typeof process !== "undefined" ? process.env.AGENTFLEET_LANG : undefined
  if (envOverride === "ja" || envOverride === "en") return envOverride
  if (typeof process !== "undefined") {
    const locale = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || ""
    if (/^ja(?:[._-]|$)/i.test(locale)) return "ja"
    if (/^en(?:[._-]|$)/i.test(locale)) return "en"
  }
  try {
    const intlLocale = Intl.DateTimeFormat().resolvedOptions().locale
    if (/^ja(?:[_-]|$)/i.test(intlLocale)) return "ja"
  } catch {
    // Ignore environments without Intl support.
  }
  return "en"
}
