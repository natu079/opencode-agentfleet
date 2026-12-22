import { Plugin, usePlugin } from "@opencode/plugin/tui"
import { For, Show, createSignal, onCleanup, onMount } from "solid-js"
import { Fleet } from "./rpc.js"

const COLORS = {
  text: "#ebdbb2",
  dim: "#928374",
  accent: "#a9b665",
  info: "#7daea3",
  warn: "#e78a4e",
  error: "#ea6962",
  selected: "#d8a657",
}

const GLYPH: Record<string, string> = {
  queued: "○",
  running: "◐",
  verifying: "◇",
  repairing: "↻",
  pr: "⇧",
  done: "●",
  failed: "✗",
  cancelled: "⊘",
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

interface TaskView {
  id: string
  title: string
  status: string
  branch: string
  directory: string
  attempts: number
  maxAttempts: number
  cost: number
  sessionID?: string
  error?: string
  prUrl?: string
  prError?: string
  pendingPermission?: { action: string; resources: string[] }
  log?: { time: string; text: string }[]
}

function FleetPage() {
  const plugin = usePlugin()
  const rpc = plugin.client.rpc(Fleet)
  const [tasks, setTasks] = createSignal<TaskView[]>([])
  const [root, setRoot] = createSignal<string>("")
  const [error, setError] = createSignal<string | undefined>()
  const [selected, setSelected] = createSignal(0)
  let busy = false

  const location = () => plugin.location ?? plugin.data.location.default()
  const current = () => tasks()[selected()]

  const refresh = async () => {
    try {
      const res: any = await rpc.list({}, { location: location() })
      const next: TaskView[] = res?.tasks ?? []
      setTasks(next)
      if (res?.config?.root) setRoot(String(res.config.root))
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
    const prompt = await plugin.ui.dialog.prompt({
      title: "New fleet task",
      description: "Describe the task. The agent works in its own git worktree.",
      placeholder: "Fix the login redirect loop",
    })
    if (!prompt || !prompt.trim()) return
    busy = true
    try {
      const res: any = await rpc.submit({ prompt: prompt.trim() }, { location: location() })
      toast(`Queued ${res.id}`, "success")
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
      if (!res?.ok) toast(`Cannot ${name} ${task.id} in status ${task.status}`, "warning")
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
      toast(`Removed ${res?.removed ?? 0} worktree(s)`, "info")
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
      toast("This task has no session yet", "info")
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
      <text fg={COLORS.accent}>agentfleet</text>
      <text fg={COLORS.dim}>
        {root() ? `${root()} · ` : ""}
        {tasks().length} task(s) · j/k select · n new · o open session · a approve · r retry · x cancel · c clean · g refresh · q back
      </text>
      <Show when={error()}>
        <text fg={COLORS.error}>error: {error()}</text>
      </Show>
      <Show when={tasks().length === 0}>
        <text fg={COLORS.dim}>No tasks yet. Press n to submit a task.</text>
      </Show>
      <For each={tasks()}>
        {(task, index) => {
          const active = () => index() === selected()
          return (
            <box flexDirection="column">
              <text fg={active() ? COLORS.selected : COLORS.text}>
                {active() ? "▸ " : "  "}
                {GLYPH[task.status] ?? "?"} {task.title} [{task.status}] {task.branch}
              </text>
              <Show when={active()}>
                <text fg={COLORS.dim}>
                  {"    "}id {task.id} · attempts {task.attempts}/{task.maxAttempts} · ${Number(task.cost ?? 0).toFixed(3)} ·{" "}
                  {task.directory}
                </text>
                <Show when={task.sessionID}>
                  <text fg={COLORS.dim}>{"    "}session {task.sessionID}</text>
                </Show>
                <Show when={task.pendingPermission}>
                  <text fg={COLORS.warn}>
                    {"    "}! permission needed: {task.pendingPermission?.action}{" "}
                    {(task.pendingPermission?.resources ?? []).join(" ")} — press a to approve
                  </text>
                </Show>
                <Show when={task.error}>
                  <text fg={COLORS.error}>
                    {"    "}error: {task.error}
                  </text>
                </Show>
                <Show when={task.prUrl}>
                  <text fg={COLORS.accent}>
                    {"    "}PR: {task.prUrl}
                  </text>
                </Show>
                <Show when={task.prError}>
                  <text fg={COLORS.warn}>
                    {"    "}PR error: {task.prError}
                  </text>
                </Show>
                <For each={(task.log ?? []).slice(-6)}>
                  {(entry) => (
                    <text fg={COLORS.info}>
                      {"    "}
                      {entry.time?.slice(11, 19)} {entry.text}
                    </text>
                  )}
                </For>
              </Show>
            </box>
          )
        }}
      </For>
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
          title: "AgentFleet: Open fleet dashboard",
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
