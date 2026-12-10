# Check path policy at tool dispatch and at shell creation

A tool call describes the requested action, but the shell's working directory can change during an OpenCode session. The single-file plugin checks structured reads, writes, edits, directory changes, searches and shell requests before dispatch. It checks a shell command again at creation, when its working directory is known. The first hook can reject a tool call. The second hook must supply a command, so a denied request becomes a diagnostic with exit status 126.

Both hooks use the same path policy, including checks for the root, protected directory trees and their ancestors, paths reached through symlinks, and shell input that the configured policy cannot resolve safely. This is a guard over the requests visible to OpenCode. Filesystem isolation belongs to the host. A dependency-free source file permits installation in a global or project plugin directory. The supplied OpenCode permission rules provide an additional layer.

[Policy and hook registration](../../src/index.ts) · [Path checks](../../test/guard.test.ts) · [Hook contract tests](../../test/hooks.test.ts) · [Permission rules](../../examples/opencode.json)
