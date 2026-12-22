import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, join } from "node:path"
import type { Context } from "@opencode/plugin/promise/plugin"
import {
  DEFAULT_CONFIG,
  now,
  type CheckResult,
  type FleetConfig,
  type FleetState,
  type Task,
  type TaskOptions,
} from "./types.js"

export interface RunResult {
  ok: boolean
  status: "succeeded" | "failed" | "interrupted" | "timeout"
  error?: string
}

interface ExecResult {
  code: number | null
  output: string
  timedOut: boolean
}

const OUTPUT_LIMIT = 8000
const LOG_LIMIT = 80

function clip(text: string, max = OUTPUT_LIMIT): string {
  if (text.length <= max) return text
  return `…${text.slice(text.length - max)}`
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

function stateDir(): string {
  const base = process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state")
  return join(base, "agentfleet")
}

function worktreeRoot(): string {
  const base = process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share")
  return join(base, "agentfleet", "worktrees")
}

export function exec(
  cmd: string,
  args: string[],
  options: { cwd?: string; timeoutMs?: number; shell?: boolean } = {},
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: options.cwd,
      shell: options.shell ?? false,
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    })
    let output = ""
    let timedOut = false
    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true
          child.kill("SIGKILL")
        }, options.timeoutMs)
      : undefined
    child.stdout?.on("data", (chunk) => {
      output = clip(output + String(chunk))
    })
    child.stderr?.on("data", (chunk) => {
      output = clip(output + String(chunk))
    })
    child.on("error", (err) => {
      if (timer) clearTimeout(timer)
      resolve({ code: null, output: clip(output + errorMessage(err)), timedOut })
    })
    child.on("close", (code) => {
      if (timer) clearTimeout(timer)
      resolve({ code, output: clip(output), timedOut })
    })
  })
}

export class FleetEngine {
  readonly state: FleetState = { tasks: [] }
  readonly config: FleetConfig = { ...DEFAULT_CONFIG }
  readonly root: string
  private readonly ctx: Context
  private readonly projectID: string
  private readonly stateFile: string
  private readonly emitChange: (reason: string) => void
  private readonly waiters = new Map<string, (result: RunResult) => void>()
  private readonly running = new Set<string>()
  private readonly cancelRequested = new Set<string>()
  private readonly sessionTasks = new Map<string, string>()
  private readonly latestCost = new Map<string, number>()
  private pendingSave = false

  constructor(ctx: Context, projectID: string, root: string, emitChange: (reason: string) => void) {
    this.ctx = ctx
    this.projectID = projectID
    this.root = root
    this.emitChange = emitChange
    this.stateFile = join(stateDir(), `${projectID.replace(/[^a-zA-Z0-9._-]/g, "_")}.json`)
  }

  async init(): Promise<void> {
    this.loadConfig()
    this.loadState()
    let changed = false
    for (const task of this.state.tasks) {
      if (task.sessionID) this.sessionTasks.set(task.sessionID, task.id)
      if (["running", "verifying", "repairing", "pr"].includes(task.status)) {
        task.status = "failed"
        task.error = "Interrupted by server restart"
        task.updatedAt = now()
        this.addLog(task, "marked failed: interrupted by server restart")
        changed = true
      }
    }
    if (changed) this.save()
  }

  private loadConfig(): void {
    const file = join(this.root, ".opencode", "agentfleet.json")
    if (!existsSync(file)) return
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<FleetConfig>
      Object.assign(this.config, DEFAULT_CONFIG, parsed)
      this.addLogSafe(`loaded config from ${file}`)
    } catch (err) {
      this.addLogSafe(`failed to parse ${file}: ${errorMessage(err)}`)
    }
  }

  private logLines: string[] = []
  private addLogSafe(line: string): void {
    this.logLines.push(line)
    console.log(`[agentfleet] ${line}`)
  }

  private loadState(): void {
    if (!existsSync(this.stateFile)) return
    try {
      const parsed = JSON.parse(readFileSync(this.stateFile, "utf8")) as FleetState
      if (Array.isArray(parsed.tasks)) this.state.tasks = parsed.tasks
    } catch {
      // Start fresh when the state file is corrupted.
    }
  }

  save(): void {
    if (this.pendingSave) return
    this.pendingSave = true
    queueMicrotask(() => {
      this.pendingSave = false
      try {
        mkdirSync(stateDir(), { recursive: true })
        const tmp = `${this.stateFile}.${process.pid}.tmp`
        writeFileSync(tmp, JSON.stringify(this.state, null, 2))
        renameSync(tmp, this.stateFile)
      } catch (err) {
        console.error("[agentfleet] failed to save state", err)
      }
    })
  }

  private addLog(task: Task, text: string): void {
    task.log.push({ time: now(), text })
    if (task.log.length > LOG_LIMIT) task.log.splice(0, task.log.length - LOG_LIMIT)
  }

  private setStatus(task: Task, status: Task["status"]): void {
    task.status = status
    task.updatedAt = now()
  }

  private emit(reason: string): void {
    try {
      this.emitChange(reason)
    } catch {
      // Emission failures must never break task processing.
    }
  }

  private commit(task: Task): void {
    task.updatedAt = now()
    this.save()
    this.emit("task")
  }

  list(): Task[] {
    return [...this.state.tasks].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  }

  get(id: string): Task | undefined {
    return this.state.tasks.find((task) => task.id === id)
  }

  private async resolveBase(explicit?: string): Promise<string> {
    if (explicit) return explicit
    if (this.config.base) return this.config.base
    const res = await exec("git", ["-C", this.root, "rev-parse", "--abbrev-ref", "HEAD"])
    const branch = res.output.trim()
    return res.code === 0 && branch && branch !== "HEAD" ? branch : "HEAD"
  }

  async submit(input: { prompt: string } & TaskOptions): Promise<Task> {
    const id = `t-${Date.now().toString(36)}-${randomBytes(2).toString("hex")}`
    const title = (input.title?.trim() || input.prompt.replace(/\s+/g, " ").trim().slice(0, 60) || id).slice(0, 80)
    const task: Task = {
      id,
      title,
      prompt: input.prompt,
      repo: this.root,
      directory: join(worktreeRoot(), basename(this.root), id),
      branch: `fleet/${id}`,
      base: await this.resolveBase(input.base),
      status: "queued",
      attempts: 0,
      maxAttempts: Math.max(1, input.maxAttempts ?? this.config.maxAttempts),
      cost: 0,
      model: input.model ?? this.config.model,
      agent: input.agent ?? this.config.agent,
      autoPr: input.autoPr ?? this.config.autoPr,
      checkCommands: input.checks ?? this.config.checks,
      checks: [],
      createdAt: now(),
      updatedAt: now(),
      log: [],
    }
    if (task.checkCommands.length > 0) {
      task.log.push({ time: now(), text: `checks: ${task.checkCommands.join(" ; ")}` })
    }
    this.state.tasks.push(task)
    this.addLog(task, `queued on ${task.base} -> ${task.branch}`)
    this.save()
    this.emit("submitted")
    this.pump()
    return task
  }

  cancel(id: string): boolean {
    const task = this.get(id)
    if (!task) return false
    if (task.status === "done" || task.status === "failed" || task.status === "cancelled") return false
    this.cancelRequested.add(task.id)
    const wasQueued = task.status === "queued"
    this.setStatus(task, "cancelled")
    task.pendingPermission = undefined
    this.addLog(task, "cancelled")
    this.commit(task)
    if (!wasQueued && task.sessionID) {
      void this.ctx.session.interrupt({ sessionID: task.sessionID } as any).catch(() => {})
    }
    return true
  }

  retry(id: string): boolean {
    const task = this.get(id)
    if (!task) return false
    if (!["failed", "cancelled"].includes(task.status)) return false
    this.cancelRequested.delete(task.id)
    task.status = "queued"
    task.error = undefined
    task.prError = undefined
    task.pendingPermission = undefined
    task.checks = []
    task.attempts = 0
    task.updatedAt = now()
    this.addLog(task, "retry requested")
    this.save()
    this.emit("retried")
    this.pump()
    return true
  }

  async approve(id: string): Promise<boolean> {
    const task = this.get(id)
    if (!task || !task.pendingPermission || !task.sessionID) return false
    const pending = task.pendingPermission
    await this.ctx.permission.reply({
      sessionID: task.sessionID,
      requestID: pending.requestID,
      decision: "once",
    } as any)
    task.pendingPermission = undefined
    this.addLog(task, `approved permission: ${pending.action} ${pending.resources.join(", ")}`)
    this.commit(task)
    return true
  }

  async clean(id?: string): Promise<number> {
    const targets = this.state.tasks.filter(
      (task) =>
        (!id || task.id === id) &&
        ["done", "failed", "cancelled"].includes(task.status) &&
        !this.running.has(task.id),
    )
    let removed = 0
    for (const task of targets) {
      if (existsSync(task.directory)) {
        await exec("git", ["-C", task.repo, "worktree", "remove", "--force", task.directory], { timeoutMs: 60_000 })
      }
      this.state.tasks = this.state.tasks.filter((item) => item.id !== task.id)
      this.sessionTasks.delete(task.sessionID ?? "")
      removed += 1
    }
    if (removed > 0) {
      this.save()
      this.emit("cleaned")
    }
    return removed
  }

  private taskBySession(sessionID: string | undefined): Task | undefined {
    if (!sessionID) return undefined
    const id = this.sessionTasks.get(sessionID)
    return id ? this.get(id) : undefined
  }

  onEvent(event: { type: string; [key: string]: any }): void {
    const data = event.data ?? {}
    switch (event.type) {
      case "session.execution.succeeded":
      case "session.execution.failed":
      case "session.execution.interrupted": {
        const sessionID: string | undefined = data.sessionID ?? event.durable?.aggregateID
        if (!sessionID) return
        const waiter = this.waiters.get(sessionID)
        if (!waiter) return
        this.waiters.delete(sessionID)
        if (event.type === "session.execution.succeeded") {
          waiter({ ok: true, status: "succeeded" })
        } else if (event.type === "session.execution.failed") {
          const detail = data.error?.message ?? data.error?.type ?? JSON.stringify(data.error ?? {})
          waiter({ ok: false, status: "failed", error: `agent execution failed: ${detail}` })
        } else {
          waiter({ ok: false, status: "interrupted", error: `agent execution interrupted (${data.reason ?? "unknown"})` })
        }
        return
      }
      case "session.usage.updated": {
        const sessionID: string | undefined = data.sessionID
        if (!sessionID) return
        if (typeof data.cost === "number") {
          this.latestCost.set(sessionID, data.cost)
          const task = this.taskBySession(sessionID)
          if (task && data.cost > task.cost) {
            task.cost = data.cost
            task.updatedAt = now()
            this.save()
            this.emit("usage")
          }
        }
        return
      }
      case "session.tool.called": {
        const task = this.taskBySession(data.sessionID)
        if (!task) return
        const input = data.input && typeof data.input === "object" ? data.input : undefined
        const hint = input
          ? (input.path ?? input.command ?? input.description ?? input.pattern ?? input.query ?? "")
          : ""
        this.addLog(task, `tool${hint ? `: ${String(hint).slice(0, 80)}` : ""}`)
        task.updatedAt = now()
        this.save()
        this.emit("tool")
        return
      }
      case "permission.asked": {
        const task = this.taskBySession(data.sessionID)
        if (!task || !this.running.has(task.id)) return
        const requestID: string | undefined = data.id ?? data.requestID
        if (!requestID) return
        if (this.config.autoApprove) {
          void this.ctx.permission
            .reply({ sessionID: data.sessionID, requestID, decision: "once" } as any)
            .catch(() => {})
          return
        }
        task.pendingPermission = {
          requestID,
          action: String(data.action ?? ""),
          resources: Array.isArray(data.resources) ? data.resources.map(String) : [],
        }
        this.addLog(task, `permission requested: ${task.pendingPermission.action} ${task.pendingPermission.resources.join(" ")}`)
        this.commit(task)
        return
      }
      case "permission.replied": {
        const task = this.taskBySession(data.sessionID)
        if (!task) return
        if (task.pendingPermission && (!data.requestID || data.requestID === task.pendingPermission.requestID)) {
          task.pendingPermission = undefined
          this.commit(task)
        }
        return
      }
    }
  }

  pump(): void {
    try {
      const active = this.state.tasks.filter((task) => this.running.has(task.id)).length
      const slots = Math.max(0, this.config.concurrency - active)
      if (slots === 0) return
      const queued = this.state.tasks
        .filter((task) => task.status === "queued" && !this.running.has(task.id))
        .sort((a, b) => (a.createdAt > b.createdAt ? 1 : -1))
        .slice(0, slots)
      for (const task of queued) {
        this.running.add(task.id)
        void this.processTask(task)
          .catch((err) => this.fail(task, errorMessage(err)))
          .finally(() => {
            this.running.delete(task.id)
            this.pump()
          })
      }
    } catch (err) {
      console.error("[agentfleet] pump failed", err)
    }
  }

  private waitForRun(sessionID: string, timeoutMs: number): Promise<RunResult> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.waiters.get(sessionID) === done) this.waiters.delete(sessionID)
        resolve({ ok: false, status: "timeout", error: `timed out after ${Math.round(timeoutMs / 60000)}m` })
      }, timeoutMs)
      const done = (result: RunResult) => {
        clearTimeout(timer)
        resolve(result)
      }
      this.waiters.set(sessionID, done)
    })
  }

  private async prepareWorktree(task: Task): Promise<void> {
    if (existsSync(join(task.directory, ".git"))) return
    mkdirSync(join(task.directory, ".."), { recursive: true })
    const res = await exec("git", ["-C", task.repo, "worktree", "add", "-b", task.branch, task.directory, task.base], {
      timeoutMs: 60_000,
    })
    if (res.code !== 0) {
      const exists = await exec("git", ["-C", task.repo, "rev-parse", "--verify", task.branch])
      if (exists.code === 0) {
        const res2 = await exec("git", ["-C", task.repo, "worktree", "add", task.directory, task.branch], {
          timeoutMs: 60_000,
        })
        if (res2.code === 0) return
        throw new Error(`failed to create worktree: ${res2.output.trim()}`)
      }
      throw new Error(`failed to create worktree: ${res.output.trim()}`)
    }
  }

  private parseModel(model?: string): { providerID: string; id: string } | undefined {
    if (!model) return undefined
    const index = model.indexOf("/")
    if (index <= 0) return undefined
    return { providerID: model.slice(0, index), id: model.slice(index + 1) }
  }

  private async ensureSession(task: Task): Promise<string> {
    if (task.sessionID) return task.sessionID
    const model = this.parseModel(task.model)
    const created = await this.ctx.session.create({
      title: `fleet: ${task.title}`.slice(0, 80),
      location: { directory: task.directory },
      ...(model ? { model } : {}),
      ...(task.agent ? { agent: task.agent } : {}),
    } as any)
    task.sessionID = String(created.id)
    this.sessionTasks.set(task.sessionID, task.id)
    this.addLog(task, `session ${task.sessionID} (${task.directory})`)
    this.commit(task)
    return task.sessionID
  }

  private async runChecks(task: Task): Promise<CheckResult[]> {
    const commands = task.checkCommands ?? []
    if (commands.length === 0) {
      this.addLog(task, "no checks configured; accepting agent result")
      this.save()
      return []
    }
    const results: CheckResult[] = []
    for (const command of commands) {
      this.setStatus(task, "verifying")
      this.addLog(task, `check: ${command}`)
      this.commit(task)
      const started = Date.now()
      const res = await exec("sh", ["-c", command], {
        cwd: task.directory,
        timeoutMs: this.config.checkTimeoutMinutes * 60_000,
      })
      const result: CheckResult = {
        command,
        exitCode: res.timedOut ? null : res.code,
        durationMs: Date.now() - started,
        output: res.timedOut ? clip(`${res.output}\n[timed out]`) : res.output,
      }
      results.push(result)
      this.addLog(task, `${result.exitCode === 0 ? "✓" : "✗"} ${command} (exit ${result.exitCode ?? "timeout"}, ${(result.durationMs / 1000).toFixed(1)}s)`)
      this.save()
      if (result.exitCode !== 0) break
    }
    return results
  }

  private async processTask(task: Task): Promise<void> {
    try {
      this.addLog(task, "preparing worktree")
      this.commit(task)
      await this.prepareWorktree(task)
      if (this.cancelRequested.has(task.id)) return this.finishCancelled(task)
      const sessionID = await this.ensureSession(task)
      let promptText = buildInitialPrompt(task)
      while (true) {
        if (this.cancelRequested.has(task.id)) return this.finishCancelled(task)
        if (task.attempts >= task.maxAttempts) {
          this.fail(task, "maximum attempts reached")
          return
        }
        task.attempts += 1
        this.setStatus(task, "running")
        this.addLog(task, `attempt ${task.attempts}/${task.maxAttempts}: prompting agent`)
        this.commit(task)
        const wait = this.waitForRun(sessionID, this.config.timeoutMinutes * 60_000)
        await this.ctx.session.prompt({ sessionID, text: promptText } as any)
        const result = await wait
        task.cost = Math.max(task.cost, this.latestCost.get(sessionID) ?? 0)
        if (this.cancelRequested.has(task.id)) return this.finishCancelled(task)
        if (!result.ok) {
          if (result.status === "timeout" && task.sessionID) {
            void this.ctx.session.interrupt({ sessionID: task.sessionID } as any).catch(() => {})
          }
          this.fail(task, result.error ?? `agent run ${result.status}`)
          return
        }
        this.addLog(task, `agent finished (attempt ${task.attempts}, cost $${task.cost.toFixed(3)})`)
        if (task.cost > this.config.maxCostUsd) {
          this.fail(task, `cost limit exceeded: $${task.cost.toFixed(2)} > $${this.config.maxCostUsd.toFixed(2)}`)
          return
        }
        const checks = await this.runChecks(task)
        task.checks = checks
        const failed = checks.find((check) => check.exitCode !== 0)
        if (!failed) break
        if (this.cancelRequested.has(task.id)) return this.finishCancelled(task)
        if (task.attempts >= task.maxAttempts) {
          this.fail(task, `verification failed: ${failed.command} (exit ${failed.exitCode ?? "timeout"})`)
          return
        }
        this.setStatus(task, "repairing")
        this.addLog(task, `check failed (${failed.command}); sending failure back to the agent`)
        this.commit(task)
        promptText = buildRepairPrompt(failed)
      }
      this.setStatus(task, "pr")
      this.addLog(task, "preparing commit")
      this.commit(task)
      await this.finalize(task)
    } catch (err) {
      this.fail(task, errorMessage(err))
    }
  }

  private async finalize(task: Task): Promise<void> {
    const add = await exec("git", ["-C", task.directory, "add", "-A"], { timeoutMs: 60_000 })
    if (add.code !== 0) throw new Error(`git add failed: ${add.output.trim()}`)
    const status = await exec("git", ["-C", task.directory, "status", "--porcelain"], { timeoutMs: 60_000 })
    if (status.output.trim()) {
      const message = `fleet: ${task.title}`.slice(0, 72)
      const commit = await exec("git", ["-C", task.directory, "commit", "-m", message], { timeoutMs: 120_000 })
      if (commit.code !== 0) throw new Error(`git commit failed: ${commit.output.trim()}`)
      this.addLog(task, `committed: ${message}`)
    } else {
      this.addLog(task, "no file changes to commit")
    }
    if (task.autoPr) {
      const branch = await exec("git", ["-C", task.directory, "rev-parse", "--abbrev-ref", "HEAD"])
      const head = branch.output.trim() || task.branch
      const push = await exec("git", ["-C", task.directory, "push", "-u", "origin", "HEAD"], { timeoutMs: 120_000 })
      if (push.code !== 0) {
        task.prError = `git push failed: ${push.output.trim()}`
        this.addLog(task, task.prError)
      } else {
        const body = buildPrBody(task)
        const pr = await exec(
          "gh",
          ["pr", "create", "--title", task.title, "--body", body, "--base", task.base, "--head", head],
          { cwd: task.directory, timeoutMs: 120_000 },
        )
        if (pr.code === 0) {
          task.prUrl = pr.output.trim().split(/\s+/).find((part) => part.startsWith("http")) ?? pr.output.trim()
          this.addLog(task, `pull request: ${task.prUrl}`)
        } else {
          task.prError = `gh pr create failed: ${pr.output.trim()}`
          this.addLog(task, task.prError)
        }
      }
    }
    this.setStatus(task, "done")
    task.pendingPermission = undefined
    this.save()
    this.emit("done")
  }

  private finishCancelled(task: Task): void {
    this.setStatus(task, "cancelled")
    task.pendingPermission = undefined
    this.save()
    this.emit("cancelled")
  }

  private fail(task: Task, message: string): void {
    this.setStatus(task, "failed")
    task.error = message
    task.pendingPermission = undefined
    this.addLog(task, `failed: ${message}`)
    this.save()
    this.emit("failed")
  }
}

function buildInitialPrompt(task: Task): string {
  return [
    task.prompt.trim(),
    "",
    "---",
    `You are running in an isolated git worktree on branch \`${task.branch}\`.`,
    "Complete the task by editing files in the current working directory.",
    "Do not push, do not create pull requests, and do not ask the user questions; work autonomously.",
    "Summarize what you changed when you are done.",
  ].join("\n")
}

function buildRepairPrompt(failed: CheckResult): string {
  return [
    `The verification command \`${failed.command}\` failed (exit ${failed.exitCode ?? "timeout"}).`,
    "Here is the output:",
    "",
    "```",
    failed.output.trim(),
    "```",
    "",
    "Fix the root cause so this command passes, then reply with a short summary of the fix.",
  ].join("\n")
}

function buildPrBody(task: Task): string {
  const checkLines =
    task.checks.length > 0
      ? task.checks.map((check) => `- [x] \`${check.command}\` (exit ${check.exitCode})`).join("\n")
      : "- (no checks configured)"
  return [
    "Created by agentfleet.",
    "",
    "### Task",
    "",
    task.prompt.trim(),
    "",
    "### Verification",
    "",
    checkLines,
    "",
    `- Attempts: ${task.attempts}/${task.maxAttempts}`,
    `- Cost: $${task.cost.toFixed(3)}`,
  ].join("\n")
}
