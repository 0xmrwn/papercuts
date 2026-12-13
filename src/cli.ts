#!/usr/bin/env bun

import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { Cli, z } from "incur";
import packageMetadata from "../package.json" with { type: "json" };
import {
  clusterCreateOutput,
  clusterDismissOutput,
  clusterListOutput,
  clusterStatusSchema,
  consumerCommitOutput,
  dispositionOutput,
  inboxOutput,
  membershipOutput,
  mergeOutput,
  reportOutput,
  ticketLinkOutput,
} from "./contracts";
import { Papercuts, PapercutsError, type ClusterStatus } from "./papercuts";
import { resolveRuntimeContext } from "./runtime-context";

const version = packageMetadata.version;
const unsupportedFrameworkCommands = new Set(["completions", "mcp", "skill", "skills"]);
const globalOptionsWithValues = new Set([
  "--filter-output",
  "--format",
  "--token-limit",
  "--token-offset",
]);

function requestedCommand(argv: string[]): string | undefined {
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--") return argv[index + 1];
    if (globalOptionsWithValues.has(argument)) {
      index += 1;
      continue;
    }
    if (argument.startsWith("-")) continue;
    return argument;
  }
}

function unsupportedFrameworkInvocation(argv: string[]): string | undefined {
  const mcpFlag = argv.find((argument) => argument === "--mcp" || argument.startsWith("--mcp="));
  if (mcpFlag) return "--mcp";
  const command = requestedCommand(argv);
  return command && unsupportedFrameworkCommands.has(command) ? command : undefined;
}

function papercutsHome(): string {
  return (
    process.env.PAPERCUTS_HOME ??
    join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "papercuts")
  );
}

function discoverRepository(): string | null {
  const configured = process.env.PAPERCUTS_REPOSITORY?.trim();
  if (configured) return configured;

  const git = Bun.which("git");
  if (!git) return null;

  const paths = revParse(git, "--show-toplevel", "--git-dir", "--git-common-dir")?.split("\n");
  if (!paths) return null;

  // rev-parse prints raw paths, so ask for each path separately if one contains a newline.
  const [root, gitDir, commonDir] =
    paths.length === 3
      ? paths
      : [
          revParse(git, "--show-toplevel"),
          revParse(git, "--git-dir"),
          revParse(git, "--git-common-dir"),
        ];
  if (gitDir && commonDir && basename(commonDir) === ".git") {
    const common = resolve(commonDir);
    if (dirname(resolve(gitDir)) === join(common, "worktrees")) return basename(dirname(common));
  }
  return root ? basename(root) : null;
}

function revParse(git: string, ...args: string[]): string | null {
  const result = Bun.spawnSync({
    cmd: [git, "rev-parse", ...args],
    cwd: process.cwd(),
    stdout: "pipe",
    stderr: "ignore",
  });
  if (result.exitCode !== 0) return null;
  const output = result.stdout.toString();
  return (process.platform === "win32" ? output.replaceAll("\r\n", "\n") : output).replace(/\n$/, "");
}

function runWithPapercuts(
  context: { error: (input: { code: string; message: string; exitCode: number }) => unknown },
  operation: (papercuts: Papercuts) => unknown,
): unknown {
  let papercuts: Papercuts | undefined;
  try {
    papercuts = new Papercuts(join(papercutsHome(), "papercuts.sqlite3"));
  } catch (error) {
    return context.error({
      code: error instanceof PapercutsError ? error.code : "DATA_HOME_UNAVAILABLE",
      message: error instanceof Error ? error.message : "Could not open the Papercuts data directory",
      exitCode: error instanceof PapercutsError ? error.exitCode : 3,
    });
  }

  try {
    return operation(papercuts);
  } catch (error) {
    if (error instanceof PapercutsError) {
      return context.error({ code: error.code, message: error.message, exitCode: error.exitCode });
    }
    const sqliteFailure = error instanceof Error && error.name === "SQLiteError";
    return context.error({
      code: sqliteFailure ? "DATABASE_UNAVAILABLE" : "INTERNAL_ERROR",
      message: error instanceof Error ? error.message : "Unexpected Papercuts failure",
      exitCode: sqliteFailure ? 3 : 5,
    });
  } finally {
    papercuts.close();
  }
}

const cluster = Cli.create("cluster", {
  description: "Group occurrences that share one controlled fix.",
})
  .command("list", {
    description: "List one bounded page of clusters and their occurrence and ticket state.",
    options: z.object({
      status: clusterStatusSchema.optional().describe("Filter by cluster status"),
      limit: z.number().int().min(1).max(200).default(50).describe("Maximum clusters per page"),
      offset: z.number().int().nonnegative().default(0).describe("Zero-based page offset"),
    }),
    output: clusterListOutput,
    examples: [
      { options: { limit: 50 }, description: "List the first bounded cluster page" },
      { options: { status: "open" }, description: "List open clusters" },
    ],
    run(context) {
      return runWithPapercuts(context, (papercuts) =>
        papercuts.listClusters(
          context.options.status ? [context.options.status as ClusterStatus] : undefined,
          context.options.limit,
          context.options.offset,
        ),
      );
    },
  })
  .command("create", {
    description: "Create one cluster with explicit occurrence members.",
    options: z.object({
      title: z.string().trim().min(1).max(160).describe("Same-fix cluster title"),
      occurrence: z.array(z.string()).min(1).describe("Occurrence ID; repeat for each member"),
    }),
    output: clusterCreateOutput,
    hint:
      'Example: papercuts cluster create --title "Workspace test commands hide their effective cwd" --occurrence occ_1 --occurrence occ_2',
    run(context) {
      return runWithPapercuts(context, (papercuts) =>
        papercuts.createCluster(context.options.title, context.options.occurrence),
      );
    },
  })
  .command("add", {
    description: "Add explicit occurrences to an existing cluster.",
    options: z.object({
      id: z.string().describe("Cluster ID"),
      occurrence: z.array(z.string()).min(1).describe("Occurrence ID; repeat for each member"),
    }),
    output: membershipOutput,
    run(context) {
      return runWithPapercuts(context, (papercuts) =>
        papercuts.addOccurrences(context.options.id, context.options.occurrence),
      );
    },
  })
  .command("remove", {
    description: "Remove explicit occurrences that no consumer has committed past.",
    options: z.object({
      id: z.string().describe("Cluster ID"),
      occurrence: z.array(z.string()).min(1).describe("Occurrence ID; repeat for each member"),
    }),
    output: membershipOutput,
    run(context) {
      return runWithPapercuts(context, (papercuts) =>
        papercuts.removeOccurrences(context.options.id, context.options.occurrence),
      );
    },
  })
  .command("merge", {
    description: "Merge unticketed source clusters into one target cluster.",
    options: z.object({
      into: z.string().describe("Target cluster ID"),
      from: z.array(z.string()).min(1).describe("Source cluster ID; repeat for each source"),
    }),
    output: mergeOutput,
    run(context) {
      return runWithPapercuts(context, (papercuts) =>
        papercuts.mergeClusters(context.options.into, context.options.from),
      );
    },
  })
  .command("dismiss", {
    description: "Dismiss a cluster while retaining its occurrences and history.",
    options: z.object({
      id: z.string().describe("Cluster ID"),
      reason: z.string().trim().min(1).max(320).describe("Concise dismissal reason"),
    }),
    output: clusterDismissOutput,
    run(context) {
      return runWithPapercuts(context, (papercuts) =>
        papercuts.dismissCluster(context.options.id, context.options.reason),
      );
    },
  })
  .command("link-ticket", {
    description: "Record the single external ticket associated with a cluster.",
    options: z.object({
      id: z.string().describe("Cluster ID"),
      provider: z.string().trim().min(1).max(64).describe("Stable ticket-provider name"),
      ticketId: z.string().trim().min(1).max(160).describe("Provider ticket ID"),
      url: z.string().trim().url().max(2048).describe("Ticket URL"),
    }),
    output: ticketLinkOutput,
    hint:
      "Example: papercuts cluster link-ticket --id clu_123 --provider tracker --ticket-id WORK-123 --url https://tracker.example/issues/WORK-123",
    run(context) {
      return runWithPapercuts(context, (papercuts) =>
        papercuts.linkTicket(context.options.id, {
          provider: context.options.provider,
          ticketId: context.options.ticketId,
          url: context.options.url,
        }),
      );
    },
  });

function dispositionCommand(kind: "dismissed" | "deferred") {
  return {
    description:
      kind === "dismissed"
        ? "Dismiss occurrences that are not actionable controlled friction."
        : "Defer occurrences whose actionability or cluster is genuinely uncertain.",
    options: z.object({
      id: z.array(z.string()).min(1).describe("Occurrence ID; repeat for each occurrence"),
      reason: z.string().trim().min(1).max(320).describe("Concise disposition reason"),
    }),
    output: dispositionOutput,
    run(context: any) {
      return runWithPapercuts(context, (papercuts) =>
        papercuts.setDisposition(kind, context.options.id, context.options.reason),
      );
    },
  };
}

const occurrence = Cli.create("occurrence", {
  description: "Assign explicit maintenance dispositions to occurrences.",
})
  .command("dismiss", dispositionCommand("dismissed"))
  .command("defer", dispositionCommand("deferred"));

const consumer = Cli.create("consumer", {
  description: "Manage durable maintenance-consumer progress.",
}).command("commit", {
  description: "Advance a consumer past occurrences that are all explicitly handled.",
  options: z.object({
    consumer: z.string().trim().min(1).describe("Stable maintenance consumer ID"),
    cursor: z.number().int().nonnegative().describe("Target cursor returned by inbox"),
  }),
  output: consumerCommitOutput,
  run(context) {
    return runWithPapercuts(context, (papercuts) =>
      papercuts.commitConsumer(context.options.consumer, context.options.cursor),
    );
  },
});

const cli = Cli.create("papercuts", {
  description: "Record and organize avoidable agent-facing friction.",
  version,
  format: "json",
  update: false,
})
  .command("report", {
    description: "Record one concise immutable occurrence, then continue working.",
    args: z.object({
      note: z
        .string()
        .trim()
        .min(1)
        .max(320)
        .describe("Attempt; controlled friction; recovery or impact"),
    }),
    output: reportOutput,
    hint:
      'Example: papercuts report "Focused tests resolved paths from a hidden nested cwd; using the nested path worked."',
    run(context) {
      return runWithPapercuts(context, (papercuts) =>
        papercuts.report(context.args.note, discoverRepository(), resolveRuntimeContext()),
      );
    },
  })
  .command("inbox", {
    description: "Read one bounded page of maintenance state for one consumer.",
    options: z.object({
      consumer: z.string().trim().min(1).describe("Stable maintenance consumer ID"),
      limit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .default(50)
        .describe("Maximum items from each inbox stream per page"),
      offset: z.number().int().nonnegative().default(0).describe("Shared inbox page offset"),
    }),
    output: inboxOutput,
    examples: [
      {
        options: { consumer: "weekly", limit: 50 },
        description: "Read the first page without advancing the consumer cursor",
      },
    ],
    hint: "Follow page.nextOffset with --offset before mutating; null means the snapshot is complete.",
    run(context) {
      return runWithPapercuts(context, (papercuts) =>
        papercuts.inbox(context.options.consumer, context.options.limit, context.options.offset),
      );
    },
  })
  .command(cluster)
  .command(occurrence)
  .command(consumer);

const argv = process.argv.slice(2);
const unsupported = unsupportedFrameworkInvocation(argv);
if (unsupported) {
  console.log(
    JSON.stringify({
      code: "UNSUPPORTED_FRAMEWORK_FEATURE",
      message: `'${unsupported}' is an Incur integration and is not part of Papercuts`,
    }),
  );
  process.exitCode = 1;
} else {
  await cli.serve();
}
