import { Database } from "bun:sqlite";
import { expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Papercuts } from "../src/papercuts";

test("an inbox page cannot show a deferred occurrence in a concurrently created cluster", () => {
  const home = mkdtempSync(join(tmpdir(), "papercuts-inbox-snapshot-"));
  const path = join(home, "fixture.sqlite3");
  const reader = new Papercuts(path);
  const writer = new Papercuts(path);
  const fixture = new Database(path);
  try {
    fixture.run(
      "INSERT INTO occurrences (id, note, created_at) VALUES ('occ_fixture', 'Fixture', '2026-01-01')",
    );
    writer.setDisposition("deferred", ["occ_fixture"], "Awaiting review");
    writer.commitConsumer("weekly", 1);

    // Commit between the deferred and cluster queries without relying on scheduler timing.
    const listClusters = reader.listClusters.bind(reader);
    spyOn(reader, "listClusters").mockImplementationOnce((...args) => {
      writer.createCluster("Fixture cluster", ["occ_fixture"]);
      return listClusters(...args);
    });

    const current = reader.inbox("weekly");
    expect(current.deferred.map((item) => item.id)).toEqual(["occ_fixture"]);
    expect(current.clusters).toEqual([]);
    expect(current.page.totals).toEqual({ occurrences: 0, deferred: 1, clusters: 0 });

    const next = reader.inbox("weekly");
    expect(next.deferred).toEqual([]);
    expect(next.clusters[0].occurrenceIds).toEqual(["occ_fixture"]);
  } finally {
    fixture.close();
    writer.close();
    reader.close();
    rmSync(home, { recursive: true });
  }
});
