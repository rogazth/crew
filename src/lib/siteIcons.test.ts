import { afterEach, beforeEach, expect, test, vi } from "vitest";

const DAY = 86_400_000;
const INK = { light: "data:image/png;base64,bGlnaHQ=", dark: "data:image/png;base64,ZGFyaw==" };
const icon = vi.fn<(origin: string) => Promise<string | null | undefined>>();
const kept = new Map<string, string>();

/** The window opened anew, with what was written down. */
async function opened() {
  vi.resetModules();
  return import("./siteIcons");
}
const settled = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  kept.clear();
  icon.mockReset().mockResolvedValue(null);
  vi.stubGlobal("window", { crewHost: { links: { icon } } });
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
});
afterEach(() => vi.unstubAllGlobals());
const write = (...all: unknown[]) => kept.set("crew:site-icons", JSON.stringify(all));

test("a site is asked for once, by its origin", async () => {
  const { wantIcon } = await opened();
  wantIcon("https://site.com/secret?token=1#a");
  wantIcon("https://site.com/other");
  await settled();
  wantIcon("https://site.com/");
  expect(icon.mock.calls).toEqual([["https://site.com"]]);
});

test("nothing near is asked for, nor what is no address of the web", async () => {
  const { wantIcon } = await opened();
  for (const url of ["http://localhost/", "http://localhost:1421/", "http://127.0.0.1/", "http://192.168.1.1/", "http://box.local/", "https://site.com:8443/", "mailto:a@site.com", "/notes.md", ""]) wantIcon(url);
  expect(icon).not.toHaveBeenCalled();
});

test("what is known is there as the window opens, and one that has none is asked again another day", async () => {
  write(["https://has.com", INK, Date.now() - 2 * DAY], ["https://none.com", null, Date.now() - DAY / 2], ["https://later.com", null, Date.now() - 2 * DAY]);
  const { siteInk, wantIcon } = await opened();
  expect(siteInk("https://has.com/page")).toEqual(INK);
  expect(siteInk("https://none.com/")).toBeNull();
  for (const name of ["has", "none", "later"]) wantIcon(`https://${name}.com/`);
  expect(icon.mock.calls).toEqual([["https://later.com"]]);
});

test("that it has none is written down, and that nobody answered is not", async () => {
  icon.mockImplementation(async (origin) => (origin === "https://none.com" ? null : undefined));
  const { wantIcon } = await opened();
  wantIcon("https://none.com/");
  wantIcon("https://down.com/");
  await settled();
  expect((JSON.parse(kept.get("crew:site-icons")!) as [string][]).map(([origin]) => origin)).toEqual(["https://none.com"]);
  wantIcon("https://down.com/");
  expect(icon).toHaveBeenCalledTimes(2);
});

test("what was written down and can't be read counts for nothing", async () => {
  write(["https://a.com", { light: 1 }, 1], ["https://b.com", "x", 1], null);
  expect((await opened()).siteInk("https://a.com/")).toBeNull();
  kept.set("crew:site-icons", "{");
  expect((await opened()).siteInk("https://a.com/")).toBeNull();
});
