---
name: papercuts-maintenance
description: Review Papercuts occurrences only when a user or scheduled task explicitly invokes Papercuts maintenance. Use to group actionable occurrences into clusters, dismiss or defer noise, create or update tickets in the user's chosen issue tracker, reconcile partial ticket-link failures, and advance the maintenance cursor without performing repairs. Never trigger proactively during or after ordinary work, after reporting friction, or merely because occurrences exist.
---

# Papercuts maintenance

Run this skill only when the current user request or scheduled-task prompt explicitly invokes `$papercuts-maintenance`. Never start maintenance because ordinary work has finished, because an occurrence was reported, because unreviewed occurrences exist, or by deciding to mine the current session. Reporting may be proactive; maintenance never is.

Use the command forms below and command-level `--help` or `--schema` for mechanics. Use a stable consumer ID such as `weekly` across runs. Do not change an existing consumer ID merely because the chosen tracker changes.

## Tracker selection

- Use the tracker named in the current task or established agent, user, or workspace instructions.
- When setting up unattended maintenance, inspect the authenticated tracker capabilities already available to the agent and the user's existing conventions. Agree with the user on one tracker they already use, then include that choice directly in the scheduled task instructions.
- If an interactive run has no established choice, ask the user to choose only from trackers already available to the agent. If none are available, tell the user that tracker setup is required outside Papercuts.
- Do not install or configure tracker integrations, invent Papercuts-specific routing configuration, or silently substitute another tracker. In an unattended run where the chosen tracker is missing or unavailable, report that external ticketing did not run and continue local occurrence handling.
- Follow the user's existing tracker, project, team, and repository conventions. When the ticket destination does not make a repository-specific cluster's source obvious, name the repository in its title or body.

1. Read `papercuts inbox --consumer <id>`. Preserve its current and target cursors. Before mutating, follow `page.nextOffset` with `--offset <next>` until it is null; ordinary runs fit in one page.
2. Keep friction only when a controlled change could prevent it, reveal the correct path earlier, improve its diagnostic, or handle it automatically. Dismiss correctly handled external events and ordinary task defects; defer genuinely uncertain cases.
3. Put occurrences in the same cluster only when the same controlled change would reasonably address them. Give the cluster a specific title naming the controlled surface and friction. Prefer adding to an existing cluster; do not group by error wording or tool name alone.
4. Leave a weak single signal open. Ticket repeated independent occurrences or one occurrence that blocked work, required a handoff, or weakened verification.
5. Search the chosen tracker for `Papercuts-Cluster: <cluster-id>` and the occurrence IDs before creating anything. Every created ticket must include exactly one `Papercuts-Cluster: <cluster-id>` line and a `Papercuts: <occurrence-id>, ...` line containing every member. Keep both markers current when adding recurrence details. Recover or update an existing ticket when found; never duplicate it.
6. After creating or recovering a ticket, record its stable provider name, ticket ID, and URL with `papercuts cluster link-ticket`. Add new recurrence details to an existing ticketed cluster's recorded ticket; do not replace that link merely because the selected tracker later changes.
7. Record every cluster membership, dismissal, and deferral in Papercuts. Commit the target cursor only when it is higher than the current cursor and every occurrence through it is clustered, dismissed, or deferred.

Ticket linkage is cluster reconciliation, not occurrence progress. Ticket and ticket-link failures do not block cursor progress once every occurrence is durably clustered, dismissed, or deferred. If occurrence handling fails, leave the cursor unchanged. If there are no new occurrences, reconcile missing links without committing the same cursor.

Never repair repositories or environments during maintenance.
