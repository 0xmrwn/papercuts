# Runtime attribution is best-effort occurrence metadata

Occurrences store nullable, immutable `harness`, `model`, and `sessionId` fields. The reporting command resolves them behind the existing one-argument interface from explicit Papercuts overrides, then native Codex or Claude process markers and bounded local session-file reads. It stores no transcript content or path.

Harness identity follows the operating surface: Codex is `codex`, terminal Claude Code is `claude-code`, Claude Code launched inside Claude Desktop is `claude-code-desktop`, and Claude Desktop Cowork is `claude-cowork`. Cowork is not treated as another name for Claude Code. Model lookup selects the latest matching session record because a session may change models; Claude child sessions keep a null model rather than inheriting an unproven parent value.

Detection is supplementary and fail-open. Missing markers, invalid identifiers, unreadable files, oversized recent transcript windows, and future format drift yield null fields while the occurrence is still written. Traversal stays inside recognized local state roots with strict entry and byte bounds. Environment overrides remain available per field for unsupported harnesses without adding flags or instructions to the ordinary reporting path.

Schema version 2 adds the nullable columns transactionally. Existing occurrences remain unknown rather than receiving guessed history; any operator-confirmed backfill is a separate local data correction.
