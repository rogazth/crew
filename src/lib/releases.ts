import { notesOf, type PublishedRelease, type ReleaseList } from "./update.ts";

/** Read by main, by the page's host for a phone (scripts/phone-host.mjs) and by the window in development: free of DOM, Electron and Node, and with
 *  its imports as Node takes them. */

export const REPO_URL = "https://github.com/rogazth/crew";
export const RELEASES_URL = `${REPO_URL}/releases`;
const RELEASES_API = "https://api.github.com/repos/rogazth/crew/releases?per_page=12";
const RELEASES_TTL = 30 * 60 * 1000;

export function parseReleases(value: unknown): PublishedRelease[] {
  if (!Array.isArray(value)) return [];
  const list: PublishedRelease[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const { tag_name, published_at, html_url, body, draft, prerelease } = item as Record<string, unknown>;
    if (draft === true || prerelease === true) continue;
    if (typeof tag_name !== "string" || typeof published_at !== "string" || typeof html_url !== "string") continue;
    if (!html_url.startsWith(`${RELEASES_URL}/`)) continue;
    list.push({
      version: tag_name.replace(/^v/, ""),
      date: published_at,
      url: html_url,
      notes: notesOf(typeof body === "string" ? body : ""),
    });
  }
  return list;
}

/** What was kept of an earlier read. */
export function parseStored(text: string): PublishedRelease[] {
  try {
    const value: unknown = JSON.parse(text);
    if (!Array.isArray(value)) return [];
    return value.filter(
      (item): item is PublishedRelease =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as PublishedRelease).version === "string" &&
        typeof (item as PublishedRelease).date === "string" &&
        typeof (item as PublishedRelease).url === "string" &&
        Array.isArray((item as PublishedRelease).notes),
    );
  } catch {
    return [];
  }
}

/** `kept`: where the last ones stay between runs, if anywhere. */
type Kept = { read(): Promise<string>; write(text: string): Promise<void> };

/** Asks GitHub for the published releases, every half an hour at most. Where it does not answer, the last ones it gave. */
export function releaseReader(kept?: Kept, ask: typeof fetch = (...request) => fetch(...request)): () => Promise<ReleaseList> {
  let memory: { at: number; releases: PublishedRelease[] } | null = null;
  return async () => {
    if (memory && Date.now() - memory.at < RELEASES_TTL) return { releases: memory.releases, stale: false };
    try {
      const response = await ask(RELEASES_API, {
        headers: { accept: "application/vnd.github+json" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`${RELEASES_API} answered ${response.status}`);
      const releases = parseReleases(await response.json());
      memory = { at: Date.now(), releases };
      await kept?.write(JSON.stringify(releases)).catch(() => {});
      return { releases, stale: false };
    } catch {
      return { releases: memory?.releases ?? parseStored((await kept?.read().catch(() => "")) ?? ""), stale: true };
    }
  };
}
