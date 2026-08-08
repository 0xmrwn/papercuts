# Papercuts

Papercuts is a local agent-facing CLI for recording avoidable, operator-controlled friction during work and organizing it later without interrupting the original task.

The ordinary-agent integration is one line:

> If avoidable friction in something we control makes the correct path discoverable only through failed attempts, or forces an unnecessary workaround, handoff, or weaker verification, record one concise, secret-free occurrence with `papercuts report "<attempt; friction; recovery/impact>"`, then continue.

Reporting is write-only. Clustering, dispositions, and ticket reconciliation belong to the separately authored [maintenance skill](./skills/papercuts-maintenance/SKILL.md). Repair is outside both workflows.

## Installation

```sh
bun install --frozen-lockfile
bun link
papercuts --version
```

`bun link` registers the `papercuts` executable from this checkout in Bun's global bin directory.

## Commands

```text
papercuts report <note>
papercuts inbox --consumer <id> [--limit 50] [--offset 0]
papercuts cluster list [--status open|ticketed|dismissed] [--limit 50] [--offset 0]
papercuts cluster create --title <title> --occurrence <id>...
papercuts cluster add --id <cluster> --occurrence <id>...
papercuts cluster remove --id <cluster> --occurrence <id>...
papercuts cluster merge --into <cluster> --from <cluster>...
papercuts cluster dismiss --id <cluster> --reason <reason>
papercuts cluster link-ticket --id <cluster> --provider <provider> --ticket-id <id> --url <url>
papercuts occurrence dismiss --id <id>... --reason <reason>
papercuts occurrence defer --id <id>... --reason <reason>
papercuts consumer commit --consumer <id> --cursor <cursor>
```

All commands are non-interactive and default to JSON. Command inputs and outputs are discoverable with `papercuts <command> --schema --format json`.

Inbox and cluster-list responses are bounded to 50 items per stream by default and 200 maximum. Follow `page.nextOffset` until it is `null`; maintenance reads every page before mutating so offset pagination stays stable. The inbox target cursor remains the occurrence high-water mark and is committed only after all occurrences through it are handled.

Cluster membership cannot be removed after any consumer has committed past the occurrence. This preserves durable cursors; use cluster merge for same-fix corrections and finish membership changes before committing.

## Local development

```sh
bun install
bun run papercuts -- report "A hidden cwd forced a corrected test path."
bun run check
```

`PAPERCUTS_HOME` overrides the data directory. Papercuts creates a missing dedicated directory with mode `0700` but preserves the permissions of an existing directory. `PAPERCUTS_REPOSITORY` overrides the compact repository name captured with a report; otherwise Papercuts uses the current Git root's basename. The SQLite database uses mode `0600`, and its WAL sidecars stay beside it.

Each new occurrence also captures nullable `harness`, `model`, `reasoningEffort`, and `sessionId` fields. Papercuts recognizes Codex, Claude Code, Claude Code inside Claude Desktop, and Claude Desktop's separate Cowork mode as `codex`, `claude-code`, `claude-code-desktop`, and `claude-cowork`. It uses process markers and bounded reads of matching local session state; missing, malformed, or changing harness state leaves fields null and never blocks reporting. Cowork effort remains null unless its process or session state exposes a concrete level, and Claude child sessions deliberately leave model and effort null rather than borrowing parent values. Papercuts stores no transcript content or path.

`PAPERCUTS_HARNESS`, `PAPERCUTS_MODEL`, `PAPERCUTS_REASONING_EFFORT`, and `PAPERCUTS_SESSION_ID` override their individual detected fields. They are an operator escape hatch for an unsupported or changing harness, not additional reporting arguments. The ordinary-agent integration line therefore remains unchanged.

The production stack is Bun, Incur, and `bun:sqlite`, with no ORM. Incur is used only for parsing, validation, schemas, JSON output, and packaging. Its MCP, generated-skill, and unused integration entry points are refused before framework dispatch, although Incur still displays them in root help.

See [CONTEXT.md](./CONTEXT.md) for canonical domain language and the [maintenance skill](./skills/papercuts-maintenance/SKILL.md) for the organization and ticketing workflow.
