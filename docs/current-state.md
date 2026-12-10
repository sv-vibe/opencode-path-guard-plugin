# Path Guard feature and maintenance plan

Baseline: `main` at `41386f492ac63837ecc0482df4a1ee6299707877`. This is the first checked-in feature plan and ADR set.

1. For a tool, shell or path-policy change, check the [two-hook decision](adr/0001-enforce-path-policy-at-both-hooks.md). Exercise permitted work in the project, refused root and protected-tree access, and a shell started from a changed directory. Keep both hooks covered.
2. For an option or installation change, check the [configuration trust decision](adr/0002-only-trusted-sources-can-relax-policy.md). Compare defaults, schema and examples. Exercise global overrides, project tightening and malformed-source recovery.
3. Run `node --test 'test/*.test.ts'` on Node 22.18 or newer. The hooks suite uses a mock OpenCode context. Check compatibility against the targeted OpenCode v2.4.x host contract when its API changes. The [release workflow](../.github/workflows/release.yml) and [version configuration](../releaserc.toml) handle distribution after a merge.

One known false positive affects shell requests for sibling directories whose names start with the protected directory name. Track that behavior separately from structured path containment. [Sibling-path issue](https://github.com/sv-vibe/opencode-path-guard-plugin/issues/5)
