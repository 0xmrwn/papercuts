# Runtime attribution is best-effort occurrence metadata

Occurrences store nullable, immutable `harness`, `model`, `reasoningEffort`, and `sessionId` fields. The reporting command resolves them behind the existing one-argument interface from explicit Papercuts overrides, then native Codex or Claude process markers and bounded local session-file reads. It stores no transcript content or path.

Harness identity follows the operating surface: Codex is `codex`, terminal Claude Code is `claude-code`, Claude Code launched inside Claude Desktop is `claude-code-desktop`, and Claude Desktop Cowork is `claude-cowork`. Cowork is not treated as another name for Claude Code. Model and effort lookup select the latest matching session record because either may change during a session. Cowork effort is recorded only when process or session state exposes a concrete level; thinking content does not prove one. Claude child sessions keep null model and effort values rather than inheriting unproven parent values.

Detection is supplementary and fail-open. Missing markers, invalid identifiers, unreadable files, oversized recent transcript windows, and future format drift yield null fields while the occurrence is still written. Traversal stays inside recognized local state roots with strict entry and byte bounds. Environment overrides remain available per field for unsupported harnesses without adding flags or instructions to the ordinary reporting path.

Schema versions 2 and 3 add the nullable attribution columns transactionally. Existing occurrences remain unknown rather than receiving guessed history; any operator-confirmed backfill is a separate local data correction.
