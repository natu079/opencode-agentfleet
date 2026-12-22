import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, test } from "node:test"
import { FleetEngine } from "../src/engine.js"

const tempDirs: string[] = []
const originalEnv = { ...process.env }

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try {
      execFileSync("rm", ["-rf", dir])
    } catch {
      // ignore
    }
  }
  for (const key of ["XDG_STATE_HOME", "XDG_DATA_HOME", "PATH", "GH_LOG", "GIT_CONFIG_GLOBAL"]) {
    const value = originalEnv[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

function run(cmd: string, args: string[], cwd: string): string {
  return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
}

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeRepo(files: Record<string, string> = {}): string {
  const dir = makeTempDir("agentfleet-repo-")
  run("git", ["init", "-q", "-b", "main"], dir)
  run("git", ["config", "user.name", "AgentFleet Test"], dir)
  run("git", ["config", "user.email", "test@example.com"], dir)
  writeFileSync(join(dir, "README.md"), "# test repo\n")
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true })
    writeFileSync(join(dir, rel), content)
  }
  run("git", ["add", "-A"], dir)
  run("git", ["commit", "-qm", "init"], dir)
  return dir
}

function useIsolatedEnv(): string {
  const base = makeTempDir("agentfleet-env-")
  process.env.XDG_STATE_HOME = join(base, "state")
  process.env.XDG_DATA_HOME = join(base, "data")
  // Keep tests independent of the developer's global git config (signing, hooks, ...).
  const gitConfig = join(base, "gitconfig")
  writeFileSync(gitConfig, "[commit]\n\tgpgsign = false\n")
  process.env.GIT_CONFIG_GLOBAL = gitConfig
  return base
}

type Behavior = (input: {
  sessionID: string
  text: string
  attempt: number
  engine: FleetEngine
  ctx: any
  onceReplied: () => Promise<void>
}) => Promise<void> | void

function makeHarness(repo: string, behavior: Behavior) {
  const calls = { create: [] as any[], prompt: [] as any[], interrupt: [] as any[], reply: [] as any[] }
  let sessionCounter = 0
  let promptCounter = 0
  const replyWaiters: Array<() => void> = []
  let engine: FleetEngine

  const onceReplied = () =>
    new Promise<void>((resolve) => {
      replyWaiters.push(resolve)
    })

  const ctx: any = {
    session: {
      create: async (input: any) => {
        calls.create.push(input)
        return { id: `ses_test_${++sessionCounter}`, title: input.title, location: input.location }
      },
      prompt: async (input: any) => {
        calls.prompt.push(input)
        const attempt = ++promptCounter
        setTimeout(() => {
          void Promise.resolve(
            behavior({ sessionID: input.sessionID, text: input.text, attempt, engine, ctx, onceReplied }),
          ).catch((err) => {
            engine.onEvent({
              type: "session.execution.failed",
              data: { sessionID: input.sessionID, error: { message: err instanceof Error ? err.message : String(err) } },
            })
          })
        }, 0)
        return { data: { id: "msg_test" } }
      },
      interrupt: async (input: any) => {
        calls.interrupt.push(input)
        setTimeout(() => {
          engine.onEvent({ type: "session.execution.interrupted", data: { sessionID: input.sessionID, reason: "user" } })
        }, 0)
      },
    },
    permission: {
      reply: async (input: any) => {
        calls.reply.push(input)
        engine.onEvent({ type: "permission.replied", data: input })
        for (const resolve of replyWaiters.splice(0)) resolve()
      },
    },
  }

  engine = new FleetEngine(ctx, "test-project", repo, () => {})
  return { engine, ctx, calls, onceReplied }
}

function finish(engine: FleetEngine, sessionID: string) {
  engine.onEvent({ type: "session.execution.succeeded", data: { sessionID } })
}

function fail(engine: FleetEngine, sessionID: string, message = "boom") {
  engine.onEvent({
    type: "session.execution.failed",
    data: { sessionID, error: { message, type: "provider_error" } },
  })
}

async function waitFor(predicate: () => boolean, timeoutMs = 8000, label = "condition") {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
}

test("runs a task, verifies with checks, commits, and cleans up", async () => {
  useIsolatedEnv()
  const repo = makeRepo()
  const { engine, calls } = makeHarness(repo, ({ sessionID, engine }) => {
    writeFileSync(join(engine.list()[0].directory, "answer.txt"), "42\n")
    finish(engine, sessionID)
  })
  await engine.init()
  engine.config.checks = ["test -f answer.txt", "grep -q '^42$' answer.txt"]

  const task = await engine.submit({ prompt: "create answer.txt", title: "answer 42" })
  await waitFor(() => ["done", "failed", "cancelled"].includes(task.status), 8000, "task finish")

  assert.equal(task.status, "done", task.error)
  assert.equal(task.attempts, 1)
  assert.deepEqual(task.checks.map((c) => c.exitCode), [0, 0])
  assert.equal(readFileSync(join(task.directory, "answer.txt"), "utf8"), "42\n")
  assert.equal(calls.create.length, 1)
  assert.equal(calls.create[0].location.directory, task.directory)
  assert.match(run("git", ["log", "-1", "--pretty=%s"], task.directory), /fleet: answer 42/)
  assert.equal(run("git", ["rev-parse", "--abbrev-ref", "HEAD"], task.directory).trim(), task.branch)

  const removed = await engine.clean()
  assert.equal(removed, 1)
  assert.equal(existsSync(task.directory), false)
  assert.equal(engine.list().length, 0)
})

test("sends a failed check back to the agent and succeeds on repair", async () => {
  useIsolatedEnv()
  const repo = makeRepo()
  const { engine } = makeHarness(repo, ({ sessionID, text, attempt, engine }) => {
    const dir = engine.list()[0].directory
    writeFileSync(join(dir, "answer.txt"), attempt === 1 ? "42\n" : "43\n")
    assert.match(text, attempt === 1 ? /create answer\.txt/ : /verification command/)
    finish(engine, sessionID)
  })
  await engine.init()
  engine.config.checks = ["grep -q '^43$' answer.txt"]
  engine.config.maxAttempts = 3

  const task = await engine.submit({ prompt: "create answer.txt" })
  await waitFor(() => ["done", "failed"].includes(task.status), 8000, "repair finish")

  assert.equal(task.status, "done", task.error)
  assert.equal(task.attempts, 2)
  assert.equal(task.checks[0].exitCode, 0)
  assert.match(run("git", ["show", "HEAD:answer.txt"], task.directory), /43/)
  assert.ok(task.log.some((entry) => entry.text.includes("check failed")))
})

test("fails after maxAttempts when checks never pass", async () => {
  useIsolatedEnv()
  const repo = makeRepo()
  const { engine } = makeHarness(repo, ({ sessionID, engine }) => {
    writeFileSync(join(engine.list()[0].directory, "answer.txt"), "wrong\n")
    finish(engine, sessionID)
  })
  await engine.init()
  engine.config.checks = ["grep -q '^43$' answer.txt"]
  engine.config.maxAttempts = 2

  const task = await engine.submit({ prompt: "create answer.txt", maxAttempts: 2 })
  await waitFor(() => ["done", "failed"].includes(task.status), 8000, "max attempts")

  assert.equal(task.status, "failed")
  assert.equal(task.attempts, 2)
  assert.match(task.error ?? "", /verification failed/)
})

test("autoPr pushes the branch and opens a PR with gh", async () => {
  useIsolatedEnv()
  const repo = makeRepo()
  const remote = join(makeTempDir("agentfleet-remote-"), "origin.git")
  run("git", ["init", "--bare", "-q", remote], tmpdir())
  run("git", ["remote", "add", "origin", remote], repo)
  const bin = makeTempDir("agentfleet-bin-")
  const ghLog = join(bin, "gh.log")
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh\necho "$@" >> "$GH_LOG"\necho https://github.com/example/repo/pull/42\n`,
  )
  chmodSync(join(bin, "gh"), 0o755)
  process.env.PATH = `${bin}:${process.env.PATH}`
  process.env.GH_LOG = ghLog

  const { engine } = makeHarness(repo, ({ sessionID, engine }) => {
    writeFileSync(join(engine.list()[0].directory, "answer.txt"), "42\n")
    finish(engine, sessionID)
  })
  await engine.init()
  engine.config.autoPr = true

  const task = await engine.submit({ prompt: "create answer.txt", title: "auto pr task" })
  await waitFor(() => ["done", "failed"].includes(task.status), 8000, "autoPr finish")

  assert.equal(task.status, "done", task.error)
  assert.equal(task.prUrl, "https://github.com/example/repo/pull/42")
  assert.equal(task.prError, undefined)
  const ghArgs = readFileSync(ghLog, "utf8")
  assert.match(ghArgs, /pr create --title auto pr task/)
  const refs = run("git", ["ls-remote", "--heads", remote], repo)
  assert.match(refs, new RegExp(`refs/heads/${task.branch}`))
})

test("records prError when pushing fails but keeps the task done", async () => {
  useIsolatedEnv()
  const repo = makeRepo()
  const { engine } = makeHarness(repo, ({ sessionID, engine }) => {
    writeFileSync(join(engine.list()[0].directory, "answer.txt"), "42\n")
    finish(engine, sessionID)
  })
  await engine.init()
  engine.config.autoPr = true

  const task = await engine.submit({ prompt: "create answer.txt" })
  await waitFor(() => ["done", "failed"].includes(task.status), 8000, "autoPr no remote")

  assert.equal(task.status, "done", task.error)
  assert.match(task.prError ?? "", /git push failed/)
})

test("cancel interrupts a running session", async () => {
  useIsolatedEnv()
  const repo = makeRepo()
  const { engine, calls } = makeHarness(repo, async ({ sessionID, engine }) => {
    await new Promise((resolve) => setTimeout(resolve, 400))
    if (engine.list()[0].status !== "cancelled") finish(engine, sessionID)
  })
  await engine.init()

  const task = await engine.submit({ prompt: "long running task" })
  await waitFor(() => task.status === "running" && calls.prompt.length === 1, 4000, "task started")
  assert.equal(engine.cancel(task.id), true)
  await waitFor(() => calls.interrupt.length === 1, 4000, "interrupt called")
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(task.status, "cancelled")
})

test("failed execution can be retried and then succeeds", async () => {
  useIsolatedEnv()
  const repo = makeRepo()
  const { engine } = makeHarness(repo, ({ sessionID, attempt, engine }) => {
    if (attempt === 1) {
      fail(engine, sessionID, "provider exploded")
      return
    }
    writeFileSync(join(engine.list()[0].directory, "answer.txt"), "42\n")
    finish(engine, sessionID)
  })
  await engine.init()

  const task = await engine.submit({ prompt: "create answer.txt" })
  await waitFor(() => task.status === "failed", 4000, "first failure")
  assert.match(task.error ?? "", /provider exploded/)
  assert.equal(engine.retry(task.id), true)
  await waitFor(() => ["done", "failed"].includes(task.status) && task.attempts > 0, 8000, "retry finish")

  assert.equal(task.status, "done", task.error)
  assert.equal(task.attempts, 1)
  assert.ok(readFileSync(join(task.directory, "answer.txt"), "utf8").includes("42"))
})

test("pauses on permission requests until approved", async () => {
  useIsolatedEnv()
  const repo = makeRepo()
  const { engine, calls, ctx } = makeHarness(repo, async ({ sessionID, engine, onceReplied }) => {
    const replied = onceReplied()
    engine.onEvent({
      type: "permission.asked",
      data: { id: "perm_1", sessionID, action: "read", resources: ["*.env"] },
    })
    await replied
    writeFileSync(join(engine.list()[0].directory, "answer.txt"), "42\n")
    finish(engine, sessionID)
  })
  await engine.init()

  const task = await engine.submit({ prompt: "needs approval" })
  await waitFor(() => task.pendingPermission !== undefined, 4000, "pending permission")
  assert.equal(task.status, "running")
  assert.equal(calls.reply.length, 0)
  assert.equal(await engine.approve(task.id), true)
  await waitFor(() => task.status === "done", 8000, "approved finish")

  assert.equal(calls.reply.length, 1)
  assert.deepEqual(calls.reply[0], { sessionID: task.sessionID, requestID: "perm_1", decision: "once" })
  assert.equal(task.pendingPermission, undefined)
})

test("autoApprove answers permission requests automatically", async () => {
  useIsolatedEnv()
  const repo = makeRepo()
  const { engine, calls } = makeHarness(repo, async ({ sessionID, engine, onceReplied }) => {
    const replied = onceReplied()
    engine.onEvent({
      type: "permission.asked",
      data: { id: "perm_auto", sessionID, action: "read", resources: ["*.env"] },
    })
    await replied
    writeFileSync(join(engine.list()[0].directory, "answer.txt"), "42\n")
    finish(engine, sessionID)
  })
  await engine.init()
  engine.config.autoApprove = true

  const task = await engine.submit({ prompt: "auto approve" })
  await waitFor(() => task.status === "done", 8000, "auto approve finish")
  assert.equal(calls.reply.length, 1)
  assert.equal(calls.reply[0].decision, "once")
})

test("stops a task when the cost limit is exceeded", async () => {
  useIsolatedEnv()
  const repo = makeRepo()
  const { engine } = makeHarness(repo, ({ sessionID, engine }) => {
    engine.onEvent({ type: "session.usage.updated", data: { sessionID, cost: 7.5 } })
    finish(engine, sessionID)
  })
  await engine.init()
  engine.config.maxCostUsd = 2

  const task = await engine.submit({ prompt: "expensive task" })
  await waitFor(() => task.status === "failed", 8000, "cost failure")
  assert.match(task.error ?? "", /cost limit exceeded/)
  assert.equal(task.cost, 7.5)
})
