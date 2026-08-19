import { z } from "zod";

/** Shape of one raw record in a bulk ingest payload. Lenient on purpose:
 *  only the fields needed to identify and store a mention are required. */
export const rawMentionSchema = z.object({
  external_id: z.string().min(1),
  source: z.string().min(1),
  title: z.string().nullish(),
  content: z.string().nullish(),
  url: z.string().min(1),
  author: z.string().nullish(),
  published_at: z.union([z.string(), z.number()]).nullish(),
  engagement: z.union([z.string(), z.number()]).nullish(),
});

export const bulkIngestSchema = z.array(z.unknown());

/** A date-only "to" bound covers that entire day (inclusive range). */
const toDateParam = z
  .string()
  .optional()
  .transform((value, ctx) => {
    if (value === undefined) return undefined;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(`${value}T23:59:59.999Z`)
      : new Date(value);
    if (Number.isNaN(date.getTime())) {
      ctx.addIssue({ code: "custom", message: "Invalid date" });
      return z.NEVER;
    }
    return date;
  });

export const searchQuerySchema = z.object({
  q: z.string().min(1).optional(),
  source: z.string().min(1).optional(),
  from: z.coerce.date().optional(),
  to: toDateParam,
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const statsQuerySchema = z.object({
  group_by: z.enum(["source", "day"]),
});

export type SearchQuery = z.infer<typeof searchQuerySchema>;
