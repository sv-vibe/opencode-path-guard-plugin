# opencode-path-guard-plugin

An [opencode](https://opencode.ai) plugin that stops the agent from searching the whole filesystem (`/`)
or touching protected folders (by default `/mnt/device`).

opencode's permission rules match command text, so `find $(echo /)`, `R=/; find $R` or `cd /tmp; find ..`
get past them. This plugin parses each command, resolves every path against the real working
directory, follows symlinks, and refuses anything that reaches a protected place.

Targets **opencode v2.4.x** (checked against the v2.4.6 source). It has no dependencies.

## Install

```sh
mkdir -p ~/.config/opencode/plugins
cp src/index.ts ~/.config/opencode/plugins/path-guard.ts
```

opencode loads `.ts` files in `~/.config/opencode/plugins/` automatically. To limit it to one project,
copy it to `<project>/.opencode/plugins/` instead.

Also copy the rules from [`examples/opencode.json`](examples/opencode.json) into
`~/.config/opencode/opencode.json`. A configured `deny` is final in opencode, so those rules still apply
if the plugin fails to load.

## What it blocks

| Check | Examples |
|---|---|
| A path that resolves to `/` | `find /`, `find /.`, `find \/`, `find ../../..`, `cd / && find .`, `du -sh /*`, a symlink to `/` |
| A path in, or above, a protected folder | `cat /mnt/dev\ice/x`, `ls /mnt`, `find /mnt`, `ls /m*/dev*`, `/mnt/{device,x}` |
| Substitutions that hide what runs | `$(...)`, backticks, `<(...)`, `>(...)`, `$'\x2f'` |
| Variables outside the allowlist | `R=/; find $R`, `${R}` |
| Code passed as a string | `eval`, `source`, `bash -c`, `python -c`, `node -e`, `perl -e` |
| The same under wrappers | `sudo`, `env`, `timeout 10`, `xargs`, `nice` |

Normal work still runs: `find .`, `rg 'a/b' src/`, `awk -F/ '{print $1}'`, `sed 's/a/b/'`, `cd /tmp && ls`,
`ls ~/x`. Text inside single quotes is not treated as a substitution.

## How it works

1. `tool.execute.before` checks the shell, read, glob, grep, cd, write and edit calls. A thrown error
   becomes a `Tool.Error`, so the call is rejected and the agent sees the reason.
2. `shell.create.before` checks every shell command again against the folder it really runs in. This
   catches a session folder changed with the `cd` tool. The hook cannot fail, so it replaces a blocked
   command with one that prints the reason and exits with code 126.

## Configuration

Edit the constants at the top of `src/index.ts`:

- `BLOCKED_TREES`: the protected folders. Each one is blocked along with its contents and every
  folder above it, since searching a parent folder walks into it.
- `ALLOWED_VARS`: the shell variables commands may use.
- `DENY_INLINE_CODE`: set to `false` to allow `eval`, `sh -c`, `python -c` and similar.

## Limits

It cannot see inside a script file the agent writes and then runs (`bash ./scan.sh`), or a program
that decides its paths at runtime. Only a sandbox fully prevents those.

## Requirements

- **To use it:** opencode v2.4.x. opencode runs plugins in its built-in Bun runtime, so the Node
  version on your system does not matter.
- **To run the tests:** Node.js 22.18 or newer, which runs `.ts` files directly.

```sh
node --test 'test/*.test.ts'
```

## License

MIT
