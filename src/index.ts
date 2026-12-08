// opencode v2.4.x plugin: refuse any tool call that would search the filesystem root (/)
// or touch /mnt/device. No dependencies: copy this file to ~/.config/opencode/plugins/.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// ---- configuration ---------------------------------------------------------
const BLOCKED_TREES = ["/mnt/device"] // the dir, everything in it, and every ancestor (searching an ancestor walks into it)
const ALLOWED_VARS = new Set(["HOME", "PWD", "USER", "TMPDIR", "?", "$", "!", "#"]) // other $VARS are refused
const DENY_INLINE_CODE = true // refuse eval, sh -c, python -c, node -e, ... (they can hide paths)
// ----------------------------------------------------------------------------

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "busybox"])
const INTERPRETERS: Record<string, string[]> = {
  python: ["-c"], python3: ["-c"], node: ["-e", "--eval", "-p", "--print"], bun: ["-e", "--eval"],
  deno: ["eval"], perl: ["-e", "-E"], ruby: ["-e"], php: ["-r"], lua: ["-e"],
}
const WRAPPERS = new Set(["sudo", "doas", "env", "nice", "nohup", "time", "command", "builtin", "exec", "xargs", "stdbuf", "ionice", "timeout", "unbuffer"])
const SEPARATORS = new Set([";", "&", "|", "&&", "||", "|&", "(", ")", "\n"])

const block = (why: string): never => {
  throw new Error(`[path-guard] ${why}. Searching / or ${BLOCKED_TREES.join(", ")} is not allowed; use a narrower directory.`)
}

const home = () => process.env.HOME || os.homedir()

function expandHome(p: string) {
  if (p === "~" || p.startsWith("~/")) return home() + p.slice(1)
  return p.replace(/^\$\{?HOME\}?(?=\/|$)/, home())
}

/** Part of a path before its first glob/brace character, e.g. "/mnt/*" -> "/mnt/". */
const globPrefix = (p: string) => p.split(/[*?[{]/, 1)[0]

function verdict(abs: string, isGlob: boolean): string | undefined {
  const n = path.resolve(abs)
  if (n === "/") return `"${abs}" is the filesystem root`
  for (const t of BLOCKED_TREES) {
    if (n === t || n.startsWith(t + "/")) return `"${abs}" is inside ${t}`
    if (t.startsWith(n === "/" ? n : n + "/")) return `"${abs}" contains ${t}`
    if (isGlob && t.startsWith(n)) return `glob "${abs}" can expand into ${t}`
  }
}

/** Throws if path p (relative to base) is or reaches a blocked location, lexically or via symlinks. */
export function checkPath(p: string | undefined | null, base: string) {
  if (p === undefined || p === null || p === "") return
  const expanded = expandHome(p)
  const isGlob = /[*?[{]/.test(expanded)
  const abs = path.resolve(base, isGlob ? globPrefix(expanded) || "." : expanded)
  const why = verdict(abs, isGlob)
  if (why) block(why)
  let real = abs
  try { real = fs.realpathSync.native(abs) } catch {} // missing path: the lexical check above is all we can do
  if (real !== abs) {
    const w = verdict(real, false)
    if (w) block(`"${p}" resolves to ${real}: ${w}`)
  }
}

type Lexed = { segments: string[][]; problems: string[] }

/** Quote-aware shell tokenizer. Splits into simple commands; flags substitutions and variable expansion. */
export function lex(cmd: string): Lexed {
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
        if (!ALLOWED_VARS.has(m[2]) || (m[1] && !cmd.slice(i + m[0].length).startsWith("}")))
          problems.push(`variable expansion ${m[0]}${m[1] ? "...}" : ""}`)
        word += m[0] + (m[1] ? "}" : ""); inWord = true; i += m[0].length - 1 + (m[1] ? 1 : 0); continue
      }
    }
    if (quote === '"') { if (c === '"') quote = null; else word += c; continue }
    if (c === "'" || c === '"') { quote = c; inWord = true; continue }
    if ((c === "<" || c === ">") && next === "(") { problems.push("process substitution"); continue }
    if (c === " " || c === "\t") { push(); continue }
    if (SEPARATORS.has(c) || c === "\n") {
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

/** Throws if a shell command could search / or touch a blocked tree. */
export function checkShell(command: string, workdir: string) {
  if (/\/mnt\/device/.test(command)) block("command mentions /mnt/device")
  const { segments, problems } = lex(command)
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
    if (DENY_INLINE_CODE) {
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

type Args = Record<string, any>

/** Checks one tool call. Tool names and inputs as of opencode v2.4.6. */
export function guard(tool: string, input: Args | undefined, base: string) {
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

const quote = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'"

export default {
  id: "local.path-guard",
  async setup(ctx: any) {
    // Layer 1: reject the tool call before it runs (a thrown Error becomes a Tool.Error the model sees).
    await ctx.tool.hook("execute.before", (event: any) => {
      guard(event.tool, event.input, ctx.location?.directory ?? process.cwd())
    })
    // Layer 2: re-check every shell process against its real working directory (catches a session
    // cwd changed by the cd tool). This hook cannot fail, so it swaps the command for a refusal.
    await ctx.shell.hook("create.before", (event: any) => {
      try {
        checkShell(event.command, event.cwd)
      } catch (e: any) {
        event.command = `printf '%s\\n' ${quote(e.message)} >&2; exit 126`
      }
    })
  },
}
