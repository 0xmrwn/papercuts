# Papercuts

Papercuts captures avoidable, operator-controlled friction encountered by working agents and turns repeated or consequential signals into maintainable work without interrupting the original task.

## Language

**Controlled friction**:
An obstacle whose prevention, earlier discovery, diagnosis, or automatic handling is within the operator's harness, tooling, environment, or command guidance.
_Avoid_: Any failure, agent mistake, external outage

**Occurrence**:
An immutable, concise observation of controlled friction recorded during ordinary work. It states the attempted action, the friction, and the recovery or impact without diagnosing a remedy. Nullable runtime attribution records the reporting harness, model, reasoning effort, and session identity when they can be established without risking the report.
_Avoid_: Complaint, log entry, issue

**Runtime attribution**:
Best-effort occurrence metadata linking a report to its agent harness, model, reasoning effort, and session identity. Harness modes remain distinct when their operating context differs, including Claude Code in Claude Desktop and Claude Desktop Cowork. Native values are recorded without inference; attribution failure produces unknown fields and never prevents an occurrence.
_Avoid_: Telemetry event, transcript copy, required reporting input

**Cluster**:
A maintainer-curated set of occurrences for which the same controlled change would reasonably address every member. Similar symptoms alone do not establish a cluster.
_Avoid_: Category, tag, error group

**Disposition**:
A maintainer's explicit decision to dismiss or defer an occurrence instead of placing it in a cluster.
_Avoid_: Resolution, deletion

**Maintenance consumer**:
A named manual or scheduled maintenance workflow that reviews occurrences independently of ordinary agent work.
_Avoid_: Reporter, repair agent

**Cursor**:
A maintenance consumer's durable progress through the occurrence stream. It advances only past occurrences that have been clustered or given a disposition. Once any consumer has passed an occurrence, its handling may be changed only by an atomic operation that leaves it handled.
_Avoid_: Last-run timestamp, ticket checkpoint

**Ticket link**:
The recorded identity of the single external work item associated with a cluster. It is reconciliation state, not part of occurrence consumption.
_Avoid_: Ticket draft, repair plan

**Reporting**:
The write-only act of recording one occurrence and immediately returning to the original task. Reporting never reads, groups, diagnoses, or repairs prior state.
_Avoid_: Triage, maintenance

**Maintenance**:
The separate workflow that clusters occurrences, assigns dispositions, and creates or updates external tickets. It never repairs the underlying repository or environment.
_Avoid_: Remediation, repair

**Agent Infrastructure**:
The fallback ticket destination for cross-cutting, projectless, and unowned-repository friction, including repository-specific friction whose repository has no dedicated project.
_Avoid_: Miscellaneous, backlog
