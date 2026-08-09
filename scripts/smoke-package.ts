import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const projectRoot = join(import.meta.dir, "..");
const sandbox = mkdtempSync(join(tmpdir(), "papercuts-package-"));
const bunHome = join(sandbox, "bun");
const dataHome = join(sandbox, "data");
const suppliedTarball = process.env.PAPERCUTS_TARBALL?.trim();
const tarball = suppliedTarball ? resolve(suppliedTarball) : join(sandbox, "papercuts.tgz");

function run(label: string, command: string[], options: { cwd?: string; env?: Bun.Env } = {}) {
  const result = Bun.spawnSync({
    cmd: command,
    cwd: options.cwd ?? projectRoot,
    env: options.env ?? process.env,
    stdout: "pipe",
    stderr: "pipe",
  });

  if (result.exitCode !== 0) {
    const stdout = result.stdout.toString().trim();
    const stderr = result.stderr.toString().trim();
    throw new Error(`${label} failed\n${stderr || stdout}`);
  }

  return result.stdout.toString();
}

try {
  if (!suppliedTarball) {
    run("package pack", [
      "bun",
      "pm",
      "pack",
      "--filename",
      tarball,
      "--quiet",
    ]);
  }
  if (!existsSync(tarball)) throw new Error(`Package tarball does not exist: ${tarball}`);

  const entries = run("package listing", ["tar", "-tzf", tarball])
    .split("\n")
    .filter(Boolean);
  const requiredEntries = [
    "package/package.json",
    "package/README.md",
    "package/LICENSE",
    "package/src/cli.ts",
    "package/src/contracts.ts",
    "package/src/papercuts.ts",
    "package/src/runtime-context.ts",
    "package/skills/papercuts-maintenance/SKILL.md",
    "package/skills/papercuts-maintenance/agents/openai.yaml",
  ];
  const forbiddenEntries = [
    "package/CONTEXT.md",
    "package/bun.lock",
    "package/dist/",
    "package/docs/",
    "package/scripts/",
    "package/test/",
  ];

  for (const entry of requiredEntries) {
    if (!entries.includes(entry)) throw new Error(`Package is missing ${entry}`);
  }
  for (const entry of forbiddenEntries) {
    if (entries.some((candidate) => candidate === entry || candidate.startsWith(entry))) {
      throw new Error(`Package unexpectedly contains ${entry}`);
    }
  }

  const isolatedEnvironment = { ...process.env, BUN_INSTALL: bunHome };
  run("package installation", ["bun", "install", "--global", tarball], {
    cwd: sandbox,
    env: isolatedEnvironment,
  });

  const executable = join(bunHome, "bin", "papercuts");
  if (!existsSync(executable)) throw new Error("Installed package did not expose papercuts");

  const version = run("installed version", [executable, "--version"], {
    cwd: sandbox,
    env: isolatedEnvironment,
  }).trim();
  const packageMetadata = JSON.parse(readFileSync(join(projectRoot, "package.json"), "utf8"));
  if (version !== packageMetadata.version) {
    throw new Error(`Installed version ${version} does not match package ${packageMetadata.version}`);
  }

  const bunxVersion = run(
    "bunx package execution",
    ["bunx", "--package", tarball, "papercuts", "--version"],
    { cwd: sandbox, env: isolatedEnvironment },
  ).trim();
  if (bunxVersion !== packageMetadata.version) {
    throw new Error(`bunx version ${bunxVersion} does not match package ${packageMetadata.version}`);
  }

  const report = JSON.parse(
    run("installed report", [executable, "report", "A package smoke test exercised the installed CLI."], {
      cwd: sandbox,
      env: { ...isolatedEnvironment, PAPERCUTS_HOME: dataHome, PAPERCUTS_REPOSITORY: "package-smoke" },
    }),
  );
  if (report.occurrence.cursor !== 1) throw new Error("Installed package did not persist a report");

  const installedSkill = join(
    bunHome,
    "install",
    "global",
    "node_modules",
    "papercuts",
    "skills",
    "papercuts-maintenance",
    "SKILL.md",
  );
  if (!existsSync(installedSkill)) throw new Error("Installed package did not include the maintenance skill");

  console.log(
    JSON.stringify(
      {
        packageFiles: entries.length,
        installedVersion: version,
        bunxVersion,
        reportPersisted: true,
        maintenanceSkillIncluded: true,
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
