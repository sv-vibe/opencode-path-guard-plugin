# Allow a project to tighten the user's path policy

The user may need a different protected tree or a smaller set of shell permissions for a particular project. Built-in defaults, the global configuration file and explicit plugin options establish the base policy in that order. The project file can add protected paths, intersect the allowed variables and enable restrictive flags. This ordering keeps a project-controlled file from relaxing the user's settings.

The loader validates an entire source before merging it and reports rejected sources on startup. Configuration protection covers policy files and plugin locations. The JSON schema and examples describe the same option set as the runtime parser. The explicit plugin entry is also how OpenCode supplies installation options.

[Loader and merge rules](../../src/index.ts) · [Configuration tests](../../test/config.test.ts) · [Schema](../../schema/path-guard.schema.json) · [Plugin options example](../../examples/opencode-with-options.json)
