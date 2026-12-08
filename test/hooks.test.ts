// Loads the plugin against a mock of the opencode v2.4.x plugin context and runs both hooks.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { test } from "node:test"
import plugin from "../src/index.ts"

async function load() {
  const hooks: Record<string, (event: any) => void> = {}
  const ctx = {
    location: { directory: "/home/nkt/proj" },
    tool: { hook: async (name: string, cb: (e: any) => void) => { hooks[`tool.${name}`] = cb } },
    shell: { hook: async (name: string, cb: (e: any) => void) => { hooks[`shell.${name}`] = cb } },
  }
  await plugin.setup(ctx)
  return hooks
}

const shellEvent = (command: string, cwd: string) => ({ command, cwd, timeout: 1000, shell: "bash", env: {} })

test("exports the v2 module shape opencode validates", () => {
  assert.equal(typeof plugin.id, "string")
  assert.equal(typeof plugin.setup, "function")
})

test("registers tool.execute.before and shell.create.before", async () => {
  assert.deepEqual(Object.keys(await load()).sort(), ["shell.create.before", "tool.execute.before"])
})

test("tool.execute.before rejects a root search", async () => {
  const hooks = await load()
  assert.throws(() => hooks["tool.execute.before"]({ tool: "shell", input: { command: "find / -name x" } }), /filesystem root/)
})

test("shell.create.before swaps a blocked command for a refusal that exits 126", async () => {
  const hooks = await load()
  const event = shellEvent("find .. -maxdepth 0", "/tmp") // session cwd moved to /tmp by the cd tool
  hooks["shell.create.before"](event)
  assert.throws(
    () => execFileSync("bash", ["-c", event.command], { stdio: "pipe" }),
    (e: any) => e.status === 126 && /filesystem root/.test(String(e.stderr)),
  )
})

test("shell.create.before leaves a safe command alone", async () => {
  const hooks = await load()
  const event = shellEvent("echo fine", "/tmp")
  hooks["shell.create.before"](event)
  assert.equal(event.command, "echo fine")
})
