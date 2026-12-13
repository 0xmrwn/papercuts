import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

function withWorkspace(testWorkspace: (workspace: string) => void) {
  const workspace = mkdtempSync(join(tmpdir(), "papercuts-worktree-"));
  try {
    testWorkspace(workspace);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

function environment(workspace: string) {
  return {
    PATH: process.env.PATH ?? "",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(workspace, "gitconfig"),
    GIT_CEILING_DIRECTORIES: dirname(workspace),
    PAPERCUTS_HOME: join(workspace, "data"),
  };
}

function git(workspace: string, cwd: string, ...args: string[]) {
  const result = Bun.spawnSync({ cmd: ["git", ...args], cwd, env: environment(workspace) });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
}

function reportRepository(workspace: string, cwd: string, env: Record<string, string> = {}) {
  const result = Bun.spawnSync({
    cmd: [process.execPath, join(import.meta.dir, "../src/cli.ts"), "report", "Fixture note."],
    cwd,
    env: { ...environment(workspace), ...env },
  });
  expect(result.exitCode).toBe(0);
  return JSON.parse(result.stdout.toString()).occurrence.repository;
}

function addWorktree(workspace: string, primary: string, name: string) {
  const checkout = join(workspace, name);
  git(workspace, primary, "worktree", "add", "--orphan", "-b", "fixture-branch", checkout);
  const nested = join(checkout, "nested");
  mkdirSync(nested);
  return nested;
}

test("linked worktree reports use the common repository name from a nested directory", () => {
  withWorkspace((workspace) => {
    const primary = join(workspace, "widget repo");
    git(workspace, workspace, "init", "--initial-branch=main", primary);
    const nested = addWorktree(workspace, primary, "task-42");
    expect(reportRepository(workspace, nested)).toBe("widget repo");
    expect(reportRepository(workspace, primary)).toBe("widget repo");
    expect(reportRepository(workspace, nested, { PAPERCUTS_REPOSITORY: " custom " })).toBe("custom");
  });
});

test.skipIf(process.platform === "win32")("Git paths can contain newlines and trailing spaces", () => {
  withWorkspace((workspace) => {
    const name = "widget\nrepo ";
    const primary = join(workspace, name);
    git(workspace, workspace, "init", "--initial-branch=main", primary);
    const nested = addWorktree(workspace, primary, "task\n42");
    expect(reportRepository(workspace, primary)).toBe(name);
    expect(reportRepository(workspace, nested)).toBe(name);
  });
});

test("separate Git directories keep the checkout name when no primary name is available", () => {
  withWorkspace((workspace) => {
    const primary = join(workspace, "widget");
    const metadata = join(workspace, "store");
    git(workspace, workspace, "init", "--initial-branch=main", "--separate-git-dir", metadata, primary);
    expect(reportRepository(workspace, primary)).toBe("widget");
    expect(reportRepository(workspace, addWorktree(workspace, primary, "task-42"))).toBe("task-42");
  });
});

test("reports outside Git have no repository", () => {
  withWorkspace((workspace) => {
    expect(reportRepository(workspace, workspace)).toBeNull();
  });
});

test("Git is optional when reporting", () => {
  withWorkspace((workspace) => {
    expect(reportRepository(workspace, workspace, { PATH: workspace })).toBeNull();
  });
});
