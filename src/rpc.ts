import { Rpc } from "@opencode/plugin/rpc"

const emptyObject = { type: "object", properties: {}, additionalProperties: false } as const
const looseObject = { type: "object", additionalProperties: true } as const

export const Fleet = Rpc.define({
  id: "agentfleet",
  methods: {
    ping: {
      input: emptyObject,
      output: {
        type: "object",
        properties: {
          pong: { type: "string" },
          version: { type: "string" },
          directory: { type: "string" },
          tasks: { type: "number" },
        },
        required: ["pong", "version", "directory", "tasks"],
        additionalProperties: false,
      },
    },
    list: {
      input: emptyObject,
      output: {
        type: "object",
        properties: {
          tasks: { type: "array", items: looseObject },
          config: looseObject,
        },
        required: ["tasks", "config"],
        additionalProperties: false,
      },
    },
    submit: {
      input: {
        type: "object",
        properties: {
          prompt: { type: "string" },
          title: { type: "string" },
          base: { type: "string" },
          checks: { type: "array", items: { type: "string" } },
          model: { type: "string" },
          agent: { type: "string" },
          autoPr: { type: "boolean" },
          maxAttempts: { type: "number" },
        },
        required: ["prompt"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          id: { type: "string" },
        },
        required: ["id"],
        additionalProperties: false,
      },
    },
    cancel: {
      input: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        additionalProperties: false,
      },
    },
    retry: {
      input: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        additionalProperties: false,
      },
    },
    approve: {
      input: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        additionalProperties: false,
      },
    },
    clean: {
      input: {
        type: "object",
        properties: { id: { type: "string" } },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { removed: { type: "number" } },
        required: ["removed"],
        additionalProperties: false,
      },
    },
  },
  events: {
    changed: {
      schema: {
        type: "object",
        properties: {
          reason: { type: "string" },
        },
        required: ["reason"],
        additionalProperties: false,
      },
    },
  },
})
