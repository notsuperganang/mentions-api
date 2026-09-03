/**
 * Pure normalisation functions for raw ingested mentions.
 * Every assumption here (timezone defaults, day-first dates, engagement
 * fallback) is documented in the README.
 */
import sanitizeHtml from "sanitize-html";

export interface RawMention {
  external_id: string;
  source: string;
  title?: string | null | undefined;
  content?: string | null | undefined;
  url: string;
  author?: string | null | undefined;
  published_at?: string | number | null | undefined;
  engagement?: string | number | null | undefined;
}

export interface NormalizedMention {
  externalId: string;
  source: string;
  sourceRaw: string;
  title: string | null;
  content: string;
  contentRaw: string;
  url: string;
  urlCanonical: string;
  author: string | null;
  publishedAt: Date | null;
  engagement: number;
}

/** Canonical source names, keyed by lowercased alphanumeric-only form. */
const SOURCE_ALIASES: Record<string, string> = {
  thestar: "The Star",
  newstraitstimes: "New Straits Times",
  nst: "New Straits Times",
  malaysiakini: "Malaysiakini",
  twitter: "Twitter",
  facebook: "Facebook",
  instagram: "Instagram",
};

export function normalizeSource(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  const key = trimmed.toLowerCase().replace(/[^a-z0-9]/g, "");
  return SOURCE_ALIASES[key] ?? trimmed;
}

const ISO_LIKE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?/; //"2026-08-10T08:15:00Z" (pakai T) DAN "2026-08-10 08:20:00" (pakai spasi)
const HAS_TZ = /(Z|[+-]\d{2}:?\d{2})$/; //Make sure to check if the string has a timezone offset or Zulu time indicator at the end
const DMY = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/; //"D/M/YYYY" atau "DD/MM/YYYY"

/**
 * Accepts every date shape seen in real ingestion output:
 * ISO 8601 (Z or ±offset), "YYYY-MM-DD HH:mm:ss" (assumed UTC),
 * unix epoch seconds, and "DD/MM/YYYY" (day-first, midnight UTC).
 * Anything else, including null, becomes null rather than a guess.
 */
export function parsePublishedAt(
  value: string | number | null | undefined,
): Date | null {
  if (value == null) return null;

  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    return new Date(value * 1000);
  }

  const s = value.trim();
  if (s === "") return null;

  if (ISO_LIKE.test(s)) {
    const iso = s.replace(" ", "T") + (HAS_TZ.test(s) ? "" : "Z");
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const dmy = s.match(DMY);
  if (dmy) {
    const [, day, month, year] = dmy;
    const d = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    // Reject rollovers like 32/01/2026 -> Feb 1.
    return d.getUTCDate() === Number(day) &&
      d.getUTCMonth() === Number(month) - 1
      ? d
      : null;
  }

  return null;
}

/** "1,204" -> 1204; anything non-numeric or negative -> 0. */
export function parseEngagement(
  value: string | number | null | undefined,
): number {
  if (value == null) return 0;
  const n =
    typeof value === "number"
      ? value
      : Number(value.trim().replace(/[,\s]/g, ""));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.trunc(n);
}

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&[a-z]+;/gi, (entity) => ENTITIES[entity.toLowerCase()] ?? entity);
}

/**
 * HTML to plain text: tags removed, script/style contents dropped,
 * entities decoded, whitespace collapsed. The space inserted before each
 * tag keeps words from adjacent elements from running together.
 */
export function stripHtml(html: string): string {
  const text = sanitizeHtml(html.replace(/</g, " <"), {
    allowedTags: [],
    allowedAttributes: {},
  });
  return decodeEntities(text).replace(/\s+/g, " ").trim();
}

const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|ref$)/;

/**
 * Duplicate-detection key: https-normalised, lowercased host without
 * "www.", tracking params removed, remaining params sorted, no hash,
 * no trailing slash. Throws on unparseable URLs.
 */
export function canonicalizeUrl(raw: string): string {
  const url = new URL(raw.trim());
  url.protocol = "https:";
  url.hash = "";
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMS.test(key.toLowerCase())) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url.toString();
}

function emptyToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** Throws (invalid URL) for records that cannot form a duplicate key. */
export function normalizeMention(raw: RawMention): NormalizedMention {
  return {
    externalId: raw.external_id.trim(),
    source: normalizeSource(raw.source),
    sourceRaw: raw.source,
    title: emptyToNull(raw.title),
    content: stripHtml(raw.content ?? ""),
    contentRaw: raw.content ?? "",
    url: raw.url.trim(),
    urlCanonical: canonicalizeUrl(raw.url),
    author: emptyToNull(raw.author),
    publishedAt: parsePublishedAt(raw.published_at),
    engagement: parseEngagement(raw.engagement),
  };
}
