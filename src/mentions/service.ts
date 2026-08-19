import {
  normalizeMention,
  type NormalizedMention,
} from "./normalize.js";
import { upsertMentions } from "./repository.js";
import { rawMentionSchema } from "./validation.js";

export interface IngestResult {
  received: number;
  inserted: number;
  updated: number;
  deduplicatedInBatch: number;
  rejected: { index: number; reason: string }[];
}

/** Application-side mirror of the SQL merge policy, for duplicates that
 *  share a canonical URL within one batch (ON CONFLICT cannot resolve
 *  two conflicting rows inside a single statement). */
function merge(
  first: NormalizedMention,
  next: NormalizedMention,
): NormalizedMention {
  return {
    ...first,
    engagement: Math.max(first.engagement, next.engagement),
    publishedAt:
      first.publishedAt && next.publishedAt
        ? new Date(
            Math.min(first.publishedAt.getTime(), next.publishedAt.getTime()),
          )
        : (first.publishedAt ?? next.publishedAt),
    title: first.title ?? next.title,
    author: first.author ?? next.author,
  };
}

export async function ingestMentions(records: unknown[]): Promise<IngestResult> {
  const rejected: IngestResult["rejected"] = [];
  const byUrl = new Map<string, NormalizedMention>();
  let deduplicatedInBatch = 0;

  records.forEach((record, index) => {
    const parsed = rawMentionSchema.safeParse(record);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      rejected.push({
        index,
        reason: issue ? `${issue.path.join(".")}: ${issue.message}` : "invalid",
      });
      return;
    }
    let normalized: NormalizedMention;
    try {
      normalized = normalizeMention(parsed.data);
    } catch {
      rejected.push({ index, reason: `url: not a valid URL` });
      return;
    }
    const existing = byUrl.get(normalized.urlCanonical);
    if (existing) {
      byUrl.set(normalized.urlCanonical, merge(existing, normalized));
      deduplicatedInBatch++;
    } else {
      byUrl.set(normalized.urlCanonical, normalized);
    }
  });

  const { inserted, updated } = await upsertMentions([...byUrl.values()]);
  return {
    received: records.length,
    inserted,
    updated,
    deduplicatedInBatch,
    rejected,
  };
}
