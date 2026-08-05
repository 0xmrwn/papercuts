# Consumer cursors track occurrence handling only

A maintenance consumer may advance its cursor once every occurrence through the target position is clustered, dismissed, or deliberately deferred. Ticket creation and ticket-link recovery are cluster reconciliation, so they do not gate cursor progress; coupling them would replay already handled observations when an external ticket operation partially fails.

Cursor validation and persistence occur in one immediate SQLite transaction. Membership removal is rejected once any consumer has committed past the occurrence, preventing later edits from making consumed work unhandled and invisible. Bounded inbox pages share one high-water target; maintenance reads every page before mutating and commits that target only after occurrence handling is durable.
