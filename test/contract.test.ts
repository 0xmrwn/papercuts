import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const projectRoot = join(import.meta.dir, "..");
const sourceCli = join(projectRoot, "src", "cli.ts");

const runtimeEnvironmentKeys = [
  "AI_AGENT",
  "CLAUDECODE",
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_EFFORT_LEVEL",
  "CLAUDE_CODE_IS_COWORK",
  "CLAUDE_CODE_SESSION_ID",
  "CODEX_HOME",
  "CODEX_THREAD_ID",
  "PAPERCUTS_HARNESS",
  "PAPERCUTS_MODEL",
  "PAPERCUTS_REASONING_EFFORT",
  "PAPERCUTS_SESSION_ID",
];

function cleanEnvironment(overrides: Record<string, string> = {}): Record<string, string> {
  const environment = { ...process.env } as Record<string, string>;
  for (const key of runtimeEnvironmentKeys) delete environment[key];
  return { ...environment, ...overrides };
}

function invoke(
  args: string[],
  home = mkdtempSync(join(tmpdir(), "papercuts-test-")),
  environment: Record<string, string> = {},
) {
  const result = Bun.spawnSync({
    cmd: [process.execPath, sourceCli, ...args],
    cwd: projectRoot,
    env: {
      ...cleanEnvironment(environment),
      PAPERCUTS_HOME: home,
      PAPERCUTS_REPOSITORY: "fixture-repo",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
    home,
  };
}

function output(result: ReturnType<typeof invoke>) {
  return JSON.parse(result.stdout);
}

function report(home: string, note: string) {
  const result = invoke(["report", note], home);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  return output(result).occurrence as {
    id: string;
    cursor: number;
    note: string;
    repository: string;
    harness: string | null;
    model: string | null;
    reasoningEffort: string | null;
    sessionId: string | null;
  };
}

describe("Papercuts CLI contract", () => {
  test("report writes one immutable, bounded occurrence with compact repository context", () => {
    const home = mkdtempSync(join(tmpdir(), "papercuts-test-"));
    const occurrence = report(
      home,
      "Focused tests resolved paths from a hidden cwd; using the nested path worked.",
    );

    expect(occurrence.id).toStartWith("occ_");
    expect(occurrence.cursor).toBe(1);
    expect(occurrence.repository).toBe("fixture-repo");
    expect(occurrence.harness).toBeNull();
    expect(occurrence.model).toBeNull();
    expect(occurrence.reasoningEffort).toBeNull();
    expect(occurrence.sessionId).toBeNull();
    expect((statSync(join(home, "papercuts.sqlite3")).mode & 0o777).toString(8)).toBe("600");

    const invalid = invoke(["report", "x".repeat(321)], home);
    expect(invalid.exitCode).toBe(1);
    expect(JSON.parse(invalid.stdout).code).toBe("VALIDATION_ERROR");

    const schema = invoke(["report", "--schema", "--format", "json"], home);
    expect(schema.exitCode).toBe(0);
    const contract = output(schema);
    expect(contract.args.additionalProperties).toBe(false);
    expect(contract.args.properties.note.maxLength).toBe(320);
    expect(contract.output.additionalProperties).toBe(false);
    expect(contract.output.properties.occurrence.properties.harness.anyOf).toContainEqual({
      type: "null",
    });
  });

  test("report persists explicit runtime attribution without expanding the command surface", () => {
    const result = invoke(
      ["report", "A valid attributed occurrence."],
      mkdtempSync(join(tmpdir(), "papercuts-test-")),
      {
        PAPERCUTS_HARNESS: "fixture-harness",
        PAPERCUTS_MODEL: "fixture-model",
        PAPERCUTS_REASONING_EFFORT: "fixture-effort",
        PAPERCUTS_SESSION_ID: "fixture-session",
      },
    );

    expect(result.exitCode).toBe(0);
    expect(output(result).occurrence).toMatchObject({
      harness: "fixture-harness",
      model: "fixture-model",
      reasoningEffort: "fixture-effort",
      sessionId: "fixture-session",
    });
  });

  test("help is layered and exact examples remain valid despite Incur rendering limitations", () => {
    const root = invoke(["--help"]);
    const reportHelp = invoke(["report", "--help"]);
    const createHelp = invoke(["cluster", "create", "--help"]);
    const ticketHelp = invoke(["cluster", "link-ticket", "--help"]);

    expect(root.exitCode).toBe(0);
    expect(root.stdout).toContain("report");
    expect(root.stdout).toContain("cluster");
    expect(reportHelp.stdout).toContain('papercuts report "Focused tests');
    expect(createHelp.stdout).toContain("--occurrence occ_1 --occurrence occ_2");
    expect(ticketHelp.stdout).toContain("--provider tracker");
    expect(ticketHelp.stdout).toContain("--ticket-id WORK-123");
  });

  test("MCP, generated skills, and unused framework integrations are refused before dispatch", () => {
    for (const args of [
      ["mcp", "add"],
      ["skills", "add"],
      ["skill", "list"],
      ["--format", "json", "completions"],
      ["--mcp", "--help"],
    ]) {
      const result = invoke(args);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toBe("");
      expect(output(result).code).toBe("UNSUPPORTED_FRAMEWORK_FEATURE");
    }
  });

  test("an unusable data home fails as a structured environment error", () => {
    const root = mkdtempSync(join(tmpdir(), "papercuts-test-"));
    const file = join(root, "not-a-directory");
    writeFileSync(file, "occupied");
    const result = invoke(["report", "A valid occurrence note."], file);

    expect(result.exitCode).toBe(3);
    expect(result.stderr).toBe("");
    expect(output(result).code).toBe("DATA_HOME_UNAVAILABLE");
  });

  test("an existing data home keeps its operator-selected permissions", () => {
    const home = mkdtempSync(join(tmpdir(), "papercuts-test-"));
    chmodSync(home, 0o750);

    report(home, "A valid occurrence note.");

    expect((statSync(home).mode & 0o777).toString(8)).toBe("750");
    expect((statSync(join(home, "papercuts.sqlite3")).mode & 0o777).toString(8)).toBe("600");
  });

  test("consumer cursor refuses stranded occurrences and advances after explicit handling", () => {
    const home = mkdtempSync(join(tmpdir(), "papercuts-test-"));
    const first = report(home, "The test wrapper hid its nested cwd; a corrected path worked.");
    const second = report(home, "Browser capability was discovered only after failed page calls.");

    const initialInbox = output(invoke(["inbox", "--consumer", "weekly-linear"], home));
    expect(initialInbox.consumer.cursor).toBe(0);
    expect(initialInbox.targetCursor).toBe(2);
    expect(initialInbox.occurrences.map((item: { id: string }) => item.id)).toEqual([
      first.id,
      second.id,
    ]);

    const created = output(
      invoke(
        [
          "cluster",
          "create",
          "--title",
          "Workspace test commands hide their effective cwd",
          "--occurrence",
          first.id,
        ],
        home,
      ),
    );
    const clusterId = created.cluster.id as string;

    const stranded = invoke(
      ["consumer", "commit", "--consumer", "weekly-linear", "--cursor", "2"],
      home,
    );
    expect(stranded.exitCode).toBe(1);
    expect(output(stranded).code).toBe("CURSOR_WOULD_STRAND");
    expect(output(stranded).message).toContain(second.id);

    const deferred = output(
      invoke(
        [
          "occurrence",
          "defer",
          "--id",
          second.id,
          "--reason",
          "Needs another independent signal",
        ],
        home,
      ),
    );
    expect(deferred.changed).toEqual([second.id]);

    const repeatedDefer = output(
      invoke(
        [
          "occurrence",
          "defer",
          "--id",
          second.id,
          "--reason",
          "Needs another independent signal",
        ],
        home,
      ),
    );
    expect(repeatedDefer.unchanged).toEqual([second.id]);

    const committed = output(
      invoke(["consumer", "commit", "--consumer", "weekly-linear", "--cursor", "2"], home),
    );
    expect(committed.changed).toBe(true);
    expect(committed.cursor).toBe(2);

    const afterCommit = output(invoke(["inbox", "--consumer", "weekly-linear"], home));
    expect(afterCommit.occurrences).toEqual([]);
    expect(afterCommit.deferred.map((item: { id: string }) => item.id)).toEqual([second.id]);

    const clusteredDeferred = output(
      invoke(["cluster", "add", "--id", clusterId, "--occurrence", second.id], home),
    );
    expect(clusteredDeferred.added).toEqual([second.id]);
    const resolvedInbox = output(invoke(["inbox", "--consumer", "weekly-linear"], home));
    expect(resolvedInbox.deferred).toEqual([]);

    const noProgress = output(
      invoke(["consumer", "commit", "--consumer", "weekly-linear", "--cursor", "2"], home),
    );
    expect(noProgress.changed).toBe(false);
  });

  test("cluster removal cannot invalidate a committed consumer cursor", () => {
    const home = mkdtempSync(join(tmpdir(), "papercuts-test-"));
    const occurrence = report(home, "A hidden cwd forced a corrected test path.");
    const clusterId = output(
      invoke(
        ["cluster", "create", "--title", "Hidden working directory", "--occurrence", occurrence.id],
        home,
      ),
    ).cluster.id as string;

    const beforeCommit = output(
      invoke(["cluster", "remove", "--id", clusterId, "--occurrence", occurrence.id], home),
    );
    expect(beforeCommit.removed).toEqual([occurrence.id]);
    output(invoke(["cluster", "add", "--id", clusterId, "--occurrence", occurrence.id], home));
    output(invoke(["consumer", "commit", "--consumer", "weekly-linear", "--cursor", "1"], home));

    const afterCommit = invoke(
      ["cluster", "remove", "--id", clusterId, "--occurrence", occurrence.id],
      home,
    );
    expect(afterCommit.exitCode).toBe(1);
    expect(output(afterCommit).code).toBe("OCCURRENCE_ALREADY_CONSUMED");

    const inbox = output(invoke(["inbox", "--consumer", "weekly-linear"], home));
    expect(inbox.consumer.cursor).toBe(1);
    expect(inbox.clusters[0].occurrenceIds).toContain(occurrence.id);
  });

  test("concurrent cursor commits remain monotonic", async () => {
    const home = mkdtempSync(join(tmpdir(), "papercuts-test-"));
    const occurrences = Array.from({ length: 12 }, (_, index) =>
      report(home, `Handled concurrent occurrence ${index + 1}.`),
    );
    const deferred = invoke(
      [
        "occurrence",
        "defer",
        ...occurrences.flatMap((occurrence) => ["--id", occurrence.id]),
        "--reason",
        "Awaiting the weekly maintenance sweep",
      ],
      home,
    );
    expect(deferred.exitCode).toBe(0);

    const processes = [12, 3, 9, 6, 11, 2, 8, 5].map((cursor) =>
      Bun.spawn({
        cmd: [
          process.execPath,
          sourceCli,
          "consumer",
          "commit",
          "--consumer",
          "weekly-linear",
          "--cursor",
          String(cursor),
        ],
        cwd: projectRoot,
        env: {
          ...cleanEnvironment(),
          PAPERCUTS_HOME: home,
          PAPERCUTS_REPOSITORY: "fixture-repo",
        },
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
    const results = await Promise.all(
      processes.map(async (process) => ({
        exitCode: await process.exited,
        stdout: await new Response(process.stdout).text(),
      })),
    );
    for (const result of results) {
      expect([0, 1]).toContain(result.exitCode);
      if (result.exitCode === 1) expect(JSON.parse(result.stdout).code).toBe("CURSOR_REGRESSION");
    }

    const inbox = output(invoke(["inbox", "--consumer", "weekly-linear"], home));
    expect(inbox.consumer.cursor).toBe(12);
  });

  test("concurrent first reports share one schema initialization", async () => {
    const home = mkdtempSync(join(tmpdir(), "papercuts-test-"));
    const processes = Array.from({ length: 8 }, (_, index) =>
      Bun.spawn({
        cmd: [process.execPath, sourceCli, "report", `Concurrent first report ${index + 1}.`],
        cwd: projectRoot,
        env: {
          ...cleanEnvironment(),
          PAPERCUTS_HOME: home,
          PAPERCUTS_REPOSITORY: "fixture-repo",
        },
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
    const results = await Promise.all(
      processes.map(async (process) => ({
        exitCode: await process.exited,
        stdout: await new Response(process.stdout).text(),
      })),
    );
    for (const result of results) {
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout).occurrence.id).toStartWith("occ_");
    }

    const inbox = output(invoke(["inbox", "--consumer", "weekly-linear"], home));
    expect(inbox.targetCursor).toBe(8);
    expect(inbox.page.totals.occurrences).toBe(8);
  });

  test("inbox and cluster listing expose bounded semantic pages", () => {
    const home = mkdtempSync(join(tmpdir(), "papercuts-test-"));
    const occurrences = Array.from({ length: 6 }, (_, index) =>
      report(home, `Paginated occurrence ${index + 1}.`),
    );
    for (const occurrence of occurrences.slice(0, 3)) {
      output(
        invoke(
          ["cluster", "create", "--title", `Cluster for ${occurrence.cursor}`, "--occurrence", occurrence.id],
          home,
        ),
      );
    }
    output(
      invoke(
        [
          "occurrence",
          "defer",
          ...occurrences.slice(3).flatMap((occurrence) => ["--id", occurrence.id]),
          "--reason",
          "Awaiting another signal",
        ],
        home,
      ),
    );
    output(invoke(["consumer", "commit", "--consumer", "weekly-linear", "--cursor", "6"], home));
    const newer = Array.from({ length: 3 }, (_, index) =>
      report(home, `New paginated occurrence ${index + 1}.`),
    );

    const first = output(
      invoke(["inbox", "--consumer", "weekly-linear", "--limit", "2"], home),
    );
    expect(first.occurrences.map((item: { id: string }) => item.id)).toEqual(
      newer.slice(0, 2).map((item) => item.id),
    );
    expect(first.deferred).toHaveLength(2);
    expect(first.clusters).toHaveLength(2);
    expect(first.page).toEqual({
      offset: 0,
      limit: 2,
      nextOffset: 2,
      totals: { occurrences: 3, deferred: 3, clusters: 3 },
    });

    const second = output(
      invoke(
        ["inbox", "--consumer", "weekly-linear", "--limit", "2", "--offset", "2"],
        home,
      ),
    );
    expect(second.occurrences.map((item: { id: string }) => item.id)).toEqual([newer[2].id]);
    expect(second.deferred).toHaveLength(1);
    expect(second.clusters).toHaveLength(1);
    expect(second.page.nextOffset).toBeNull();

    const clusters = output(invoke(["cluster", "list", "--limit", "2"], home));
    expect(clusters.clusters).toHaveLength(2);
    expect(clusters.page).toEqual({ offset: 0, limit: 2, nextOffset: 2, total: 3 });

    const schema = output(invoke(["inbox", "--schema", "--format", "json"], home));
    expect(schema.options.properties.limit.default).toBe(50);
    expect(schema.options.properties.limit.maximum).toBe(200);
    expect(schema.output.properties.page.additionalProperties).toBe(false);
  });

  test("cluster membership, ticket links, and merges are idempotent and explicit", () => {
    const home = mkdtempSync(join(tmpdir(), "papercuts-test-"));
    const first = report(home, "First same-fix occurrence.");
    const second = report(home, "Second same-fix occurrence.");
    const third = report(home, "Related signal initially placed elsewhere.");

    const primary = output(
      invoke(
        ["cluster", "create", "--title", "Hidden command bounds", "--occurrence", first.id],
        home,
      ),
    ).cluster.id as string;
    const secondary = output(
      invoke(
        ["cluster", "create", "--title", "Temporary duplicate", "--occurrence", third.id],
        home,
      ),
    ).cluster.id as string;

    const added = output(
      invoke(["cluster", "add", "--id", primary, "--occurrence", second.id], home),
    );
    expect(added.added).toEqual([second.id]);
    const repeatedAdd = output(
      invoke(["cluster", "add", "--id", primary, "--occurrence", second.id], home),
    );
    expect(repeatedAdd.unchanged).toEqual([second.id]);

    const merged = output(
      invoke(["cluster", "merge", "--into", primary, "--from", secondary], home),
    );
    expect(merged.merged).toEqual([secondary]);
    expect(merged.movedOccurrenceIds).toEqual([third.id]);
    const repeatedMerge = output(
      invoke(["cluster", "merge", "--into", primary, "--from", secondary], home),
    );
    expect(repeatedMerge.unchanged).toEqual([secondary]);

    const ticketArgs = [
      "cluster",
      "link-ticket",
      "--id",
      primary,
      "--provider",
      "linear",
      "--ticket-id",
      "DEV-123",
      "--url",
      "https://linear.app/example/issue/DEV-123",
    ];
    expect(output(invoke(ticketArgs, home)).changed).toBe(true);
    expect(output(invoke(ticketArgs, home)).changed).toBe(false);

    const clusteredDisposition = invoke(
      [
        "occurrence",
        "dismiss",
        "--id",
        first.id,
        "--reason",
        "Would silently remove cluster membership",
      ],
      home,
    );
    expect(clusteredDisposition.exitCode).toBe(1);
    expect(output(clusteredDisposition).code).toBe("OCCURRENCE_ALREADY_CLUSTERED");
  });

  test("ticket links reject empty identities before persisting state", () => {
    const home = mkdtempSync(join(tmpdir(), "papercuts-test-"));
    const occurrence = report(home, "A browser capability was discoverable only after failure.");
    const clusterId = output(
      invoke(
        ["cluster", "create", "--title", "Browser capability preflight", "--occurrence", occurrence.id],
        home,
      ),
    ).cluster.id as string;

    for (const [provider, ticketId] of [
      ["", "LIN-1"],
      ["linear", ""],
    ]) {
      const result = invoke(
        [
          "cluster",
          "link-ticket",
          "--id",
          clusterId,
          "--provider",
          provider,
          "--ticket-id",
          ticketId,
          "--url",
          "https://linear.app/example/issue/LIN-1",
        ],
        home,
      );
      expect(result.exitCode).toBe(1);
      expect(output(result).code).toBe("VALIDATION_ERROR");
    }

    const clusters = output(invoke(["cluster", "list"], home));
    expect(clusters.clusters[0].status).toBe("open");
    expect(clusters.clusters[0].ticket).toBeNull();
  });

  test("ticket reconciliation does not manufacture occurrence progress", () => {
    const home = mkdtempSync(join(tmpdir(), "papercuts-test-"));
    const occurrence = report(home, "Browser control lacks a capability preflight.");
    const clusterId = output(
      invoke(
        ["cluster", "create", "--title", "Browser capability preflight", "--occurrence", occurrence.id],
        home,
      ),
    ).cluster.id as string;
    output(invoke(["consumer", "commit", "--consumer", "weekly-linear", "--cursor", "1"], home));

    output(
      invoke(
        [
          "cluster",
          "link-ticket",
          "--id",
          clusterId,
          "--provider",
          "linear",
          "--ticket-id",
          "LIN-77",
          "--url",
          "https://linear.app/example/issue/LIN-77",
        ],
        home,
      ),
    );

    const inbox = output(invoke(["inbox", "--consumer", "weekly-linear"], home));
    expect(inbox.consumer.cursor).toBe(1);
    expect(inbox.targetCursor).toBe(1);
    expect(inbox.occurrences).toEqual([]);
    const commit = output(
      invoke(["consumer", "commit", "--consumer", "weekly-linear", "--cursor", "1"], home),
    );
    expect(commit.changed).toBe(false);
  });

  test("maintenance instructions preserve activation, ticket, and cursor contracts", () => {
    const skill = readFileSync(
      join(projectRoot, "skills", "papercuts-maintenance", "SKILL.md"),
      "utf8",
    );
    const metadata = readFileSync(
      join(projectRoot, "skills", "papercuts-maintenance", "agents", "openai.yaml"),
      "utf8",
    );

    expect(skill).not.toContain("Use `papercuts --help`");
    expect(skill).not.toContain("Incur");
    expect(skill).not.toContain("Linear");
    expect(skill).not.toContain("Agent Infrastructure");
    expect(skill).not.toContain("weekly-linear");
    expect(skill).toContain("Papercuts-Cluster: <cluster-id>");
    expect(skill).toContain("Papercuts: <occurrence-id>");
    expect(skill).toContain("authenticated tracker capabilities already available to the agent");
    expect(skill).toContain("include that choice directly in the scheduled task instructions");
    expect(skill).toContain("Do not install or configure tracker integrations");
    expect(skill).toContain("silently substitute another tracker");
    expect(skill).toContain("Ticket and ticket-link failures do not block cursor progress");
    expect(skill).toContain("name the repository in its title or body");
    expect(skill).toContain("specific title naming the controlled surface and friction");
    expect(skill).toContain("scheduled-task prompt explicitly invokes `$papercuts-maintenance`");
    expect(skill).toContain("Reporting may be proactive; maintenance never is");
    expect(metadata).toContain("allow_implicit_invocation: false");
    expect(metadata).toContain("only when I explicitly request a maintenance review");
  });
});
