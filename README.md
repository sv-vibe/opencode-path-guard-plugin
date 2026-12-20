# opencode-path-guard-plugin

**English** · [Русский](./README.ru.md) · [Latviešu](./README.lv.md)

An [opencode](https://opencode.ai) plugin that stops the agent from searching the whole filesystem (`/`)
or touching protected folders (by default `/mnt/device`). The folders and rules are configurable
through `opencode.json` or a dedicated `path-guard.json`.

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

| Option | Default | Meaning |
|---|---|---|
| `blockRoot` | `true` | Refuse searches of `/`. |
| `blockedPaths` | `["/mnt/device"]` | Folders to refuse: each one, everything inside it, and every folder above it, since searching a parent walks into it. Absolute or `~/…`. |
| `allowedVars` | `HOME`, `PWD`, `USER`, `TMPDIR`, `?`, `$`, `!`, `#` | Shell variables commands may expand. Any other `$VAR` is refused. |
| `denyInlineCode` | `true` | Refuse `eval`, `source`, `sh -c`, `python -c`, `node -e` and similar. |
| `protectConfig` | `true` | Refuse changes to the config files below, project `opencode.json(c)`, `.opencode/plugins/`, everything in `~/.config/opencode/`, and the plugin file itself. |

Even with `blockRoot: false`, `/` stays blocked while `blockedPaths` has an entry, because `/`
contains it.

Options come from these places, applied in order:

1. **Built-in defaults**: the table above.
2. **`~/.config/opencode/path-guard.json`** (`$XDG_CONFIG_HOME/opencode/` if set). Replaces defaults.
   See [`examples/path-guard.json`](examples/path-guard.json).
3. **opencode options**: the `options` object of the plugin's entry in `opencode.json`. Replaces
   the values above. See [`examples/opencode-with-options.json`](examples/opencode-with-options.json).
4. **`<project>/.opencode/path-guard.json`**: can only make the guard stricter, because the agent can
   edit project files. `blockedPaths` are added, `allowedVars` are intersected, and `true` booleans
   win.

Each source is validated against [`schema/path-guard.schema.json`](schema/path-guard.schema.json).
A source with invalid JSON, an unknown key or a wrong type is skipped, and opencode's log shows
`[path-guard] config ignored: …`. A typo can therefore never loosen the guard. Config is read when
opencode starts; restart it after a change.

### Using opencode options

opencode passes `options` only to plugins listed in `opencode.json`, not to files it finds in
`plugins/` on its own. To use options, put the plugin in its own folder outside `plugins/`, so it
does not load twice:

```sh
mkdir -p ~/.config/opencode/path-guard
cp src/index.ts ~/.config/opencode/path-guard/index.ts
```

Then list that folder in `~/.config/opencode/opencode.json`, using its absolute path:

```json
{
  "plugins": [
    { "package": "/home/YOU/.config/opencode/path-guard", "options": { "blockedPaths": ["/mnt/device", "/srv/backups"] } }
  ]
}
```

With the dedicated file you need neither: the plugin in `plugins/` reads `path-guard.json` by itself.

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

See the [feature decisions and maintenance plan](docs/current-state.md).
