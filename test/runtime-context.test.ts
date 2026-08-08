import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Papercuts } from "../src/papercuts";
import { resolveRuntimeContext } from "../src/runtime-context";

function fixtureHome(): string {
  return mkdtempSync(join(tmpdir(), "papercuts-runtime-"));
}

function writeFixture(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

function jsonLines(records: unknown[]): string {
  return `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
}

describe("runtime attribution", () => {
  test("Codex resolves the latest turn model from the matching thread transcript", () => {
    const home = fixtureHome();
    const sessionId = "01900000-0000-7000-8000-000000000001";
    writeFixture(
      join(home, ".codex", "sessions", "2026", "08", "08", `rollout-now-${sessionId}.jsonl`),
      jsonLines([
        { type: "session_meta", payload: { originator: "Codex Desktop" } },
        { type: "turn_context", payload: { model: "gpt-5.5", effort: "high" } },
        { type: "turn_context", payload: { model: "gpt-5.6-sol", effort: "xhigh" } },
      ]),
    );

    expect(
      resolveRuntimeContext({ env: { CODEX_THREAD_ID: sessionId }, homeDirectory: home }),
    ).toEqual({
      harness: "codex",
      model: "gpt-5.6-sol",
      reasoningEffort: "xhigh",
      sessionId,
    });
  });

  test("Claude CLI resolves its latest assistant model and wins over inherited Codex markers", () => {
    const home = fixtureHome();
    const sessionId = "00000000-0000-4000-8000-000000000002";
    writeFixture(
      join(home, ".claude", "projects", "-fixture", `${sessionId}.jsonl`),
      jsonLines([
        {
          type: "assistant",
          sessionId,
          effort: "high",
          message: { model: "claude-sonnet-4-6" },
        },
        { type: "assistant", sessionId: "another-session", message: { model: "wrong-model" } },
        {
          type: "assistant",
          sessionId,
          effort: "xhigh",
          message: { model: "claude-opus-4-8" },
        },
      ]),
    );

    expect(
      resolveRuntimeContext({
        env: {
          CLAUDECODE: "1",
          CLAUDE_CODE_ENTRYPOINT: "sdk-cli",
          CLAUDE_CODE_SESSION_ID: sessionId,
          CODEX_THREAD_ID: "inherited-codex-thread",
        },
        homeDirectory: home,
      }),
    ).toEqual({
      harness: "claude-code",
      model: "claude-opus-4-8",
      reasoningEffort: "xhigh",
      sessionId,
    });
  });

  test("Claude Code inside Desktop is distinct from the Cowork mode", () => {
    const home = fixtureHome();
    const codeSession = "11111111-1111-4111-8111-111111111111";
    writeFixture(
      join(home, ".claude", "projects", "-fixture", `${codeSession}.jsonl`),
      jsonLines([
        {
          type: "assistant",
          sessionId: codeSession,
          effort: "medium",
          message: { model: "claude-sonnet-4-6" },
        },
      ]),
    );
    expect(
      resolveRuntimeContext({
        env: {
          CLAUDECODE: "1",
          CLAUDE_CODE_ENTRYPOINT: "claude-desktop",
          CLAUDE_CODE_SESSION_ID: codeSession,
        },
        homeDirectory: home,
      }),
    ).toEqual({
      harness: "claude-code-desktop",
      model: "claude-sonnet-4-6",
      reasoningEffort: "medium",
      sessionId: codeSession,
    });

    const coworkSession = "22222222-2222-4222-8222-222222222222";
    const metadata = join(
      home,
      "Library",
      "Application Support",
      "Claude",
      "local-agent-mode-sessions",
      "org",
      "account",
      "local_fixture.json",
    );
    writeFixture(
      metadata,
      JSON.stringify({ cliSessionId: coworkSession, model: "claude-opus-4-6" }),
    );
    writeFixture(
      join(dirname(metadata), "local_fixture", "audit.jsonl"),
      jsonLines([
        {
          type: "assistant",
          session_id: coworkSession,
          message: { model: "claude-opus-4-8" },
        },
      ]),
    );

    expect(
      resolveRuntimeContext({
        env: {
          CLAUDECODE: "1",
          CLAUDE_CODE_ENTRYPOINT: "local-agent",
          CLAUDE_CODE_EFFORT_LEVEL: "high",
          CLAUDE_CODE_IS_COWORK: "1",
          CLAUDE_CODE_SESSION_ID: coworkSession,
        },
        homeDirectory: home,
      }),
    ).toEqual({
      harness: "claude-cowork",
      model: "claude-opus-4-8",
      reasoningEffort: "high",
      sessionId: coworkSession,
    });

    expect(
      resolveRuntimeContext({
        env: {
          CLAUDECODE: "1",
          CLAUDE_CODE_ENTRYPOINT: "local-agent",
          CLAUDE_CODE_IS_COWORK: "1",
          CLAUDE_CODE_SESSION_ID: coworkSession,
        },
        homeDirectory: home,
      }),
    ).toMatchObject({ harness: "claude-cowork", reasoningEffort: null });
  });

  test("Claude child sessions retain identity but do not borrow the parent model", () => {
    const home = fixtureHome();
    const sessionId = "33333333-3333-4333-8333-333333333333";
    writeFixture(
      join(home, ".claude", "projects", "-fixture", `${sessionId}.jsonl`),
      jsonLines([
        { type: "assistant", sessionId, effort: "max", message: { model: "parent-model" } },
      ]),
    );

    expect(
      resolveRuntimeContext({
        env: {
          CLAUDECODE: "1",
          CLAUDE_CODE_CHILD_SESSION: "1",
          CLAUDE_CODE_SESSION_ID: sessionId,
        },
        homeDirectory: home,
      }),
    ).toEqual({ harness: "claude-code", model: null, reasoningEffort: null, sessionId });
  });

  test("explicit fields override detection and malformed state fails open", () => {
    const home = fixtureHome();
    expect(
      resolveRuntimeContext({
        env: {
          CODEX_THREAD_ID: "missing-transcript",
          PAPERCUTS_HARNESS: "operator-harness",
          PAPERCUTS_MODEL: "operator-model",
          PAPERCUTS_REASONING_EFFORT: "operator-effort",
          PAPERCUTS_SESSION_ID: "operator-session",
        },
        homeDirectory: home,
      }),
    ).toEqual({
      harness: "operator-harness",
      model: "operator-model",
      reasoningEffort: "operator-effort",
      sessionId: "operator-session",
    });

    expect(
      resolveRuntimeContext({
        env: { CODEX_THREAD_ID: "../../unsafe", PAPERCUTS_MODEL: "\u0000invalid" },
        homeDirectory: home,
      }),
    ).toEqual({ harness: "codex", model: null, reasoningEffort: null, sessionId: null });
  });

  test("schema v1 migrates transactionally and leaves historical attribution unknown", () => {
    const home = fixtureHome();
    const databasePath = join(home, "papercuts.sqlite3");
    const legacy = new Database(databasePath, { create: true, strict: true });
    legacy.run(`
      CREATE TABLE occurrences (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 320),
        repository TEXT,
        created_at TEXT NOT NULL
      ) STRICT
    `);
    legacy
      .prepare(
        "INSERT INTO occurrences (id, note, repository, created_at) VALUES (?, ?, ?, ?)",
      )
      .run("occ_legacy", "Legacy controlled friction.", "fixture-repo", "2026-08-01T00:00:00Z");
    legacy.run("PRAGMA user_version = 1");
    legacy.close();

    const papercuts = new Papercuts(databasePath);
    const created = papercuts.report("New attributed friction.", "fixture-repo", {
      harness: "codex",
      model: "gpt-5.6-sol",
      reasoningEffort: "xhigh",
      sessionId: "new-session",
    }).occurrence;
    papercuts.close();

    expect(created).toMatchObject({
      harness: "codex",
      model: "gpt-5.6-sol",
      reasoningEffort: "xhigh",
      sessionId: "new-session",
    });
    const migrated = new Database(databasePath, { strict: true });
    expect(
      migrated
        .query<
          {
            harness: string | null;
            model: string | null;
            reasoning_effort: string | null;
            session_id: string | null;
          },
          []
        >(
          "SELECT harness, model, reasoning_effort, session_id FROM occurrences WHERE id = 'occ_legacy'",
        )
        .get(),
    ).toEqual({ harness: null, model: null, reasoning_effort: null, session_id: null });
    expect(
      migrated.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version,
    ).toBe(3);
    migrated.close();
  });

  test("schema v2 adds reasoning effort without rewriting existing attribution", () => {
    const home = fixtureHome();
    const databasePath = join(home, "papercuts.sqlite3");
    const versionTwo = new Database(databasePath, { create: true, strict: true });
    versionTwo.run(`
      CREATE TABLE occurrences (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 320),
        repository TEXT,
        created_at TEXT NOT NULL,
        harness TEXT,
        model TEXT,
        session_id TEXT
      ) STRICT
    `);
    versionTwo
      .prepare(
        `INSERT INTO occurrences
         (id, note, repository, created_at, harness, model, session_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "occ_v2",
        "Version two controlled friction.",
        "fixture-repo",
        "2026-08-08T00:00:00Z",
        "codex",
        "gpt-5.6-sol",
        "fixture-session",
      );
    versionTwo.run("PRAGMA user_version = 2");
    versionTwo.close();

    const papercuts = new Papercuts(databasePath);
    papercuts.close();

    const migrated = new Database(databasePath, { strict: true });
    expect(
      migrated
        .query<
          {
            harness: string;
            model: string;
            reasoning_effort: string | null;
            session_id: string;
          },
          []
        >(
          "SELECT harness, model, reasoning_effort, session_id FROM occurrences WHERE id = 'occ_v2'",
        )
        .get(),
    ).toEqual({
      harness: "codex",
      model: "gpt-5.6-sol",
      reasoning_effort: null,
      session_id: "fixture-session",
    });
    expect(
      migrated.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version,
    ).toBe(3);
    migrated.close();
  });
});
