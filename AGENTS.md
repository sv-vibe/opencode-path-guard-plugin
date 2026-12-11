# opencode-path-guard-plugin agent instructions

opencode plugin that refuses tool calls which would search `/` or touch protected folders
(default `/mnt/device`). The canonical repository is `sv-vibe/opencode-path-guard-plugin` on GitHub.
Read [README.md](README.md) for what it blocks and how to install it.

## Layout

- `src/index.ts` — the whole plugin: config loading (`loadConfig`, `parseConfig`), the checks
  (`createGuard`: path checks and a quote-aware shell tokenizer), and the default export
  `{ id, setup }` that opencode loads. No dependencies; keep it a single file so users can
  copy it into `~/.config/opencode/plugins/`.
- `test/guard.test.ts` — blocked and allowed tool calls, plus a symlink case.
- `test/hooks.test.ts` — loads the plugin against a mock opencode context and runs both hooks.
- `test/config.test.ts` — config sources, their order, validation, and config protection.
- `schema/path-guard.schema.json` — JSON schema for `path-guard.json` and the opencode options.
  Keep it in step with `GuardConfig` and `KEYS` in `src/index.ts`.
- `examples/` — `opencode.json` permission rules that back the plugin up, `path-guard.json`,
  and `opencode-with-options.json`.
- `releaserc.toml`, `.github/workflows/` — semantic release (see Releases below). CI does not run tests.
- `prek.toml` — every check, with the files that trigger it.

## Target API

opencode v2.4.x (checked against tag `v2.4.6` of `anomalyco/opencode`):

- Tool names and inputs: `shell` (`command`, `workdir`), `read` (`path`), `cd` (`path`),
  `glob` (`pattern`, `path`), `grep` (`pattern`, `path`, `include`). Source:
  `packages/core/src/tool/plugin/*.ts`.
- `ctx.tool.hook("execute.before")`: a thrown error becomes a `Tool.Error` and rejects the call
  (`packages/plugin/src/promise/adapter.ts`).
- `ctx.options`: the `options` of the plugin's object entry in `opencode.json`; empty for plugins
  opencode finds in `plugins/` on its own.
- `ctx.shell.hook("create.before")`: gets `command` and the real `cwd`, and cannot fail, so
  blocked commands are replaced.

When opencode changes these, check the new tag's source before editing.

## Checks

`prek.toml` holds every check; git runs them through the `prek` hooks. At commit: whitespace and
end-of-file fixers and TOML, YAML and JSON syntax. At `commit-msg`: the Conventional Commits
subject. At push: the same checks read-only, the tests and a clean-tree check.

```sh
node --test 'test/*.test.ts'             # the tests alone; Node.js >= 22.18, no install step
prek run --stage pre-push --all-files    # the gate, read-only: every check and the tests
```

`prek` is installed on the machine (`uv tool install prek`). A failing hook is fixed, not skipped:
no `--no-verify`, no `SKIP=`.

Add a test to `test/guard.test.ts` for every bypass you fix and every false positive you allow.
Do not add runtime dependencies.

## Config safety

- The project `.opencode/path-guard.json` is written by whoever controls the project, including the
  agent, so it may only tighten (`tighten` in `src/index.ts`). Never let it loosen anything.
- A source that fails validation is skipped, never half-applied, so the result is never looser than
  the sources before it.

## Releases

- Commit messages and pull request titles are Conventional Commits (`feat:`, `fix:`, `docs:`, ...).
  They decide the next version.
- `.github/workflows/release.yml` runs after every push to `main`: python-semantic-release
  (`releaserc.toml`) stamps `package.json`, updates `CHANGELOG.md`, pushes a `chore(release): X.Y.Z`
  commit and a `vX.Y.Z` tag with the `RELEASE_DEPLOY_KEY` deploy key, and creates the GitHub Release.
- Never edit the version in `package.json` or the entries in `CHANGELOG.md` by hand.
- `main` accepts changes only through pull requests; only the release deploy key bypasses that.
