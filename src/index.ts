// opencode v2.4.x plugin: refuse any tool call that would search the filesystem root (/)
// or touch protected folders (default /mnt/device). No dependencies.
//
// Configuration, applied in this order (see README.md):
//   1. built-in defaults (DEFAULTS below)
//   2. ~/.config/opencode/path-guard.json             trusted: replaces values
//   3. opencode.json  "plugins": [{ "package": ..., "options": {...} }]   trusted: replaces values
//   4. <project>/.opencode/path-guard.json            can only add restrictions
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

export interface GuardConfig {
  /** Refuse searches of the filesystem root (/). */
  blockRoot: boolean
  /** Folders to refuse: each one, everything inside it, and every folder above it. */
  blockedPaths: string[]
  /** Shell variables commands may expand; any other $VAR is refused. */
  allowedVars: string[]
  /** Refuse eval, source, sh -c, python -c, node -e and similar, which can hide paths. */
  denyInlineCode: boolean
  /** Refuse changes to this plugin's config files, opencode config files and the plugin itself. */
  protectConfig: boolean
}

export const DEFAULTS: GuardConfig = Object.freeze({
  blockRoot: true,
  blockedPaths: ["/mnt/device"],
  allowedVars: ["HOME", "PWD", "USER", "TMPDIR", "?", "$", "!", "#"],
  denyInlineCode: true,
  protectConfig: true,
}) as GuardConfig

export const CONFIG_FILE = "path-guard.json"

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "busybox"])
const INTERPRETERS: Record<string, string[]> = {
  python: ["-c"], python3: ["-c"], node: ["-e", "--eval", "-p", "--print"], bun: ["-e", "--eval"],
  deno: ["eval"], perl: ["-e", "-E"], ruby: ["-e"], php: ["-r"], lua: ["-e"],
}
const WRAPPERS = new Set(["sudo", "doas", "env", "nice", "nohup", "time", "command", "builtin", "exec", "xargs", "stdbuf", "ionice", "timeout", "unbuffer"])
const SEPARATORS = new Set([";", "&", "|", "&&", "||", "|&", "(", ")", "\n"])

const home = () => process.env.HOME || os.homedir()

function expandHome(p: string) {
  if (p === "~" || p.startsWith("~/")) return home() + p.slice(1)
  return p.replace(/^\$\{?HOME\}?(?=\/|$)/, home())
}

/** opencode's global config folder. */
export const globalConfigDir = () =>
  path.join(process.env.XDG_CONFIG_HOME || path.join(home(), ".config"), "opencode")

/** Part of a path before its first glob/brace character, e.g. "/mnt/*" -> "/mnt/". */
const globPrefix = (p: string) => p.split(/[*?[{]/, 1)[0]

const isInside = (n: string, t: string) => n === t || n.startsWith(t === "/" ? t : t + "/")

// ---- configuration loading -------------------------------------------------

type Partial_ = Partial<GuardConfig>
const KEYS: Record<keyof GuardConfig, "boolean" | "string[]"> = {
  blockRoot: "boolean", blockedPaths: "string[]", allowedVars: "string[]", denyInlineCode: "boolean", protectConfig: "boolean",
}

/** Validates one config source. Unknown keys and wrong types are errors, so a typo never loosens the guard silently. */
export function parseConfig(raw: unknown, source: string): Partial_ {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${source}: expected an object`)
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (key === "$schema") continue
    const type = KEYS[key as keyof GuardConfig]
    if (!type) throw new Error(`${source}: unknown option "${key}" (expected one of ${Object.keys(KEYS).join(", ")})`)
    if (type === "boolean" && typeof value !== "boolean") throw new Error(`${source}: "${key}" must be true or false`)
    if (type === "string[]" && !(Array.isArray(value) && value.every((v) => typeof v === "string")))
      throw new Error(`${source}: "${key}" must be a list of strings`)
    out[key] = value
  }
  if (out.blockedPaths) {
    out.blockedPaths = (out.blockedPaths as string[]).map((p) => {
      const e = expandHome(p)
      if (!path.isAbsolute(e)) throw new Error(`${source}: blockedPaths entry "${p}" must be absolute or start with ~/`)
      if (path.resolve(e) === "/") throw new Error(`${source}: use "blockRoot" instead of "/" in blockedPaths`)
      return path.resolve(e)
    })
  }
  return out as Partial_
}

function readJson(file: string): unknown {
  let text: string
  try {
    text = fs.readFileSync(file, "utf8")
  } catch (e: any) {
    if (e?.code === "ENOENT") return undefined
    throw new Error(`${file}: ${e?.message ?? e}`)
  }
  try {
    return JSON.parse(text)
  } catch (e: any) {
    throw new Error(`${file}: invalid JSON (${e?.message ?? e})`)
  }
}

/** Trusted sources replace values. */
const override = (base: GuardConfig, over: Partial_): GuardConfig => ({ ...base, ...over })

/** Untrusted (project) sources can only make the guard stricter. */
function tighten(base: GuardConfig, over: Partial_): GuardConfig {
  return {
    blockRoot: base.blockRoot || over.blockRoot === true,
    blockedPaths: [...new Set([...base.blockedPaths, ...(over.blockedPaths ?? [])])],
    allowedVars: over.allowedVars ? base.allowedVars.filter((v) => over.allowedVars!.includes(v)) : base.allowedVars,
    denyInlineCode: base.denyInlineCode || over.denyInlineCode === true,
    protectConfig: base.protectConfig || over.protectConfig === true,
  }
}

export interface Loaded {
  config: GuardConfig
  /** Files the guard protects when protectConfig is on. */
  protectedPaths: string[]
  /** Problems found while loading; each source with a problem was skipped, so the guard stays at least as strict. */
  errors: string[]
}

/** Merges defaults, the global file, opencode options and the project file. */
export function loadConfig(opts: { options?: unknown; projectDir?: string; pluginFile?: string } = {}): Loaded {
  const errors: string[] = []
  const globalFile = path.join(globalConfigDir(), CONFIG_FILE)
  const projectFile = opts.projectDir ? path.join(opts.projectDir, ".opencode", CONFIG_FILE) : undefined
  const attempt = (f: () => Partial_): Partial_ => {
    try { return f() } catch (e: any) { errors.push(String(e?.message ?? e)); return {} }
  }
  let config: GuardConfig = { ...DEFAULTS, blockedPaths: [...DEFAULTS.blockedPaths], allowedVars: [...DEFAULTS.allowedVars] }
  config = override(config, attempt(() => parseConfig(readJson(globalFile), globalFile)))
  config = override(config, attempt(() => parseConfig(opts.options && Object.keys(opts.options as object).length ? opts.options : undefined, "opencode.json plugin options")))
  if (projectFile) config = tighten(config, attempt(() => parseConfig(readJson(projectFile), projectFile)))

  const protectedPaths = [globalConfigDir()]
  if (opts.projectDir) {
    for (const f of ["opencode.json", "opencode.jsonc", ".opencode/opencode.json", ".opencode/opencode.jsonc", `.opencode/${CONFIG_FILE}`, ".opencode/plugins"])
      protectedPaths.push(path.join(opts.projectDir, f))
  }
  if (opts.pluginFile) protectedPaths.push(opts.pluginFile)
  return { config, protectedPaths, errors }
}

// ---- checks ----------------------------------------------------------------

type Lexed = { segments: string[][]; problems: string[] }

export interface Guard {
  readonly config: GuardConfig
  checkPath(p: string | undefined | null, base: string): void
  checkShell(command: string, workdir: string): void
  /** Checks one tool call. Tool names and inputs as of opencode v2.4.6. */
  guard(tool: string, input: Record<string, any> | undefined, base: string): void
}

/** Quote-aware shell tokenizer. Splits into simple commands; flags substitutions and variable expansion. */
function lex(cmd: string, allowedVars: ReadonlySet<string>): Lexed {
  const segments: string[][] = [[]]
  const problems: string[] = []
  let word = "", inWord = false, quote: "'" | '"' | null = null
  const push = () => { if (inWord) segments[segments.length - 1].push(word); word = ""; inWord = false }
  const cut = () => { push(); segments.push([]) }
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i], next = cmd[i + 1]
    if (quote === "'") { if (c === "'") quote = null; else word += c; continue }
    if (c === "\\") { word += next ?? ""; inWord = true; i++; continue }
    if (c === "`") { problems.push("backtick command substitution"); continue }
    if (c === "$") {
      if (next === "(") { problems.push("$(...) substitution"); continue }
      if (next === "'" || next === '"') { problems.push("$'...' quoting"); continue }
      const m = /^\$(\{)?([A-Za-z_][A-Za-z0-9_]*|[?$!#0-9])/.exec(cmd.slice(i))
      if (m) {
        if (!allowedVars.has(m[2]) || (m[1] && !cmd.slice(i + m[0].length).startsWith("}")))
          problems.push(`variable expansion ${m[0]}${m[1] ? "...}" : ""}`)
        word += m[0] + (m[1] ? "}" : ""); inWord = true; i += m[0].length - 1 + (m[1] ? 1 : 0); continue
      }
    }
    if (quote === '"') { if (c === '"') quote = null; else word += c; continue }
    if (c === "'" || c === '"') { quote = c; inWord = true; continue }
    if ((c === "<" || c === ">") && next === "(") { problems.push("process substitution"); continue }
    if (c === " " || c === "\t") { push(); continue }
    if (SEPARATORS.has(c)) {
      if ((c === "&" || c === "|") && (next === c || (c === "|" && next === "&"))) i++
      cut(); continue
    }
    if (c === "<" || c === ">") { push(); while (cmd[i + 1] === ">" || cmd[i + 1] === "&") i++; continue }
    word += c; inWord = true
  }
  if (quote) problems.push("unterminated quote")
  push()
  return { segments: segments.filter((s) => s.length), problems }
}

interface PathPolicy {
  config: GuardConfig
  trees: readonly string[]
  guarded: readonly string[]
}

function pathVerdict(abs: string, isGlob: boolean, policy: PathPolicy): string | undefined {
  const { config, trees, guarded } = policy
  const n = path.resolve(abs)
  if (config.blockRoot && n === "/") return `"${abs}" is the filesystem root`
  for (const t of trees) {
    if (isInside(n, t)) return `"${abs}" is inside ${t}`
    if (isInside(t, n)) return `"${abs}" contains ${t}`
    if (isGlob && t.startsWith(n)) return `glob "${abs}" can expand into ${t}`
  }
  for (const g of guarded) if (isInside(n, g)) return `"${abs}" is a protected configuration path (${g})`
}

function resolveExisting(abs: string): string {
  // For a missing path only the lexical check applies.
  try { return fs.realpathSync.native(abs) } catch { return abs }
}

export function createGuard(config: GuardConfig = DEFAULTS, protectedPaths: string[] = []): Guard {
  const trees = config.blockedPaths.map((p) => path.resolve(expandHome(p)))
  const guarded = config.protectConfig ? protectedPaths.map((p) => path.resolve(p)) : []
  const policy = { config, trees, guarded }
  const allowedVars = new Set(config.allowedVars)
  const what = [config.blockRoot ? "/" : "", ...trees].filter(Boolean).join(", ")

  const block = (why: string): never => {
    throw new Error(`[path-guard] ${why}. Access to ${what || "protected paths"} is not allowed; use a narrower directory.`)
  }

  function checkPath(p: string | undefined | null, base: string) {
    if (p === undefined || p === null || p === "") return
    const expanded = expandHome(p)
    const isGlob = /[*?[{]/.test(expanded)
    const abs = path.resolve(base, isGlob ? globPrefix(expanded) || "." : expanded)
    const why = pathVerdict(abs, isGlob, policy)
    if (why) block(why)
    const real = resolveExisting(abs)
    if (real !== abs) {
      const w = pathVerdict(real, false, policy)
      if (w) block(`"${p}" resolves to ${real}: ${w}`)
    }
  }

  function checkShell(command: string, workdir: string) {
    for (const t of trees) {
      // A literal filename continuation names a sibling. Keep shell punctuation conservative.
      let at = command.indexOf(t)
      while (at !== -1) {
        if (!/[A-Za-z0-9._-]/.test(command.charAt(at + t.length))) block(`command mentions ${t}`)
        at = command.indexOf(t, at + t.length)
      }
    }
    const { segments, problems } = lex(command, allowedVars)
    if (problems.length) block(`command uses ${[...new Set(problems)].join(", ")}`)
    let cwd = workdir
    checkPath(cwd, "/")
    for (let seg of segments) {
      while (seg.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(seg[0])) seg = seg.slice(1) // VAR=x cmd
      while (seg.length && WRAPPERS.has(path.basename(seg[0]))) {
        seg = seg.slice(1)
        while (seg.length && (seg[0].startsWith("-") || /^[A-Za-z_]\w*=/.test(seg[0]) || /^\d+[smhd]?$/.test(seg[0]))) seg = seg.slice(1)
      }
      if (!seg.length) continue
      const prog = path.basename(seg[0])
      const args = seg.slice(1)
      if (config.denyInlineCode) {
        if (prog === "eval" || prog === "source" || prog === ".") block(`"${prog}" is not allowed`)
        if (SHELLS.has(prog) && args.some((a) => /^-\w*c/.test(a))) block(`"${prog} -c" is not allowed`)
        const flags = INTERPRETERS[prog.replace(/[\d.]+$/, "")] ?? INTERPRETERS[prog]
        if (flags && args.some((a) => flags.includes(a))) block(`inline code via "${prog}" is not allowed`)
      }
      if (prog === "cd" || prog === "pushd") {
        const target = args.find((a) => !a.startsWith("-")) ?? home()
        checkPath(target, cwd)
        cwd = path.resolve(cwd, expandHome(target))
        continue
      }
      checkPath(seg[0].includes("/") ? seg[0] : undefined, cwd)
      for (const a of args) {
        const val = a.startsWith("-") ? a.slice(a.indexOf("=") + 1 || a.length) : a // --dir=/x -> /x
        if (val === "") continue
        checkPath(val, cwd) // every argument: catches "/", "..", and symlinks such as ./rootlink -> /
      }
    }
  }

  function guard(tool: string, input: Record<string, any> | undefined, base: string) {
    const a = input ?? {}
    switch (tool) {
      case "shell":
        return checkShell(String(a.command ?? ""), a.workdir ? path.resolve(base, expandHome(a.workdir)) : base)
      case "read":
      case "cd":
      case "write":
      case "edit":
        return typeof a.path === "string" ? checkPath(a.path, base) : undefined
      case "glob":
      case "grep": {
        const dir = typeof a.path === "string" ? path.resolve(base, expandHome(a.path)) : base
        checkPath(dir, base)
        if (tool === "glob" && typeof a.pattern === "string") checkPath(a.pattern, dir)
        if (tool === "grep" && typeof a.include === "string") checkPath(a.include, dir)
        return
      }
    }
  }

  return { config, checkPath, checkShell, guard }
}

// ---- opencode plugin -------------------------------------------------------

const quote = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'"

const thisFile = () => {
  try { return fileURLToPath(import.meta.url) } catch { return undefined }
}

export default {
  id: "local.path-guard",
  async setup(ctx: any) {
    const projectDir: string = ctx.location?.directory ?? process.cwd()
    const { config, protectedPaths, errors } = loadConfig({ options: ctx.options, projectDir, pluginFile: thisFile() })
    for (const e of errors) console.error(`[path-guard] config ignored: ${e}`)
    const g = createGuard(config, protectedPaths)

    // Layer 1: reject the tool call before it runs (a thrown Error becomes a Tool.Error the model sees).
    await ctx.tool.hook("execute.before", (event: any) => {
      g.guard(event.tool, event.input, projectDir)
    })
    // Layer 2: re-check every shell process against its real working directory (catches a session
    // cwd changed by the cd tool). This hook cannot fail, so it swaps the command for a refusal.
    await ctx.shell.hook("create.before", (event: any) => {
      try {
        g.checkShell(event.command, event.cwd)
      } catch (e: any) {
        event.command = `printf '%s\\n' ${quote(e.message)} >&2; exit 126`
      }
    })
  },
}
