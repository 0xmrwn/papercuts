import { z } from "incur";

export const occurrenceSchema = z.object({
  id: z.string(),
  cursor: z.number().int().nonnegative(),
  note: z.string().min(1).max(320),
  repository: z.string().nullable(),
  harness: z.string().min(1).max(64).nullable(),
  model: z.string().min(1).max(160).nullable(),
  reasoningEffort: z.string().min(1).max(64).nullable(),
  sessionId: z.string().min(1).max(160).nullable(),
  createdAt: z.string(),
});

export const ticketSchema = z.object({
  provider: z.string().min(1).max(64),
  ticketId: z.string().min(1).max(160),
  url: z.string().url().max(2048),
});

export const clusterStatusSchema = z.enum(["open", "ticketed", "dismissed"]);

export const clusterSchema = z.object({
  id: z.string(),
  title: z.string().min(1).max(160),
  status: clusterStatusSchema,
  occurrenceIds: z.array(z.string()),
  ticket: ticketSchema.nullable(),
  dismissalReason: z.string().nullable(),
  mergedInto: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const handlingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("unhandled") }),
  z.object({ kind: z.literal("clustered"), clusterId: z.string() }),
  z.object({ kind: z.literal("dismissed"), reason: z.string() }),
  z.object({ kind: z.literal("deferred"), reason: z.string() }),
]);

export const reportOutput = z.object({ occurrence: occurrenceSchema });

const pageSchema = z.object({
  offset: z.number().int().nonnegative(),
  limit: z.number().int().min(1).max(200),
  nextOffset: z.number().int().nonnegative().nullable(),
});

export const inboxOutput = z.object({
  consumer: z.object({ id: z.string(), cursor: z.number().int().nonnegative() }),
  targetCursor: z.number().int().nonnegative(),
  occurrences: z.array(occurrenceSchema.extend({ handling: handlingSchema })),
  deferred: z.array(occurrenceSchema.extend({ reason: z.string() })),
  clusters: z.array(clusterSchema),
  page: pageSchema.extend({
    totals: z.object({
      occurrences: z.number().int().nonnegative(),
      deferred: z.number().int().nonnegative(),
      clusters: z.number().int().nonnegative(),
    }),
  }),
});

export const clusterListOutput = z.object({
  clusters: z.array(clusterSchema),
  page: pageSchema.extend({ total: z.number().int().nonnegative() }),
});
export const clusterCreateOutput = z.object({ cluster: clusterSchema, changed: z.literal(true) });
export const membershipOutput = z.object({
  clusterId: z.string(),
  added: z.array(z.string()).optional(),
  removed: z.array(z.string()).optional(),
  unchanged: z.array(z.string()),
});
export const mergeOutput = z.object({
  into: z.string(),
  merged: z.array(z.string()),
  unchanged: z.array(z.string()),
  movedOccurrenceIds: z.array(z.string()),
});
export const clusterDismissOutput = z.object({
  clusterId: z.string(),
  status: z.literal("dismissed"),
  changed: z.boolean(),
});
export const ticketLinkOutput = z.object({
  clusterId: z.string(),
  status: z.literal("ticketed"),
  ticket: ticketSchema,
  changed: z.boolean(),
});
export const dispositionOutput = z.object({
  disposition: z.enum(["dismissed", "deferred"]),
  changed: z.array(z.string()),
  unchanged: z.array(z.string()),
});
export const consumerCommitOutput = z.object({
  consumer: z.string(),
  previousCursor: z.number().int().nonnegative(),
  cursor: z.number().int().nonnegative(),
  changed: z.boolean(),
});
