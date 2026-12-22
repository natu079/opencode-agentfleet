import { Plugin, usePlugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { useTerminalDimensions } from "@opentui/solid"
import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { detectLanguage, strings, type Language, type Strings } from "./i18n.js"
import { Fleet } from "./rpc.js"

const COLORS = {
  text: "#ebdbb2",
  bright: "#fbf1c7",
  dim: "#928374",
  accent: "#a9b665",
  info: "#7daea3",
  warn: "#e78a4e",
  error: "#ea6962",
  selected: "#d8a657",
  border: "#504945",
}

const STATUS_COLOR: Record<string, string> = {
  queued: COLORS.dim,
  running: COLORS.info,
  verifying: COLORS.info,
  repairing: COLORS.warn,
  pr: COLORS.warn,
  done: COLORS.accent,
  failed: COLORS.error,
  cancelled: COLORS.dim,
}

interface CheckView {
  command: string
  exitCode: number | null
  durationMs: number
  output: string
}

interface TaskView {
  id: string
  title: string
  status: string
  branch: string
  base?: string
  directory: string
  attempts: number
  maxAttempts: number
  cost: number
  model?: string
  agent?: string
  autoPr?: boolean
  sessionID?: string
  error?: string
  prUrl?: string
  prError?: string
  pendingPermission?: { action: string; resources: string[] }
  checkCommands?: string[]
  checks?: CheckView[]
  log?: { time: string; text: string }[]
}

function charWidth(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0
  if (cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  ) {
    return 2
  }
  return 1
}

function displayWidth(text: string): number {
  let width = 0
  for (const ch of Array.from(text)) width += charWidth(ch)
  return width
}

function truncateWidth(text: string, maxCells: number): string {
  if (maxCells <= 1) return "…"
  if (displayWidth(text) <= maxCells) return text
  let width = 0
  let out = ""
  for (const ch of Array.from(text)) {
    const next = charWidth(ch)
    if (width + next + 1 > maxCells) break
    out += ch
    width += next
  }
  return `${out}…`
}

function hasChecks(task: TaskView): boolean {
  return (task.checkCommands?.length ?? 0) > 0
}

function checksPassed(task: TaskView): boolean {
  const checks = task.checks ?? []
  return checks.length > 0 && checks.every((check) => check.exitCode === 0)
}

function isUnverified(task: TaskView): boolean {
  return task.status === "done" && !checksPassed(task)
}

function isDoneWithoutChecks(task: TaskView): boolean {
  return task.status === "done" && !hasChecks(task) && (task.checks?.length ?? 0) === 0
}

function statusView(task: TaskView, t: Strings): { glyph: string; label: string; color: string; detail: string } {
  if (task.pendingPermission) return { ...t.status.pending, color: COLORS.warn }
  switch (task.status) {
    case "queued":
      return { ...t.status.queued, color: STATUS_COLOR.queued }
    case "running":
      return { ...t.status.running, color: STATUS_COLOR.running }
    case "verifying":
      return { ...t.status.verifying, color: STATUS_COLOR.verifying }
    case "repairing":
      return { ...t.status.repairing, color: STATUS_COLOR.repairing }
    case "pr":
      return { ...t.status.pr, color: STATUS_COLOR.pr }
    case "done": {
      if (task.prUrl) return { ...t.status.donePr, color: COLORS.accent }
      if (checksPassed(task)) return { ...t.status.doneVerified, color: COLORS.accent }
      if (isDoneWithoutChecks(task)) return { ...t.status.doneUnverified, color: COLORS.warn }
      return { ...t.status.doneOther, color: COLORS.warn }
    }
    case "failed":
      return { ...t.status.failed, color: COLORS.error }
    case "cancelled":
      return { ...t.status.cancelled, color: COLORS.dim }
    default:
      return { ...t.status.unknown(task.status), color: COLORS.dim }
  }
}

function Row(props: { label: string; value: string; valueColor?: string }) {
  return (
    <box flexDirection="row" gap={1}>
      <text fg={COLORS.dim} width={11}>
        {props.label}
      </text>
      <text fg={props.valueColor ?? COLORS.text} flexGrow={1}>
        {props.value}
      </text>
    </box>
  )
}

function LogRow(props: { time?: string; text: string; color?: string }) {
  return (
    <box flexDirection="row" gap={1}>
      <text fg={COLORS.dim} width={9}>
        {props.time?.slice(11, 19) ?? ""}
      </text>
      <text fg={props.color ?? COLORS.text} flexGrow={1}>
        {props.text}
      </text>
    </box>
  )
}

function FleetPage() {
  const plugin = usePlugin()
  const rpc = plugin.client.rpc(Fleet)
  const [tasks, setTasks] = createSignal<TaskView[]>([])
  const [root, setRoot] = createSignal<string>("")
  const [error, setError] = createSignal<string | undefined>()
  const [selected, setSelected] = createSignal(0)
  const [configLanguage, setConfigLanguage] = createSignal<string>("auto")
  const dims = useTerminalDimensions()
  let busy = false

  const lang = createMemo<Language>(() => detectLanguage(configLanguage()))
  const t = createMemo<Strings>(() => strings(lang()))
  const badgeWidth = () => (lang() === "ja" ? 15 : 19)

  const maxLogs = () => (dims().height >= 38 ? 5 : 3)

  const listTitleMax = () => {
    const rootInner = dims().width - 2
    const leftWidth = Math.max(32, Math.floor((rootInner - 1) * 0.38))
    const panelInner = leftWidth - 4
    return Math.max(4, panelInner - 1 - 1 - badgeWidth() - 1 - 1)
  }

  const location = () => plugin.location ?? plugin.data.location.default()
  const current = () => tasks()[selected()]

  const counts = createMemo(() => {
    const list = tasks()
    return {
      active: list.filter((t) => ["running", "verifying", "repairing", "pr"].includes(t.status) && !t.pendingPermission).length,
      queued: list.filter((t) => t.status === "queued").length,
      done: list.filter((t) => t.status === "done").length,
      failed: list.filter((t) => t.status === "failed").length,
      pending: list.filter((t) => t.pendingPermission !== undefined).length,
      unverified: list.filter((t) => isUnverified(t)).length,
      cost: list.reduce((sum, t) => sum + (Number.isFinite(t.cost) ? t.cost : 0), 0),
    }
  })

  const refresh = async () => {
    try {
      const res: any = await rpc.list({}, { location: location() })
      const next: TaskView[] = res?.tasks ?? []
      setTasks(next)
      if (res?.config?.root) setRoot(String(res.config.root))
      if (res?.config?.language) setConfigLanguage(String(res.config.language))
      if (selected() >= next.length) setSelected(Math.max(0, next.length - 1))
      setError(undefined)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const move = (delta: number) => {
    const count = tasks().length
    if (count === 0) return
    setSelected(Math.min(count - 1, Math.max(0, selected() + delta)))
  }

  const toast = (message: string, variant: "info" | "success" | "warning" | "error" = "info") => {
    plugin.ui.toast.show({ message, variant })
  }

  const newTask = async () => {
    if (busy) return
    const tr = t()
    const prompt = await plugin.ui.dialog.prompt({
      title: tr.newTaskTitle,
      description: tr.newTaskDescription,
      placeholder: tr.newTaskPlaceholder,
    })
    if (!prompt || !prompt.trim()) return
    busy = true
    try {
      const res: any = await rpc.submit({ prompt: prompt.trim() }, { location: location() })
      toast(t().submitted(res.id), "success")
      await refresh()
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error")
    } finally {
      busy = false
    }
  }

  const act = async (name: "cancel" | "retry" | "approve") => {
    const task = current()
    if (!task) return
    busy = true
    try {
      const res: any = await rpc[name]({ id: task.id }, { location: location() })
      if (!res?.ok) toast(t().actionNotAllowed(task.id, task.status), "warning")
      await refresh()
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error")
    } finally {
      busy = false
    }
  }

  const clean = async () => {
    const task = current()
    if (busy) return
    busy = true
    try {
      const res: any = await rpc.clean(task ? { id: task.id } : {}, { location: location() })
      toast(t().removedWorktrees(res?.removed ?? 0), "info")
      await refresh()
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error")
    } finally {
      busy = false
    }
  }

  const openSession = () => {
    const task = current()
    if (!task?.sessionID) {
      toast(t().noSession, "info")
      return
    }
    if (!plugin.ui.tabs.focus(task.sessionID)) {
      plugin.ui.router.navigate({ type: "session", sessionID: task.sessionID })
    }
  }

  plugin.keymap.layer(() => ({
    mode: "global",
    commands: [
      { id: "agentfleet.page.down", bind: "j", run: () => move(1) },
      { id: "agentfleet.page.up", bind: "k", run: () => move(-1) },
      { id: "agentfleet.page.new", bind: "n", run: () => void newTask() },
      { id: "agentfleet.page.open", bind: "o", run: () => openSession() },
      { id: "agentfleet.page.approve", bind: "a", run: () => void act("approve") },
      { id: "agentfleet.page.retry", bind: "r", run: () => void act("retry") },
      { id: "agentfleet.page.cancel", bind: "x", run: () => void act("cancel") },
      { id: "agentfleet.page.clean", bind: "c", run: () => void clean() },
      { id: "agentfleet.page.refresh", bind: "g", run: () => void refresh() },
      {
        id: "agentfleet.page.back",
        bind: "q",
        run: () => plugin.ui.router.navigate({ type: "home" }),
      },
    ],
    bindings: [
      "agentfleet.page.down",
      "agentfleet.page.up",
      "agentfleet.page.new",
      "agentfleet.page.open",
      "agentfleet.page.approve",
      "agentfleet.page.retry",
      "agentfleet.page.cancel",
      "agentfleet.page.clean",
      "agentfleet.page.refresh",
      "agentfleet.page.back",
    ],
  }))

  onMount(() => {
    void refresh()
    const off = rpc.events.on("changed", () => void refresh())
    const timer = setInterval(() => void refresh(), 2000)
    onCleanup(() => {
      off?.()
      clearInterval(timer)
    })
  })

  return (
    <box flexDirection="column" flexGrow={1} padding={1} gap={1}>
      <box flexDirection="column" gap={0} flexShrink={0}>
        <text fg={COLORS.accent} attributes={TextAttributes.BOLD}>
          agentfleet
        </text>
        <text fg={COLORS.dim}>{root() || " "}</text>
      </box>

      <box flexDirection="row" gap={2} flexShrink={0}>
        <text fg={counts().active > 0 ? COLORS.info : COLORS.dim}>
          {t().summaryActive} {counts().active}
        </text>
        <text fg={counts().queued > 0 ? COLORS.text : COLORS.dim}>
          {t().summaryQueued} {counts().queued}
        </text>
        <text fg={counts().done > 0 ? COLORS.accent : COLORS.dim}>
          {t().summaryDone} {counts().done}
        </text>
        <text fg={counts().failed > 0 ? COLORS.error : COLORS.dim}>
          {t().summaryFailed} {counts().failed}
        </text>
        <text fg={counts().pending > 0 ? COLORS.warn : COLORS.dim}>
          {t().summaryPending} {counts().pending}
        </text>
        <text fg={COLORS.dim}>
          {t().summaryCost} ${counts().cost.toFixed(3)}
        </text>
      </box>

      <Show when={counts().pending > 0}>
        <text fg={COLORS.warn} flexShrink={0}>
          {t().pendingWarning(counts().pending)}
        </text>
      </Show>
      <Show when={counts().unverified > 0}>
        <text fg={COLORS.warn} flexShrink={0}>
          {t().unverifiedWarning(counts().unverified)}
        </text>
      </Show>
      <Show when={error()}>
        <text fg={COLORS.error} flexShrink={0}>
          {t().rpcError(error() ?? "")}
        </text>
      </Show>

      <box flexDirection="row" flexGrow={1} flexShrink={1} minHeight={0} gap={1}>
        <box
          width="38%"
          minWidth={32}
          flexShrink={0}
          minHeight={0}
          overflow="hidden"
          flexDirection="column"
          border
          borderStyle="rounded"
          borderColor={COLORS.border}
          title={t().taskListTitle(tasks().length)}
          titleColor={COLORS.accent}
          padding={1}
          gap={1}
        >
          <Show when={tasks().length === 0}>
            <box flexDirection="column" gap={0}>
              <text fg={COLORS.dim}>{t().noTasks}</text>
              <text fg={COLORS.dim}>{t().noTasksHint}</text>
            </box>
          </Show>
          <For each={tasks()}>
            {(task, index) => {
              const active = () => index() === selected()
              const view = () => statusView(task, t())
              return (
                <box flexDirection="row" gap={1}>
                  <text fg={active() ? COLORS.selected : COLORS.dim} flexShrink={0}>
                    {active() ? "▸" : " "}
                  </text>
                  <text fg={view().color} flexShrink={0} width={badgeWidth()}>
                    {view().glyph} {view().label}
                  </text>
                  <text fg={active() ? COLORS.bright : COLORS.text} flexGrow={1} flexShrink={1}>
                    {truncateWidth(task.title, listTitleMax())}
                  </text>
                </box>
              )
            }}
          </For>
        </box>

        <box
          flexGrow={1}
          minWidth={0}
          minHeight={0}
          overflow="hidden"
          flexDirection="column"
          border
          borderStyle="rounded"
          borderColor={COLORS.border}
          title={t().selectedTaskTitle}
          titleColor={COLORS.accent}
          padding={1}
          gap={1}
        >
          <Show when={current()} fallback={<text fg={COLORS.dim}>{t().selectTask}</text>}>
            {(task) => (
              <>
                <text fg={COLORS.bright} attributes={TextAttributes.BOLD}>
                  {task().title}
                </text>

                <box flexDirection="column" gap={0}>
                  <Row
                    label={t().stateLabel}
                    value={`${statusView(task(), t()).glyph} ${statusView(task(), t()).label} — ${statusView(task(), t()).detail}`}
                    valueColor={statusView(task(), t()).color}
                  />
                  <Row
                    label={t().branchLabel}
                    value={task().base ? `${task().branch} (from ${task().base})` : task().branch}
                  />
                  <Row label={t().worktreeLabel} value={task().directory} valueColor={COLORS.dim} />
                  <Row label={t().attemptsLabel} value={`${task().attempts} / ${task().maxAttempts}`} />
                  <Row label={t().costLabel} value={`$${Number(task().cost ?? 0).toFixed(3)}`} />
                  <Show when={task().model}>
                    <Row label={t().modelLabel} value={task().model ?? ""} valueColor={COLORS.dim} />
                  </Show>
                  <Show when={task().sessionID}>
                    <Row label={t().sessionLabel} value={task().sessionID ?? ""} valueColor={COLORS.dim} />
                  </Show>
                </box>

                <Show when={task().pendingPermission}>
                  <box
                    flexDirection="column"
                    border
                    borderStyle="rounded"
                    borderColor={COLORS.warn}
                    padding={1}
                    gap={0}
                  >
                    <text fg={COLORS.warn} attributes={TextAttributes.BOLD}>
                      {t().pendingBoxTitle}
                    </text>
                    <text fg={COLORS.text}>
                      {task().pendingPermission?.action} {task().pendingPermission?.resources.join(" ")}
                    </text>
                  </box>
                </Show>

                <Show when={task().error}>
                  <box flexDirection="column" gap={0}>
                    <text fg={COLORS.error} attributes={TextAttributes.BOLD}>
                      {t().errorTitle}
                    </text>
                    <text fg={COLORS.error}>{task().error}</text>
                  </box>
                </Show>

                <Show when={task().prUrl}>
                  <Row label={t().prLabel} value={task().prUrl ?? ""} valueColor={COLORS.accent} />
                </Show>
                <Show when={task().prError}>
                  <text fg={COLORS.warn}>{t().prError(task().prError ?? "")}</text>
                </Show>
                <Show when={task().status === "done" && !task().prUrl}>
                  <text fg={COLORS.warn}>{t().unmerged(task().branch)}</text>
                </Show>

                <box flexDirection="column" gap={0}>
                  <text fg={COLORS.accent} attributes={TextAttributes.BOLD}>
                    {t().verificationTitle}
                  </text>
                  <Show when={(task().checks?.length ?? 0) === 0}>
                    <Show
                      when={hasChecks(task())}
                      fallback={<text fg={COLORS.warn}>{t().noChecksConfigured}</text>}
                    >
                      <text fg={COLORS.dim}>
                        {t().checksPending((task().checkCommands ?? []).join(" / "))}
                      </text>
                    </Show>
                  </Show>
                  <For each={task().checks ?? []}>
                    {(check) => (
                      <text fg={check.exitCode === 0 ? COLORS.accent : COLORS.error}>
                        {t().checkResult(
                          check.exitCode === 0,
                          check.command,
                          String(check.exitCode ?? "timeout"),
                          (check.durationMs / 1000).toFixed(1),
                        )}
                      </text>
                    )}
                  </For>
                </box>

                <box flexDirection="column" gap={0}>
                  <text fg={COLORS.accent} attributes={TextAttributes.BOLD}>
                    {t().recentActivityTitle}
                  </text>
                  <Show when={(task().log?.length ?? 0) === 0}>
                    <text fg={COLORS.dim}>{t().noActivity}</text>
                  </Show>
                  <For each={(task().log ?? []).slice(-maxLogs())}>
                    {(entry) => <LogRow time={entry.time} text={entry.text} />}
                  </For>
                </box>
              </>
            )}
          </Show>
        </box>
      </box>

      <box flexDirection="column" gap={0} flexShrink={0}>
        <text fg={COLORS.dim}>{t().keysLine}</text>
        <text fg={COLORS.dim}>{t().legendLine}</text>
      </box>
    </box>
  )
}

export default Plugin.define({
  id: "agentfleet.tui",
  setup(context) {
    const unregister = context.ui.router.register({
      name: "fleet",
      render: () => <FleetPage />,
    })
    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "agentfleet.open",
          title: strings(detectLanguage()).openCommandTitle,
          group: "AgentFleet",
          palette: true,
          slash: { name: "fleet", aliases: ["af"] },
          run: () => {
            context.ui.router.navigate({ type: "plugin", name: "fleet" })
          },
        },
      ],
    }))
    return () => unregister()
  },
})
