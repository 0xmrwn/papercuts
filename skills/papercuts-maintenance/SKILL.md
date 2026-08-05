---
name: papercuts-maintenance
description: Review Papercuts occurrences in a dedicated manual or scheduled maintenance task. Use to group actionable occurrences into clusters, dismiss or defer noise, create or update Linear tickets, reconcile partial ticket-link failures, and advance the maintenance cursor without performing repairs.
---

# Papercuts maintenance

Use the command forms below and command-level `--help` or `--schema` for mechanics. Use a stable consumer ID such as `weekly-linear` across runs.

1. Read `papercuts inbox --consumer <id>`. Preserve its current and target cursors. Before mutating, follow `page.nextOffset` with `--offset <next>` until it is null; ordinary runs fit in one page.
2. Keep friction only when a controlled change could prevent it, reveal the correct path earlier, improve its diagnostic, or handle it automatically. Dismiss correctly handled external events and ordinary task defects; defer genuinely uncertain cases.
3. Put occurrences in the same cluster only when the same controlled change would reasonably address them. Give the cluster a specific title naming the controlled surface and friction. Prefer adding to an existing cluster; do not group by error wording or tool name alone.
4. Leave a weak single signal open. Ticket repeated independent occurrences or one occurrence that blocked work, required a handoff, or weakened verification.
5. Search Linear for `Papercuts-Cluster: <cluster-id>` and the occurrence IDs before creating anything. Every created ticket must include exactly one `Papercuts-Cluster: <cluster-id>` line and a `Papercuts: <occurrence-id>, ...` line containing every member. Keep both markers current when adding recurrence details. Recover or update an existing ticket when found; never duplicate it.
6. Route clearly repository-specific friction to its configured project. Route cross-cutting, projectless, and unowned-repository friction to `Agent Infrastructure`; when a repository-specific ticket falls back there, name the repository in its title or body.
7. After creating or recovering a ticket, record it with `papercuts cluster link-ticket`. Add new recurrence details to an existing ticketed cluster's ticket.
8. Record every cluster membership, dismissal, and deferral in Papercuts. Commit the target cursor only when it is higher than the current cursor and every occurrence through it is clustered, dismissed, or deferred.

Ticket linkage is cluster reconciliation, not occurrence progress. Ticket and ticket-link failures do not block cursor progress once every occurrence is durably clustered, dismissed, or deferred. If occurrence handling fails, leave the cursor unchanged. If there are no new occurrences, reconcile missing links without committing the same cursor.

Never repair repositories or environments during maintenance.
