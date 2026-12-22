import { Plugin } from "@opencode/plugin"
import { FleetEngine, exec } from "./engine.js"
import { Fleet } from "./rpc.js"

type Registration = {
  events: { emit: (name: "changed", data: { reason: string }) => Promise<void> }
  dispose: () => Promise<void>
}

async function resolveRoot(directory: string): Promise<string> {
  const res = await exec("git", ["-C", directory, "rev-parse", "--show-toplevel"], { timeoutMs: 10_000 })
  if (res.code === 0 && res.output.trim()) return res.output.trim().split("\n")[0]
  return directory
}

export default Plugin.define({
  id: "agentfleet",
  async setup(ctx) {
    const root = await resolveRoot(ctx.location.directory)
    const projectID = String(ctx.location.project?.id ?? root)
    let registration: Registration | undefined

    const engine = new FleetEngine(ctx, projectID, root, (reason) => {
      void registration?.events.emit("changed", { reason }).catch(() => {})
    })
    await engine.init()

    registration = await ctx.rpc.register(Fleet, {
      ping: async () => ({
        pong: "pong",
        version: ctx.app.version,
        directory: root,
        tasks: engine.state.tasks.length,
      }),
      list: async () => {
        engine.pump()
        const payload = { tasks: engine.list(), config: { ...engine.config, root: engine.root } }
        return JSON.parse(JSON.stringify(payload)) as any
      },
      submit: async (input) => {
        const task = await engine.submit(input as any)
        return { id: task.id }
      },
      cancel: async (input) => ({ ok: engine.cancel((input as { id: string }).id) }),
      retry: async (input) => ({ ok: engine.retry((input as { id: string }).id) }),
      approve: async (input) => ({ ok: await engine.approve((input as { id: string }).id) }),
      clean: async (input) => ({ removed: await engine.clean((input as { id?: string }).id) }),
    })

    const controller = new AbortController()
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
          engine.onEvent(event as any)
        }
      } catch (err) {
        if (!controller.signal.aborted) console.error("[agentfleet] event subscription ended", err)
      }
    })()

    console.log(`[agentfleet] ready root=${root} project=${projectID} tasks=${engine.state.tasks.length}`)

    return async () => {
      controller.abort()
      await registration?.dispose()
    }
  },
})
