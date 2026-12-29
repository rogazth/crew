import { describe, expect, it, vi } from "vitest";
import { parseReleases, releaseReader, RELEASES_URL } from "./releases";

const row = (version: string, more: object = {}) => ({ tag_name: `v${version}`, published_at: "2026-12-18T10:00:00Z", html_url: `${RELEASES_URL}/tag/v${version}`, body: "- fix: keep the tab", ...more });
const answer = (body: unknown, ok = true) => vi.fn(async () => ({ ok, status: ok ? 200 : 403, json: async () => body }) as Response);

describe("the published releases", () => {
  it("takes the ones that are out, with their notes", () => {
    expect(parseReleases([row("0.13.1"), row("0.14.0", { draft: true }), row("0.14.1", { prerelease: true }), row("9", { html_url: "https://evil.example/" }), { tag_name: 3 }, null])).toEqual([
      { version: "0.13.1", date: "2026-12-18T10:00:00Z", url: `${RELEASES_URL}/tag/v0.13.1`, notes: [{ kind: "fixed", text: "Keep the tab" }] },
    ]);
    expect(parseReleases({ message: "rate limited" })).toEqual([]);
  });

  it("asks once in a while, and keeps what came", async () => {
    const ask = answer([row("0.13.1")]);
    const write = vi.fn(async () => {});
    const read = releaseReader({ read: async () => "", write }, ask);
    expect((await read()).releases).toHaveLength(1);
    expect((await read()).stale).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("gives the kept ones when GitHub does not answer, and none when there are none", async () => {
    const kept = JSON.stringify(parseReleases([row("0.13.0")]));
    const without = answer(null, false);
    expect(await releaseReader({ read: async () => kept, write: async () => {} }, without)()).toMatchObject({ releases: [{ version: "0.13.0" }], stale: true });
    expect(await releaseReader({ read: async () => "{", write: async () => {} }, without)()).toEqual({ releases: [], stale: true });
    expect(await releaseReader(undefined, without)()).toEqual({ releases: [], stale: true });
  });
});
