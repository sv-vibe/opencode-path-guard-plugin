import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, test } from "node:test"
import plugin, { DEFAULTS, createGuard, loadConfig, parseConfig } from "../src/index.ts"

// Each test gets its own XDG_CONFIG_HOME (global config) and project folder.
let tmp: string, xdg: string, project: string
const savedXdg = process.env.XDG_CONFIG_HOME

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "path-guard-cfg-"))
  xdg = path.join(tmp, "xdg")
  project = path.join(tmp, "project")
  fs.mkdirSync(path.join(xdg, "opencode"), { recursive: true })
  fs.mkdirSync(path.join(project, ".opencode"), { recursive: true })
  process.env.XDG_CONFIG_HOME = xdg
})

afterEach(() => {
  if (savedXdg === undefined) delete process.env.XDG_CONFIG_HOME
  else process.env.XDG_CONFIG_HOME = savedXdg
  fs.rmSync(tmp, { recursive: true, force: true })
})

const writeGlobal = (cfg: unknown) => fs.writeFileSync(path.join(xdg, "opencode", "path-guard.json"), JSON.stringify(cfg))
const writeProject = (cfg: unknown) => fs.writeFileSync(path.join(project, ".opencode", "path-guard.json"), JSON.stringify(cfg))
const blocks = (g: ReturnType<typeof createGuard>, command: string) =>
  assert.throws(() => g.guard("shell", { command }, project), /\[path-guard\]/, `expected "${command}" to be blocked`)
const allows = (g: ReturnType<typeof createGuard>, command: string) =>
  assert.doesNotThrow(() => g.guard("shell", { command }, project), `expected "${command}" to be allowed`)

test("no config files: defaults", () => {
  const { config, errors } = loadConfig({ projectDir: project })
  assert.deepEqual(errors, [])
  assert.deepEqual(config, DEFAULTS)
})

test("published schema advertises the runtime configuration keys, types and defaults", () => {
  const schema = JSON.parse(fs.readFileSync(new URL("../schema/path-guard.schema.json", import.meta.url), "utf8"))
  const { $schema, ...options } = schema.properties
  assert.equal($schema.type, "string")
  assert.equal(schema.additionalProperties, false)
  assert.deepEqual(Object.keys(options).sort(), Object.keys(DEFAULTS).sort())

  for (const [key, value] of Object.entries(DEFAULTS)) {
    const property = options[key]
    assert.deepEqual(property.default, value, key)
    assert.equal(property.type, Array.isArray(value) ? "array" : "boolean", key)
    if (Array.isArray(value)) assert.equal(property.items.type, "string", key)
    assert.deepEqual(parseConfig({ [key]: value }, "published default"), { [key]: value })
  }
})

test("global file replaces defaults", () => {
  writeGlobal({ blockedPaths: ["/srv/data", "~/secrets"] })
  const { config, errors } = loadConfig({ projectDir: project })
  assert.deepEqual(errors, [])
  assert.deepEqual(config.blockedPaths, ["/srv/data", path.join(os.homedir(), "secrets")])
  const g = createGuard(config)
  blocks(g, "ls /srv/data/x")
  allows(g, "ls /mnt/device") // no longer in the list
})

test("opencode options override the global file", () => {
  writeGlobal({ blockedPaths: ["/srv/data"], denyInlineCode: true })
  const { config } = loadConfig({ projectDir: project, options: { blockedPaths: ["/opt/x"], denyInlineCode: false } })
  assert.deepEqual(config.blockedPaths, ["/opt/x"])
  assert.equal(config.denyInlineCode, false)
  allows(createGuard(config), "python3 -c 'print(1)'")
})

test("empty opencode options change nothing", () => {
  assert.deepEqual(loadConfig({ projectDir: project, options: {} }).config, DEFAULTS)
})

test("project file can only tighten", () => {
  writeProject({
    blockRoot: false, // ignored: cannot loosen
    denyInlineCode: false, // ignored
    blockedPaths: ["/srv/extra"], // added
    allowedVars: ["HOME", "NOT_IN_GLOBAL"], // intersected
  })
  const { config, errors } = loadConfig({ projectDir: project })
  assert.deepEqual(errors, [])
  assert.equal(config.blockRoot, true)
  assert.equal(config.denyInlineCode, true)
  assert.deepEqual(config.blockedPaths, ["/mnt/device", "/srv/extra"])
  assert.deepEqual(config.allowedVars, ["HOME"])
  const g = createGuard(config)
  blocks(g, "ls /srv/extra")
  blocks(g, "ls /mnt/device")
  blocks(g, "echo $USER")
})

test("blockRoot false allows / unless a blocked path lies under it", () => {
  const g = createGuard({ ...DEFAULTS, blockRoot: false, blockedPaths: [] })
  allows(g, "find / -maxdepth 0")
  const g2 = createGuard({ ...DEFAULTS, blockRoot: false })
  blocks(g2, "find / -maxdepth 0") // / contains /mnt/device
})

test("invalid sources are skipped and reported; the guard stays at least as strict", () => {
  fs.writeFileSync(path.join(xdg, "opencode", "path-guard.json"), "{ not json")
  writeProject({ blockedPath: ["/typo"] })
  const { config, errors } = loadConfig({ projectDir: project, options: { denyInlineCode: "no" } })
  assert.equal(errors.length, 3)
  assert.match(errors[0], /invalid JSON/)
  assert.match(errors[1], /"denyInlineCode" must be true or false/)
  assert.match(errors[2], /unknown option "blockedPath"/)
  assert.deepEqual(config, DEFAULTS)
})

test("parseConfig rejects relative paths and / in blockedPaths", () => {
  assert.throws(() => parseConfig({ blockedPaths: ["data"] }, "x"), /must be absolute/)
  assert.throws(() => parseConfig({ blockedPaths: ["/"] }, "x"), /use "blockRoot"/)
  assert.doesNotThrow(() => parseConfig({ $schema: "whatever" }, "x"))
})

test("protects config files and the plugin file", () => {
  const pluginFile = path.join(tmp, "plugin.ts")
  const { config, protectedPaths } = loadConfig({ projectDir: project, pluginFile })
  const g = createGuard(config, protectedPaths)
  const globalFile = path.join(xdg, "opencode", "path-guard.json")
  assert.throws(() => g.guard("write", { path: globalFile }, project), /protected configuration path/)
  assert.throws(() => g.guard("edit", { path: ".opencode/path-guard.json" }, project), /protected/)
  assert.throws(() => g.guard("edit", { path: "opencode.json" }, project), /protected/)
  assert.throws(() => g.guard("write", { path: pluginFile }, project), /protected/)
  blocks(g, `rm ${globalFile}`)
  blocks(g, "rm -rf .opencode/plugins")
  assert.doesNotThrow(() => g.guard("edit", { path: "src/app.ts" }, project))
  // protectConfig: false turns this off
  const off = createGuard({ ...config, protectConfig: false }, protectedPaths)
  assert.doesNotThrow(() => off.guard("edit", { path: "opencode.json" }, project))
})

test("plugin setup reads ctx.options and the files", async () => {
  writeProject({ blockedPaths: ["/srv/project-only"] })
  const hooks: Record<string, (e: any) => void> = {}
  await plugin.setup({
    options: { blockedPaths: ["/srv/from-options"] },
    location: { directory: project },
    tool: { hook: async (n: string, cb: (e: any) => void) => { hooks[`tool.${n}`] = cb } },
    shell: { hook: async (n: string, cb: (e: any) => void) => { hooks[`shell.${n}`] = cb } },
  })
  const run = (command: string) => () => hooks["tool.execute.before"]({ tool: "shell", input: { command } })
  assert.throws(run("ls /srv/from-options"), /\[path-guard\]/)
  assert.throws(run("ls /srv/project-only"), /\[path-guard\]/)
  assert.doesNotThrow(run("ls /mnt/device")) // options replaced the default list
})
