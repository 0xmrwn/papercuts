# Contributing

Papercuts is a personal tool shared in public, not a staffed project. Issues and pull requests are welcome, but a response or merge is never guaranteed.

For a substantial change, opening an issue first may save both of us from polishing incompatible ideas. Small fixes do not need ceremony.

## Development

Papercuts requires Bun 1.3.14 or newer.

```sh
bun install --frozen-lockfile
bun run check
```

Keep changes inside the existing boundaries:

- Reporting records one concise immutable occurrence and returns to the original task.
- Maintenance groups, disposes, and reconciles tickets; it does not repair underlying systems.
- Papercuts does not own issue-tracker authentication, configuration, or adapters.
- JSON output, schemas, cursor safety, and idempotent maintenance operations are public contracts.
- The npm package is source-only. Do not add generated builds or platform binaries to it.

If you are validating or improving Windows support, say exactly what you ran and on which Windows and Bun versions. Windows is currently untested, not intentionally unsupported.

## Pull requests

Keep the diff narrow, include tests for behavioral changes, and describe any contract or persisted-data impact. Do not commit local SQLite databases, generated binaries, or secrets.

By contributing, you agree that your contribution is licensed under the repository's MIT license.
