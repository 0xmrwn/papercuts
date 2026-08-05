import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const projectRoot = join(import.meta.dir, "..");
const binary = join(projectRoot, "dist", "papercuts");
const home = mkdtempSync(join(tmpdir(), "papercuts-binary-"));

function invoke(args: string[]) {
  return Bun.spawnSync({
    cmd: [binary, ...args],
    cwd: projectRoot,
    env: { ...process.env, PAPERCUTS_HOME: home, PAPERCUTS_REPOSITORY: "smoke-repo" },
    stdout: "pipe",
    stderr: "pipe",
  });
}

const help = invoke(["--help"]);
const report = invoke(["report", "A hidden cwd forced a corrected test path."]);
const inbox = invoke(["inbox", "--consumer", "weekly-linear"]);
const schema = invoke(["report", "--schema", "--format", "json"]);
const inboxSchema = invoke(["inbox", "--schema", "--format", "json"]);
const quarantinedCommand = invoke(["mcp", "add"]);
const quarantinedFlag = invoke(["--mcp", "--help"]);

if ([help, report, inbox, schema, inboxSchema].some((result) => result.exitCode !== 0)) {
  throw new Error("Compiled binary success-path smoke test failed");
}
if (quarantinedCommand.exitCode !== 1 || quarantinedFlag.exitCode !== 1) {
  throw new Error("Compiled binary integration quarantine failed");
}

const reportData = JSON.parse(report.stdout.toString());
const inboxData = JSON.parse(inbox.stdout.toString());
const schemaData = JSON.parse(schema.stdout.toString());
const inboxSchemaData = JSON.parse(inboxSchema.stdout.toString());

console.log(
  JSON.stringify(
    {
      binaryBytes: statSync(binary).size,
      reportPersisted: reportData.occurrence.cursor === 1,
      inboxTargetCursor: inboxData.targetCursor,
      inboxBounded:
        inboxData.page.limit === 50 &&
        inboxSchemaData.options.properties.limit.maximum === 200 &&
        inboxSchemaData.output.properties.page.additionalProperties === false,
      schemaClosed: schemaData.output.additionalProperties === false,
      mcpCommandQuarantined:
        JSON.parse(quarantinedCommand.stdout.toString()).code ===
        "UNSUPPORTED_FRAMEWORK_FEATURE",
      mcpFlagQuarantined:
        JSON.parse(quarantinedFlag.stdout.toString()).code === "UNSUPPORTED_FRAMEWORK_FEATURE",
    },
    null,
    2,
  ),
);
