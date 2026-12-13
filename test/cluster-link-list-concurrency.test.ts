import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Papercuts } from "../src/papercuts";

let home: string;
let store: Papercuts;
let writer: Papercuts;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "papercuts-cluster-race-"));
  const path = join(home, "papercuts.sqlite3");
  store = new Papercuts(path);
  writer = new Papercuts(path);
});

afterEach(() => {
  writer.close();
  store.close();
  rmSync(home, { recursive: true });
});

function createCluster(title: string) {
  return store.createCluster(title, [store.report(title, null).occurrence.id]).cluster;
}

const ticket = { provider: "fixture", ticketId: "A", url: "https://fixture.invalid/A" };

// Commit on the other connection just before the caller acquires its write lock.
function beforeNextTransaction(operation: () => void) {
  const transaction = Database.prototype.transaction;
  return spyOn(Database.prototype, "transaction").mockImplementationOnce(
    function (this: Database, fn) {
      operation();
      return transaction.call(this, fn);
    },
  );
}

test("a competing link cannot replace the winning ticket's URL", () => {
  const { id } = createCluster("Conflict");
  const spy = beforeNextTransaction(() => {
    expect(writer.linkTicket(id, ticket).changed).toBe(true);
  });
  try {
    const other = { ...ticket, ticketId: "B", url: "https://fixture.invalid/B" };
    expect(() => store.linkTicket(id, other)).toThrow(
      expect.objectContaining({ code: "CLUSTER_ALREADY_TICKETED" }),
    );
    expect(writer.listClusters().clusters[0].ticket).toEqual(ticket);
  } finally {
    spy.mockRestore();
  }
});

test("a concurrent retry of the same ticket reports no change", () => {
  const { id } = createCluster("Retry");
  const spy = beforeNextTransaction(() => {
    expect(writer.linkTicket(id, ticket).changed).toBe(true);
  });
  try {
    expect(store.linkTicket(id, ticket)).toEqual({
      clusterId: id,
      status: "ticketed",
      ticket,
      changed: false,
    });
  } finally {
    spy.mockRestore();
  }
});

test("a competing link of the same ticket to another cluster returns the domain error", () => {
  const winner = createCluster("Winner");
  const other = createCluster("Other");
  const spy = beforeNextTransaction(() => {
    expect(writer.linkTicket(winner.id, ticket).changed).toBe(true);
  });
  try {
    expect(() => store.linkTicket(other.id, ticket)).toThrow(
      expect.objectContaining({ code: "TICKET_ALREADY_LINKED" }),
    );
    expect(writer.listClusters(["open"]).clusters).toEqual([other]);
  } finally {
    spy.mockRestore();
  }
});

test("a concurrent merge cannot make an add attach to a dismissed cluster", () => {
  const target = createCluster("Target");
  const source = createCluster("Source");
  const occurrence = store.report("Unassigned occurrence", null).occurrence;
  const spy = beforeNextTransaction(() => writer.mergeClusters(target.id, [source.id]));
  try {
    expect(() => store.addOccurrences(source.id, [occurrence.id])).toThrow(
      expect.objectContaining({ code: "CLUSTER_DISMISSED" }),
    );
    expect(writer.listClusters(["dismissed"]).clusters[0].occurrenceIds).toEqual([]);
  } finally {
    spy.mockRestore();
  }
});

test("a concurrent dismissal prevents merging into that target", () => {
  const target = createCluster("Target");
  const source = createCluster("Source");
  const spy = beforeNextTransaction(() => writer.dismissCluster(target.id, "Resolved"));
  try {
    expect(() => store.mergeClusters(target.id, [source.id])).toThrow(
      expect.objectContaining({ code: "CLUSTER_DISMISSED" }),
    );
    expect(writer.listClusters(["open"]).clusters).toEqual([source]);
  } finally {
    spy.mockRestore();
  }
});

test("a concurrent retry of the same dismissal reports no change", () => {
  const { id } = createCluster("Dismissed");
  const spy = beforeNextTransaction(() => {
    expect(writer.dismissCluster(id, "Resolved").changed).toBe(true);
  });
  try {
    expect(store.dismissCluster(id, "Resolved")).toEqual({
      clusterId: id,
      status: "dismissed",
      changed: false,
    });
  } finally {
    spy.mockRestore();
  }
});

test("cluster creation returns the state it committed even when another writer immediately adds a member", () => {
  const initial = store.report("Initial occurrence", null).occurrence;
  const additional = store.report("Additional occurrence", null).occurrence;
  const transaction = Database.prototype.transaction;
  const spy = spyOn(Database.prototype, "transaction").mockImplementationOnce(
    function (this: Database, fn) {
      const commit = transaction.call(this, fn);
      return {
        immediate() {
          const result = commit.immediate();
          const [cluster] = writer.listClusters(["open"]).clusters;
          writer.addOccurrences(cluster.id, [additional.id]);
          return result;
        },
      } as typeof commit;
    },
  );
  try {
    const { cluster } = store.createCluster("New cluster", [initial.id]);
    expect(cluster.occurrenceIds).toEqual([initial.id]);
    expect(writer.listClusters().clusters[0].occurrenceIds).toHaveLength(2);
  } finally {
    spy.mockRestore();
  }
});

test("a standalone cluster page keeps its count, rows and memberships across a merge", () => {
  const target = createCluster("Target");
  const source = createCluster("Source");
  const before = store.listClusters(["open"]);
  const query = Database.prototype.query;
  const spy = spyOn(Database.prototype, "query").mockImplementation(function (this: Database, sql) {
    // Merge after the count, just before fetching the page.
    if (sql.includes("FROM clusters") && sql.includes("LIMIT")) {
      spy.mockRestore();
      writer.mergeClusters(target.id, [source.id]);
    }
    return query.call(this, sql);
  });
  try {
    expect(store.listClusters(["open"])).toEqual(before);
    const next = store.listClusters(["open"]);
    expect(next.page.total).toBe(1);
    expect(next.clusters[0].occurrenceIds).toHaveLength(2);
  } finally {
    spy.mockRestore();
  }
});
