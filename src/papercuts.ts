import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { RuntimeContext } from "./runtime-context";

export type ClusterStatus = "open" | "ticketed" | "dismissed";
export type DispositionKind = "dismissed" | "deferred";

export type Occurrence = {
  id: string;
  cursor: number;
  note: string;
  repository: string | null;
  harness: string | null;
  model: string | null;
  reasoningEffort: string | null;
  sessionId: string | null;
  createdAt: string;
};

export type TicketLink = {
  provider: string;
  ticketId: string;
  url: string;
};

export type Cluster = {
  id: string;
  title: string;
  status: ClusterStatus;
  occurrenceIds: string[];
  ticket: TicketLink | null;
  dismissalReason: string | null;
  mergedInto: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Page = {
  offset: number;
  limit: number;
  nextOffset: number | null;
};

type OccurrenceRow = {
  id: string;
  sequence: number;
  note: string;
  repository: string | null;
  harness: string | null;
  model: string | null;
  reasoning_effort: string | null;
  session_id: string | null;
  created_at: string;
};

type ClusterRow = {
  id: string;
  title: string;
  status: ClusterStatus;
  dismissal_reason: string | null;
  merged_into: string | null;
  created_at: string;
  updated_at: string;
};

type TicketRow = {
  provider: string;
  ticket_id: string;
  url: string;
};

type DispositionRow = {
  kind: DispositionKind;
  reason: string;
};

export class PapercutsError extends Error {
  readonly code: string;
  readonly exitCode: number;

  constructor(code: string, message: string, exitCode = 1) {
    super(message);
    this.name = "PapercutsError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function occurrenceFromRow(row: OccurrenceRow): Occurrence {
  return {
    id: row.id,
    cursor: row.sequence,
    note: row.note,
    repository: row.repository,
    harness: row.harness,
    model: row.model,
    reasoningEffort: row.reasoning_effort,
    sessionId: row.session_id,
    createdAt: row.created_at,
  };
}

export class Papercuts {
  readonly #database: Database;

  constructor(databasePath: string) {
    const databaseDirectory = dirname(databasePath);
    const directoryExisted = existsSync(databaseDirectory);
    mkdirSync(databaseDirectory, { recursive: true, mode: 0o700 });
    if (!directoryExisted) chmodSync(databaseDirectory, 0o700);
    this.#database = new Database(databasePath, { create: true, strict: true });
    chmodSync(databasePath, 0o600);
    this.#migrate();
  }

  close(): void {
    this.#database.close();
  }

  report(
    note: string,
    repository: string | null,
    runtimeContext: RuntimeContext = {
      harness: null,
      model: null,
      reasoningEffort: null,
      sessionId: null,
    },
  ): { occurrence: Occurrence } {
    const normalizedNote = note.trim();
    if (normalizedNote.length < 1 || normalizedNote.length > 320) {
      throw new PapercutsError(
        "INVALID_OCCURRENCE_NOTE",
        "Occurrence notes must contain between 1 and 320 characters",
      );
    }

    const id = `occ_${crypto.randomUUID()}`;
    const createdAt = new Date().toISOString();
    const harness = this.#normalizeRuntimeValue(runtimeContext.harness, 64);
    const model = this.#normalizeRuntimeValue(runtimeContext.model, 160);
    const reasoningEffort = this.#normalizeRuntimeValue(runtimeContext.reasoningEffort, 64);
    const sessionId = this.#normalizeRuntimeValue(runtimeContext.sessionId, 160);
    this.#database
      .prepare(
        `INSERT INTO occurrences
         (id, note, repository, harness, model, reasoning_effort, session_id, created_at)
         VALUES
         ($id, $note, $repository, $harness, $model, $reasoningEffort, $sessionId, $createdAt)`,
      )
      .run({
        id,
        note: normalizedNote,
        repository,
        harness,
        model,
        reasoningEffort,
        sessionId,
        createdAt,
      });

    return { occurrence: this.#requireOccurrence(id) };
  }

  inbox(consumer: string, limit = 50, offset = 0): {
    consumer: { id: string; cursor: number };
    targetCursor: number;
    occurrences: Array<Occurrence & { handling: OccurrenceHandling }>;
    deferred: Array<Occurrence & { reason: string }>;
    clusters: Cluster[];
    page: Page & {
      totals: { occurrences: number; deferred: number; clusters: number };
    };
  } {
    this.#validatePage(limit, offset);
    // Keep the cursor, totals, and all three streams on the same SQLite snapshot.
    return this.#database.transaction(() => this.#readInbox(consumer, limit, offset)).deferred();
  }

  #readInbox(consumer: string, limit: number, offset: number) {
    const cursor =
      this.#database
        .query<{ cursor: number }, [string]>("SELECT cursor FROM consumers WHERE id = ?")
        .get(consumer)?.cursor ?? 0;
    const targetCursor =
      this.#database
        .query<{ cursor: number }, []>("SELECT COALESCE(MAX(sequence), 0) AS cursor FROM occurrences")
        .get()?.cursor ?? 0;
    const occurrenceTotal =
      this.#database
        .query<{ total: number }, [number]>(
          "SELECT COUNT(*) AS total FROM occurrences WHERE sequence > ?",
        )
        .get(cursor)?.total ?? 0;
    const rows = this.#database
      .query<OccurrenceRow, [number, number, number]>(
        `SELECT id, sequence, note, repository, harness, model,
                reasoning_effort, session_id, created_at
         FROM occurrences WHERE sequence > ? ORDER BY sequence LIMIT ? OFFSET ?`,
      )
      .all(cursor, limit, offset);
    const deferredTotal =
      this.#database
        .query<{ total: number }, [number]>(
          `SELECT COUNT(*) AS total
           FROM occurrences o
           JOIN occurrence_dispositions d ON d.occurrence_id = o.id
           WHERE d.kind = 'deferred' AND o.sequence <= ?`,
        )
        .get(cursor)?.total ?? 0;
    const deferredRows = this.#database
      .query<OccurrenceRow & { reason: string }, [number, number, number]>(
        `SELECT o.id, o.sequence, o.note, o.repository,
                o.harness, o.model, o.reasoning_effort, o.session_id, o.created_at, d.reason
         FROM occurrences o
         JOIN occurrence_dispositions d ON d.occurrence_id = o.id
         WHERE d.kind = 'deferred' AND o.sequence <= ?
         ORDER BY o.sequence LIMIT ? OFFSET ?`,
      )
      .all(cursor, limit, offset);
    const clusterPage = this.listClusters(["open", "ticketed"], limit, offset);
    const totals = {
      occurrences: occurrenceTotal,
      deferred: deferredTotal,
      clusters: clusterPage.page.total,
    };
    const hasMore = Math.max(...Object.values(totals)) > offset + limit;

    return {
      consumer: { id: consumer, cursor },
      targetCursor,
      occurrences: rows.map((row) => ({
        ...occurrenceFromRow(row),
        handling: this.#handlingFor(row.id),
      })),
      deferred: deferredRows.map((row) => ({ ...occurrenceFromRow(row), reason: row.reason })),
      clusters: clusterPage.clusters,
      page: { offset, limit, nextOffset: hasMore ? offset + limit : null, totals },
    };
  }

  listClusters(
    statuses?: ClusterStatus[],
    limit = 50,
    offset = 0,
  ): { clusters: Cluster[]; page: Page & { total: number } } {
    this.#validatePage(limit, offset);
    return this.#database.transaction(() => this.#readClusters(statuses, limit, offset)).deferred();
  }

  #readClusters(statuses: ClusterStatus[] | undefined, limit: number, offset: number) {
    const paddedStatuses: [string, string, string] = [
      statuses?.[0] ?? "",
      statuses?.[1] ?? "",
      statuses?.[2] ?? "",
    ];
    const total = statuses?.length
      ? (this.#database
          .query<{ total: number }, [string, string, string]>(
            "SELECT COUNT(*) AS total FROM clusters WHERE status IN (?, ?, ?)",
          )
          .get(...paddedStatuses)?.total ?? 0)
      : (this.#database.query<{ total: number }, []>("SELECT COUNT(*) AS total FROM clusters").get()
          ?.total ?? 0);
    const rows = statuses?.length
      ? this.#database
          .query<ClusterRow, [string, string, string, number, number]>(
            `SELECT id, title, status, dismissal_reason, merged_into, created_at, updated_at
             FROM clusters
             WHERE status IN (?, ?, ?)
             ORDER BY updated_at DESC, id LIMIT ? OFFSET ?`,
          )
          .all(...paddedStatuses, limit, offset)
      : this.#database
          .query<ClusterRow, [number, number]>(
            `SELECT id, title, status, dismissal_reason, merged_into, created_at, updated_at
             FROM clusters ORDER BY updated_at DESC, id LIMIT ? OFFSET ?`,
          )
          .all(limit, offset);
    return {
      clusters: rows.map((row) => this.#clusterFromRow(row)),
      page: { offset, limit, nextOffset: offset + limit < total ? offset + limit : null, total },
    };
  }

  createCluster(title: string, occurrenceIds: string[]): { cluster: Cluster; changed: true } {
    const normalizedTitle = title.trim();
    if (normalizedTitle.length < 1 || normalizedTitle.length > 160) {
      throw new PapercutsError(
        "INVALID_CLUSTER_TITLE",
        "Cluster titles must contain between 1 and 160 characters",
      );
    }
    const ids = unique(occurrenceIds);
    if (ids.length === 0) {
      throw new PapercutsError("EMPTY_CLUSTER", "A cluster requires at least one occurrence");
    }

    const clusterId = `clu_${crypto.randomUUID()}`;
    const cluster = this.#database.transaction(() => {
      this.#validateAttach(ids, clusterId);
      const now = new Date().toISOString();
      this.#database
        .prepare(
          `INSERT INTO clusters
           (id, title, status, dismissal_reason, merged_into, created_at, updated_at)
           VALUES ($id, $title, 'open', NULL, NULL, $now, $now)`,
        )
        .run({ id: clusterId, title: normalizedTitle, now });
      this.#attach(clusterId, ids, now);
      return this.#requireCluster(clusterId);
    }).immediate();

    return { cluster, changed: true };
  }

  addOccurrences(
    clusterId: string,
    occurrenceIds: string[],
  ): { clusterId: string; added: string[]; unchanged: string[] } {
    const ids = unique(occurrenceIds);
    const added: string[] = [];
    const unchanged: string[] = [];

    this.#database.transaction(() => {
      const cluster = this.#requireClusterRow(clusterId);
      if (cluster.status === "dismissed") {
        throw new PapercutsError("CLUSTER_DISMISSED", `Cluster '${clusterId}' is dismissed`);
      }
      this.#validateAttach(ids, clusterId);
      for (const occurrenceId of ids) {
        const membership = this.#membershipFor(occurrenceId);
        if (membership === clusterId) unchanged.push(occurrenceId);
        else added.push(occurrenceId);
      }
      const now = new Date().toISOString();
      this.#attach(clusterId, added, now);
      if (added.length > 0) this.#touchCluster(clusterId, now);
    }).immediate();

    return { clusterId, added, unchanged };
  }

  removeOccurrences(
    clusterId: string,
    occurrenceIds: string[],
  ): { clusterId: string; removed: string[]; unchanged: string[] } {
    this.#requireClusterRow(clusterId);
    const ids = unique(occurrenceIds);
    const removed: string[] = [];
    const unchanged: string[] = [];
    const now = new Date().toISOString();

    this.#database.transaction(() => {
      for (const occurrenceId of ids) {
        const occurrence = this.#requireOccurrence(occurrenceId);
        if (this.#membershipFor(occurrenceId) !== clusterId) {
          unchanged.push(occurrenceId);
          continue;
        }
        const consumedBy = this.#database
          .query<{ id: string }, [number]>(
            "SELECT id FROM consumers WHERE cursor >= ? ORDER BY id LIMIT 5",
          )
          .all(occurrence.cursor)
          .map((row) => row.id);
        if (consumedBy.length > 0) {
          throw new PapercutsError(
            "OCCURRENCE_ALREADY_CONSUMED",
            `Occurrence '${occurrenceId}' is already consumed by ${consumedBy.join(", ")}; merge its cluster or keep its current handling`,
          );
        }
        const result = this.#database
          .prepare("DELETE FROM cluster_occurrences WHERE cluster_id = ? AND occurrence_id = ?")
          .run(clusterId, occurrenceId);
        if (result.changes > 0) removed.push(occurrenceId);
        else unchanged.push(occurrenceId);
      }
      if (removed.length > 0) this.#touchCluster(clusterId, now);
    }).immediate();

    return { clusterId, removed, unchanged };
  }

  mergeClusters(
    into: string,
    fromIds: string[],
  ): { into: string; merged: string[]; unchanged: string[]; movedOccurrenceIds: string[] } {
    const sources = unique(fromIds);

    const merged: string[] = [];
    const unchanged: string[] = [];
    const movedOccurrenceIds: string[] = [];

    this.#database.transaction(() => {
      const target = this.#requireClusterRow(into);
      if (target.status === "dismissed") {
        throw new PapercutsError("CLUSTER_DISMISSED", `Target cluster '${into}' is dismissed`);
      }
      if (sources.includes(into)) {
        throw new PapercutsError("INVALID_CLUSTER_MERGE", "A cluster cannot be merged into itself");
      }
      const now = new Date().toISOString();
      for (const sourceId of sources) {
        const source = this.#requireClusterRow(sourceId);
        if (source.status === "dismissed" && source.merged_into === into) {
          unchanged.push(sourceId);
          continue;
        }
        if (source.status === "dismissed") {
          throw new PapercutsError("CLUSTER_DISMISSED", `Source cluster '${sourceId}' is dismissed`);
        }
        if (this.#ticketFor(sourceId)) {
          throw new PapercutsError(
            "TICKETED_CLUSTER_MERGE_UNSUPPORTED",
            `Source cluster '${sourceId}' has a ticket; reconcile it before merging`,
          );
        }
        const occurrences = this.#occurrenceIdsForCluster(sourceId);
        for (const occurrenceId of occurrences) {
          this.#database
            .prepare("UPDATE cluster_occurrences SET cluster_id = ?, added_at = ? WHERE occurrence_id = ?")
            .run(into, now, occurrenceId);
          movedOccurrenceIds.push(occurrenceId);
        }
        this.#database
          .prepare(
            `UPDATE clusters
             SET status = 'dismissed', dismissal_reason = ?, merged_into = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(`Merged into ${into}`, into, now, sourceId);
        merged.push(sourceId);
      }
      if (merged.length > 0) this.#touchCluster(into, now);
    }).immediate();

    return { into, merged, unchanged, movedOccurrenceIds };
  }

  dismissCluster(
    clusterId: string,
    reason: string,
  ): { clusterId: string; status: "dismissed"; changed: boolean } {
    const changed = this.#database.transaction(() => {
      const cluster = this.#requireClusterRow(clusterId);
      const normalizedReason = this.#normalizeReason(reason);
      if (cluster.status === "dismissed" && cluster.dismissal_reason === normalizedReason) {
        return false;
      }
      const now = new Date().toISOString();
      this.#database
        .prepare(
          `UPDATE clusters
           SET status = 'dismissed', dismissal_reason = ?, merged_into = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(normalizedReason, now, clusterId);
      return true;
    }).immediate();
    return { clusterId, status: "dismissed", changed };
  }

  linkTicket(
    clusterId: string,
    ticket: TicketLink,
  ): { clusterId: string; status: "ticketed"; ticket: TicketLink; changed: boolean } {
    const result = this.#database.transaction(() => this.#linkTicket(clusterId, ticket)).immediate();
    return { clusterId, status: "ticketed", ...result };
  }

  #linkTicket(clusterId: string, ticket: TicketLink) {
    const cluster = this.#requireClusterRow(clusterId);
    const normalizedTicket = this.#normalizeTicket(ticket);
    if (cluster.status === "dismissed") {
      throw new PapercutsError("CLUSTER_DISMISSED", `Cluster '${clusterId}' is dismissed`);
    }
    const current = this.#ticketFor(clusterId);
    if (current) {
      if (
        current.provider !== normalizedTicket.provider ||
        current.ticketId !== normalizedTicket.ticketId
      ) {
        throw new PapercutsError(
          "CLUSTER_ALREADY_TICKETED",
          `Cluster '${clusterId}' is already linked to ${current.provider}:${current.ticketId}`,
        );
      }
      if (current.url === normalizedTicket.url && cluster.status === "ticketed") {
        return { ticket: current, changed: false };
      }
    }
    const linkedElsewhere = this.#database
      .query<{ cluster_id: string }, [string, string]>(
        "SELECT cluster_id FROM cluster_tickets WHERE provider = ? AND ticket_id = ?",
      )
      .get(normalizedTicket.provider, normalizedTicket.ticketId);
    if (linkedElsewhere && linkedElsewhere.cluster_id !== clusterId) {
      throw new PapercutsError(
        "TICKET_ALREADY_LINKED",
        `Ticket ${normalizedTicket.provider}:${normalizedTicket.ticketId} is already linked to cluster '${linkedElsewhere.cluster_id}'`,
      );
    }

    const now = new Date().toISOString();
    this.#database
      .prepare(
        `INSERT INTO cluster_tickets (cluster_id, provider, ticket_id, url, linked_at)
         VALUES ($clusterId, $provider, $ticketId, $url, $now)
         ON CONFLICT(cluster_id) DO UPDATE SET url = excluded.url, linked_at = excluded.linked_at`,
      )
      .run({ clusterId, ...normalizedTicket, now });
    this.#database
      .prepare(
        "UPDATE clusters SET status = 'ticketed', dismissal_reason = NULL, updated_at = ? WHERE id = ?",
      )
      .run(now, clusterId);

    return { ticket: normalizedTicket, changed: true };
  }

  setDisposition(
    kind: DispositionKind,
    occurrenceIds: string[],
    reason: string,
  ): { disposition: DispositionKind; changed: string[]; unchanged: string[] } {
    const ids = unique(occurrenceIds);
    const normalizedReason = this.#normalizeReason(reason);
    const changed: string[] = [];
    const unchanged: string[] = [];
    const now = new Date().toISOString();

    this.#database.transaction(() => {
      for (const occurrenceId of ids) {
        this.#requireOccurrence(occurrenceId);
        const membership = this.#membershipFor(occurrenceId);
        if (membership) {
          throw new PapercutsError(
            "OCCURRENCE_ALREADY_CLUSTERED",
            `Occurrence '${occurrenceId}' belongs to cluster '${membership}'; remove it before assigning a disposition`,
          );
        }
      }
      for (const occurrenceId of ids) {
        const current = this.#database
          .query<DispositionRow, [string]>(
            "SELECT kind, reason FROM occurrence_dispositions WHERE occurrence_id = ?",
          )
          .get(occurrenceId);
        if (current?.kind === kind && current.reason === normalizedReason) {
          unchanged.push(occurrenceId);
          continue;
        }
        this.#database
          .prepare(
            `INSERT INTO occurrence_dispositions (occurrence_id, kind, reason, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(occurrence_id) DO UPDATE
             SET kind = excluded.kind, reason = excluded.reason, updated_at = excluded.updated_at`,
          )
          .run(occurrenceId, kind, normalizedReason, now);
        changed.push(occurrenceId);
      }
    }).immediate();

    return { disposition: kind, changed, unchanged };
  }

  commitConsumer(
    consumer: string,
    cursor: number,
  ): { consumer: string; previousCursor: number; cursor: number; changed: boolean } {
    return this.#database.transaction(() => {
      const previousCursor =
        this.#database
          .query<{ cursor: number }, [string]>("SELECT cursor FROM consumers WHERE id = ?")
          .get(consumer)?.cursor ?? 0;
      const highWater =
        this.#database
          .query<{ cursor: number }, []>(
            "SELECT COALESCE(MAX(sequence), 0) AS cursor FROM occurrences",
          )
          .get()?.cursor ?? 0;
      if (cursor < previousCursor) {
        throw new PapercutsError(
          "CURSOR_REGRESSION",
          `Consumer '${consumer}' is already at cursor ${previousCursor}`,
        );
      }
      if (cursor > highWater) {
        throw new PapercutsError(
          "CURSOR_AHEAD",
          `Cursor ${cursor} is beyond the occurrence high-water mark ${highWater}`,
        );
      }
      if (cursor === previousCursor) {
        return { consumer, previousCursor, cursor, changed: false };
      }

      const unhandled = this.#database
        .query<{ id: string }, [number, number]>(
          `SELECT o.id
           FROM occurrences o
           WHERE o.sequence > ? AND o.sequence <= ?
             AND NOT EXISTS (
               SELECT 1 FROM cluster_occurrences co WHERE co.occurrence_id = o.id
             )
             AND NOT EXISTS (
               SELECT 1 FROM occurrence_dispositions d WHERE d.occurrence_id = o.id
             )
           ORDER BY o.sequence
           LIMIT 20`,
        )
        .all(previousCursor, cursor)
        .map((row) => row.id);
      if (unhandled.length > 0) {
        throw new PapercutsError(
          "CURSOR_WOULD_STRAND",
          `Handle these occurrences before committing cursor ${cursor}: ${unhandled.join(", ")}`,
        );
      }

      const now = new Date().toISOString();
      this.#database
        .prepare(
          `INSERT INTO consumers (id, cursor, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(id) DO UPDATE
           SET cursor = excluded.cursor, updated_at = excluded.updated_at
           WHERE excluded.cursor >= consumers.cursor`,
        )
        .run(consumer, cursor, now);
      return { consumer, previousCursor, cursor, changed: true };
    }).immediate();
  }

  #migrate(): void {
    this.#database.run("PRAGMA busy_timeout = 5000");
    this.#database.run("PRAGMA foreign_keys = ON");
    const journalMode =
      this.#database.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get()?.journal_mode;
    if (journalMode !== "wal") this.#database.run("PRAGMA journal_mode = WAL");
    this.#database.transaction(() => {
      let userVersion =
        this.#database.query<{ user_version: number }, []>("PRAGMA user_version").get()
          ?.user_version ?? 0;
      if (userVersion > 3) {
        throw new PapercutsError(
          "DATABASE_VERSION_UNSUPPORTED",
          `Database schema version ${userVersion} is newer than this Papercuts build supports`,
          3,
        );
      }
      if (userVersion === 0) {
        this.#database.run(`
          CREATE TABLE IF NOT EXISTS occurrences (
            sequence INTEGER PRIMARY KEY AUTOINCREMENT,
            id TEXT NOT NULL UNIQUE,
            note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 320),
            repository TEXT,
            created_at TEXT NOT NULL
          ) STRICT
        `);
        this.#database.run(`
          CREATE TABLE IF NOT EXISTS clusters (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 160),
            status TEXT NOT NULL CHECK(status IN ('open', 'ticketed', 'dismissed')),
            dismissal_reason TEXT,
            merged_into TEXT REFERENCES clusters(id),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          ) STRICT
        `);
        this.#database.run(`
          CREATE TABLE IF NOT EXISTS cluster_occurrences (
            cluster_id TEXT NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
            occurrence_id TEXT NOT NULL UNIQUE REFERENCES occurrences(id) ON DELETE RESTRICT,
            added_at TEXT NOT NULL,
            PRIMARY KEY (cluster_id, occurrence_id)
          ) STRICT
        `);
        this.#database.run(`
          CREATE TABLE IF NOT EXISTS occurrence_dispositions (
            occurrence_id TEXT PRIMARY KEY REFERENCES occurrences(id) ON DELETE RESTRICT,
            kind TEXT NOT NULL CHECK(kind IN ('dismissed', 'deferred')),
            reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 320),
            updated_at TEXT NOT NULL
          ) STRICT
        `);
        this.#database.run(`
          CREATE TABLE IF NOT EXISTS cluster_tickets (
            cluster_id TEXT PRIMARY KEY REFERENCES clusters(id) ON DELETE CASCADE,
            provider TEXT NOT NULL,
            ticket_id TEXT NOT NULL,
            url TEXT NOT NULL,
            linked_at TEXT NOT NULL,
            UNIQUE(provider, ticket_id)
          ) STRICT
        `);
        this.#database.run(`
          CREATE TABLE IF NOT EXISTS consumers (
            id TEXT PRIMARY KEY,
            cursor INTEGER NOT NULL CHECK(cursor >= 0),
            updated_at TEXT NOT NULL
          ) STRICT
        `);
        this.#database.run(
          "CREATE INDEX IF NOT EXISTS occurrences_created_at ON occurrences(created_at)",
        );
        this.#database.run(
          "CREATE INDEX IF NOT EXISTS clusters_status ON clusters(status, updated_at)",
        );
        this.#database.run("PRAGMA user_version = 1");
        userVersion = 1;
      }
      if (userVersion === 1) {
        this.#database.run(
          "ALTER TABLE occurrences ADD COLUMN harness TEXT CHECK(harness IS NULL OR length(harness) BETWEEN 1 AND 64)",
        );
        this.#database.run(
          "ALTER TABLE occurrences ADD COLUMN model TEXT CHECK(model IS NULL OR length(model) BETWEEN 1 AND 160)",
        );
        this.#database.run(
          "ALTER TABLE occurrences ADD COLUMN session_id TEXT CHECK(session_id IS NULL OR length(session_id) BETWEEN 1 AND 160)",
        );
        this.#database.run("PRAGMA user_version = 2");
        userVersion = 2;
      }
      if (userVersion === 2) {
        this.#database.run(
          "ALTER TABLE occurrences ADD COLUMN reasoning_effort TEXT CHECK(reasoning_effort IS NULL OR length(reasoning_effort) BETWEEN 1 AND 64)",
        );
        this.#database.run("PRAGMA user_version = 3");
      }
    }).immediate();
  }

  #normalizeRuntimeValue(value: string | null, maximumLength: number): string | null {
    const normalized = value?.trim();
    if (!normalized || normalized.length > maximumLength) return null;
    if (/[\u0000-\u001f\u007f]/u.test(normalized)) return null;
    return normalized;
  }

  #normalizeReason(reason: string): string {
    const normalized = reason.trim();
    if (normalized.length < 1 || normalized.length > 320) {
      throw new PapercutsError(
        "INVALID_DISPOSITION_REASON",
        "Reasons must contain between 1 and 320 characters",
      );
    }
    return normalized;
  }

  #normalizeTicket(ticket: TicketLink): TicketLink {
    const provider = ticket.provider.trim();
    const ticketId = ticket.ticketId.trim();
    const url = ticket.url.trim();
    if (provider.length < 1 || provider.length > 64) {
      throw new PapercutsError(
        "INVALID_TICKET_LINK",
        "Ticket providers must contain between 1 and 64 characters",
      );
    }
    if (ticketId.length < 1 || ticketId.length > 160) {
      throw new PapercutsError(
        "INVALID_TICKET_LINK",
        "Ticket IDs must contain between 1 and 160 characters",
      );
    }
    if (url.length < 1 || url.length > 2048) {
      throw new PapercutsError(
        "INVALID_TICKET_LINK",
        "Ticket URLs must contain between 1 and 2048 characters",
      );
    }
    try {
      new URL(url);
    } catch {
      throw new PapercutsError("INVALID_TICKET_LINK", "Ticket URLs must be valid URLs");
    }
    return { provider, ticketId, url };
  }

  #validatePage(limit: number, offset: number): void {
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new PapercutsError("INVALID_PAGE", "Page limits must be integers between 1 and 200");
    }
    if (!Number.isInteger(offset) || offset < 0) {
      throw new PapercutsError("INVALID_PAGE", "Page offsets must be non-negative integers");
    }
  }

  #requireOccurrence(id: string): Occurrence {
    const row = this.#database
      .query<OccurrenceRow, [string]>(
        `SELECT id, sequence, note, repository, harness, model,
                reasoning_effort, session_id, created_at
         FROM occurrences WHERE id = ?`,
      )
      .get(id);
    if (!row) throw new PapercutsError("OCCURRENCE_NOT_FOUND", `Occurrence '${id}' was not found`);
    return occurrenceFromRow(row);
  }

  #requireClusterRow(id: string): ClusterRow {
    const row = this.#database
      .query<ClusterRow, [string]>(
        `SELECT id, title, status, dismissal_reason, merged_into, created_at, updated_at
         FROM clusters WHERE id = ?`,
      )
      .get(id);
    if (!row) throw new PapercutsError("CLUSTER_NOT_FOUND", `Cluster '${id}' was not found`);
    return row;
  }

  #requireCluster(id: string): Cluster {
    return this.#clusterFromRow(this.#requireClusterRow(id));
  }

  #clusterFromRow(row: ClusterRow): Cluster {
    return {
      id: row.id,
      title: row.title,
      status: row.status,
      occurrenceIds: this.#occurrenceIdsForCluster(row.id),
      ticket: this.#ticketFor(row.id),
      dismissalReason: row.dismissal_reason,
      mergedInto: row.merged_into,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  #occurrenceIdsForCluster(clusterId: string): string[] {
    return this.#database
      .query<{ occurrence_id: string }, [string]>(
        "SELECT occurrence_id FROM cluster_occurrences WHERE cluster_id = ? ORDER BY added_at, occurrence_id",
      )
      .all(clusterId)
      .map((row) => row.occurrence_id);
  }

  #membershipFor(occurrenceId: string): string | null {
    return (
      this.#database
        .query<{ cluster_id: string }, [string]>(
          "SELECT cluster_id FROM cluster_occurrences WHERE occurrence_id = ?",
        )
        .get(occurrenceId)?.cluster_id ?? null
    );
  }

  #ticketFor(clusterId: string): TicketLink | null {
    const row = this.#database
      .query<TicketRow, [string]>(
        "SELECT provider, ticket_id, url FROM cluster_tickets WHERE cluster_id = ?",
      )
      .get(clusterId);
    return row ? { provider: row.provider, ticketId: row.ticket_id, url: row.url } : null;
  }

  #handlingFor(occurrenceId: string): OccurrenceHandling {
    const clusterId = this.#membershipFor(occurrenceId);
    if (clusterId) return { kind: "clustered", clusterId };
    const disposition = this.#database
      .query<DispositionRow, [string]>(
        "SELECT kind, reason FROM occurrence_dispositions WHERE occurrence_id = ?",
      )
      .get(occurrenceId);
    if (disposition) return { kind: disposition.kind, reason: disposition.reason };
    return { kind: "unhandled" };
  }

  #validateAttach(occurrenceIds: string[], clusterId: string): void {
    for (const occurrenceId of occurrenceIds) {
      this.#requireOccurrence(occurrenceId);
      const membership = this.#membershipFor(occurrenceId);
      if (membership && membership !== clusterId) {
        throw new PapercutsError(
          "OCCURRENCE_ALREADY_CLUSTERED",
          `Occurrence '${occurrenceId}' already belongs to cluster '${membership}'`,
        );
      }
    }
  }

  #attach(clusterId: string, occurrenceIds: string[], now: string): void {
    for (const occurrenceId of occurrenceIds) {
      this.#database
        .prepare("DELETE FROM occurrence_dispositions WHERE occurrence_id = ?")
        .run(occurrenceId);
      this.#database
        .prepare(
          "INSERT OR IGNORE INTO cluster_occurrences (cluster_id, occurrence_id, added_at) VALUES (?, ?, ?)",
        )
        .run(clusterId, occurrenceId, now);
    }
  }

  #touchCluster(clusterId: string, now: string): void {
    this.#database.prepare("UPDATE clusters SET updated_at = ? WHERE id = ?").run(now, clusterId);
  }
}

export type OccurrenceHandling =
  | { kind: "unhandled" }
  | { kind: "clustered"; clusterId: string }
  | { kind: DispositionKind; reason: string };
