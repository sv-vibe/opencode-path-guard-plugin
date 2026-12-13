import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { DEFAULTS, createGuard } from "../src/index.ts"

const { guard } = createGuard(DEFAULTS)

const base = "/home/nkt/proj"

const blocked: [string, Record<string, unknown>][] = [
  // the filesystem root, spelled many ways
  ["shell", { command: "find / -name x" }],
  ["shell", { command: "find /. -name x" }],
  ["shell", { command: "find // -name x" }],
  ["shell", { command: "find \\/ -name x" }],
  ["shell", { command: "find '/' -name x" }],
  ["shell", { command: "find ../../.. -type f" }],
  ["shell", { command: "cd / && find . -name x" }],
  ["shell", { command: "cd /tmp; cd ..; ls" }],
  ["shell", { command: "rg foo /" }],
  ["shell", { command: "fd x / -H" }],
  ["shell", { command: "du -sh /*" }],
  ["shell", { command: "rg --files --glob=x /" }],
  ["shell", { command: "find . -name x", workdir: "/" }],
  // /mnt/device, its contents and its ancestors
  ["shell", { command: "ls /mnt" }],
  ["shell", { command: "find /mnt -name x" }],
  ["shell", { command: "ls /mnt/*" }],
  ["shell", { command: "ls /m*/dev*" }],
  ["shell", { command: "cat /mnt/dev\\ice/a" }],
  ["shell", { command: 'cat /mnt/"dev"ice/a' }],
  ["shell", { command: "ls /mnt/{device,x}" }],
  ["shell", { command: "echo hi > /mnt/device/x" }],
  // hidden paths: substitutions, variables, inline code, wrappers
  ["shell", { command: "find $(echo /) -name x" }],
  ["shell", { command: "find `echo /`" }],
  ["shell", { command: "R=/; find $R" }],
  ["shell", { command: "find ${R}" }],
  ["shell", { command: "find $'\\x2f'" }],
  ["shell", { command: "diff <(ls /etc) <(ls /tmp)" }],
  ["shell", { command: "eval 'find /'" }],
  ["shell", { command: "bash -c 'find /'" }],
  ["shell", { command: "sudo find / -name x" }],
  ["shell", { command: "timeout 10 rg x /" }],
  ["shell", { command: "python3 -c \"import os; os.walk('/')\"" }],
  // the other tools
  ["glob", { pattern: "**/*.ts", path: "/" }],
  ["glob", { pattern: "/**/*.ts" }],
  ["glob", { pattern: "**/*.ts", path: "/mnt" }],
  ["glob", { pattern: "../../../**" }],
  ["grep", { pattern: "foo", path: "/" }],
  ["grep", { pattern: "foo", path: "/mnt/device/sub" }],
  ["read", { path: "/mnt/device/secret" }],
  ["read", { path: "/" }],
  ["cd", { path: "/" }],
]

const allowed: [string, Record<string, unknown>][] = [
  ["shell", { command: "find . -name '*.ts'" }],
  ["shell", { command: "find /home/nkt/proj -type f | head" }],
  ["shell", { command: "rg -n 'foo/bar' src/" }],
  ["shell", { command: "git log origin/main --oneline 2>&1 | head" }],
  ["shell", { command: "awk -F/ '{print $1}' file" }],
  ["shell", { command: "sed -n 's/a/b/p' x" }],
  ["shell", { command: "ls ~/Documents && echo $HOME" }],
  ["shell", { command: "cd /tmp && ls" }],
  ["shell", { command: "ls /mnt2" }],
  ["shell", { command: 'echo "done: $?"' }],
  ["glob", { pattern: "src/**/*.ts" }],
  ["grep", { pattern: "foo", path: "src" }],
  ["read", { path: "/etc/hostname" }],
  ["cd", { path: "/tmp" }],
]

for (const [tool, input] of blocked) {
  test(`blocks ${tool} ${JSON.stringify(input)}`, () => {
    assert.throws(() => guard(tool, input, base), /\[path-guard\]/)
  })
}

for (const [tool, input] of allowed) {
  test(`allows ${tool} ${JSON.stringify(input)}`, () => {
    assert.doesNotThrow(() => guard(tool, input, base))
  })
}

test("blocks a symlink that points to /", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "path-guard-"))
  try {
    fs.symlinkSync("/", path.join(dir, "rootlink"))
    assert.throws(() => guard("shell", { command: "find rootlink -name x" }, dir), /resolves to \//)
    assert.doesNotThrow(() => guard("shell", { command: "ls rootlink/etc" }, dir))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("shell path checks distinguish literal siblings from protected trees", () => {
  for (const root of ["/mnt/device", "/tmp/custom.data"]) {
    const guard = createGuard({ ...DEFAULTS, blockedPaths: [root] })
    for (const suffix of ["-backups", "2"]) {
      assert.doesNotThrow(() => guard.checkShell(`ls "${root}${suffix}"`, "/home"))
    }
    for (const command of [`ls ${root}`, `ls ${root}/child`, `ls ${path.dirname(root)}`, `ls ${root}2 ${root}`]) {
      assert.throws(() => guard.checkShell(command, "/home"), /\[path-guard\]/)
    }
  }
})

test("each guard keeps its own shell variables and path policy", () => {
  const first = createGuard({ ...DEFAULTS, allowedVars: ["WORK"], blockedPaths: ["/data/private"] })
  const second = createGuard({ ...DEFAULTS, allowedVars: [], blockedPaths: ["/data/other"] })
  for (const command of ['echo "$WORK"', 'ls "/data/other"']) {
    assert.doesNotThrow(() => first.checkShell(command, "/home"))
    assert.throws(() => second.checkShell(command, "/home"), /\[path-guard\]/)
  }
  assert.throws(() => first.checkPath("private/a", "/data"), /inside/)
  assert.doesNotThrow(() => second.checkPath("private/a", "/data"))
})
