export type TaskStatus =
  | "queued"
  | "running"
  | "verifying"
  | "repairing"
  | "pr"
  | "done"
  | "failed"
  | "cancelled"

export interface CheckResult {
  command: string
  exitCode: number | null
  durationMs: number
  output: string
}

export interface LogEntry {
  time: string
  text: string
}

export interface PermissionInfo {
  requestID: string
  action: string
  resources: string[]
}

export interface Task {
  id: string
  title: string
  prompt: string
  repo: string
  directory: string
  branch: string
  base: string
  status: TaskStatus
  sessionID?: string
  attempts: number
  maxAttempts: number
  cost: number
  model?: string
  agent?: string
  autoPr: boolean
  checkCommands: string[]
  checks: CheckResult[]
  error?: string
  prUrl?: string
  prError?: string
  pendingPermission?: PermissionInfo
  createdAt: string
  updatedAt: string
  log: LogEntry[]
}

export type LanguagePreference = "auto" | "ja" | "en"

export interface FleetConfig {
  language: LanguagePreference
  concurrency: number
  maxAttempts: number
  maxCostUsd: number
  timeoutMinutes: number
  checkTimeoutMinutes: number
  checks: string[]
  agent?: string
  model?: string
  autoPr: boolean
  autoApprove: boolean
  base?: string
}

export interface TaskOptions {
  title?: string
  repo?: string
  base?: string
  checks?: string[]
  model?: string
  agent?: string
  autoPr?: boolean
  maxAttempts?: number
}

export interface FleetState {
  tasks: Task[]
}

export const DEFAULT_CONFIG: FleetConfig = {
  language: "auto",
  concurrency: 2,
  maxAttempts: 3,
  maxCostUsd: 5,
  timeoutMinutes: 30,
  checkTimeoutMinutes: 10,
  checks: [],
  autoPr: false,
  autoApprove: false,
}

export function now(): string {
  return new Date().toISOString()
}
