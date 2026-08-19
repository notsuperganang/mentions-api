import { describe, expect, it } from "vitest";
import {
  canonicalizeUrl,
  normalizeMention,
  normalizeSource,
  parseEngagement,
  parsePublishedAt,
  stripHtml,
} from "../src/mentions/normalize.js";

describe("parsePublishedAt", () => {
  it("parses ISO 8601 with Z", () => {
    expect(parsePublishedAt("2026-08-10T08:15:00Z")?.toISOString()).toBe(
      "2026-08-10T08:15:00.000Z",
    );
  });

  it("parses ISO 8601 with +08:00 offset", () => {
    expect(parsePublishedAt("2026-08-11T14:02:33+08:00")?.toISOString()).toBe(
      "2026-08-11T06:02:33.000Z",
    );
  });

  it("assumes UTC for 'YYYY-MM-DD HH:mm:ss' without timezone", () => {
    expect(parsePublishedAt("2026-08-10 08:20:00")?.toISOString()).toBe(
      "2026-08-10T08:20:00.000Z",
    );
  });

  it("parses unix epoch seconds", () => {
    expect(parsePublishedAt(1786435200)?.toISOString()).toBe(
      new Date(1786435200 * 1000).toISOString(),
    );
  });

  it("parses DD/MM/YYYY as day-first, midnight UTC", () => {
    expect(parsePublishedAt("11/08/2026")?.toISOString()).toBe(
      "2026-08-11T00:00:00.000Z",
    );
  });

  it("returns null for null, empty, and garbage", () => {
    expect(parsePublishedAt(null)).toBeNull();
    expect(parsePublishedAt(undefined)).toBeNull();
    expect(parsePublishedAt("")).toBeNull();
    expect(parsePublishedAt("not a date")).toBeNull();
    expect(parsePublishedAt("32/01/2026")).toBeNull();
  });
});

describe("parseEngagement", () => {
  it("passes plain numbers through as integers", () => {
    expect(parseEngagement(412)).toBe(412);
  });

  it("parses comma-grouped strings", () => {
    expect(parseEngagement("1,204")).toBe(1204);
    expect(parseEngagement("3,402")).toBe(3402);
  });

  it("falls back to 0 for null, garbage and negatives", () => {
    expect(parseEngagement(null)).toBe(0);
    expect(parseEngagement("n/a")).toBe(0);
    expect(parseEngagement(-5)).toBe(0);
  });
});

describe("normalizeSource", () => {
  it("maps aliases to canonical names", () => {
    expect(normalizeSource("The Star")).toBe("The Star");
    expect(normalizeSource("thestar")).toBe("The Star");
    expect(normalizeSource("TWITTER")).toBe("Twitter");
    expect(normalizeSource("malaysiakini ")).toBe("Malaysiakini");
    expect(normalizeSource("New Straits Times")).toBe("New Straits Times");
  });

  it("keeps unknown sources trimmed but otherwise intact", () => {
    expect(normalizeSource("  Some  New Blog ")).toBe("Some New Blog");
  });
});

describe("stripHtml", () => {
  it("strips tags and decodes entities", () => {
    expect(
      stripHtml(
        "<p>The ringgit opened higher against the greenback on Monday, buoyed by&nbsp;improved sentiment.</p>",
      ),
    ).toBe(
      "The ringgit opened higher against the greenback on Monday, buoyed by improved sentiment.",
    );
    expect(stripHtml('<p>citing &quot;balanced&quot; risks</p>')).toBe(
      'citing "balanced" risks',
    );
  });

  it("removes script tags including their contents", () => {
    expect(
      stripHtml("<p>Several roads were impassable.</p><script>alert(1)</script>"),
    ).toBe("Several roads were impassable.");
  });

  it("keeps plain text and emoji untouched", () => {
    expect(stripHtml("MRT3 at 40%?? believe it when I see it 😂 #KLtraffic")).toBe(
      "MRT3 at 40%?? believe it when I see it 😂 #KLtraffic",
    );
  });

  it("keeps a word boundary between adjacent elements", () => {
    expect(stripHtml("<p>first</p><p>second</p>")).toBe("first second");
  });
});

describe("canonicalizeUrl", () => {
  it("normalises scheme, host case and www", () => {
    expect(canonicalizeUrl("http://WWW.TheStar.com.my/business/a")).toBe(
      "https://thestar.com.my/business/a",
    );
  });

  it("drops tracking params, hash and trailing slash; sorts the rest", () => {
    expect(
      canonicalizeUrl("https://example.com/story/?utm_source=x&b=2&a=1#top"),
    ).toBe("https://example.com/story?a=1&b=2");
  });

  it("throws on unparseable URLs", () => {
    expect(() => canonicalizeUrl("not a url")).toThrow();
  });
});

describe("normalizeMention", () => {
  it("normalises a full messy record", () => {
    const normalized = normalizeMention({
      external_id: "fb_772341",
      source: "Facebook",
      title: "",
      content: "OPR kekal 2.75%",
      url: "https://facebook.com/finmy/posts/772341",
      author: "Finance MY",
      published_at: "2026-08-12T23:45:10+08:00",
      engagement: "3,402",
    });
    expect(normalized.title).toBeNull();
    expect(normalized.engagement).toBe(3402);
    expect(normalized.publishedAt?.toISOString()).toBe(
      "2026-08-12T15:45:10.000Z",
    );
    expect(normalized.urlCanonical).toBe(
      "https://facebook.com/finmy/posts/772341",
    );
  });
});
