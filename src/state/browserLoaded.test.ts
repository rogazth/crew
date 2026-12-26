import { expect, it, vi } from "vitest";
import type { Sides, Strip, Tab } from "./tabs";

for (const other of ["./browserDownloads", "./browserPages", "./sessions", "./tabs", "./workspaces"]) vi.doMock(other, () => ({}));
const { placesOf } = await import("./browserLoaded");

const page = (pageId: string): Tab => ({ key: `browser:${pageId}`, kind: "browser", pageId });
const strip = (active: string, ...ids: string[]): Strip => ({ tabs: ids.map(page), active: `browser:${active}` });

it("a page is on screen while its tab is the open one of a side of the workspace on screen, and one with no address is not there", () => {
  const strips: Record<string, Sides> = { w: { middle: strip("b", "a", "b"), right: strip("c", "c", "blank") }, v: { middle: strip("d", "d"), right: strip("") } };
  const pages = Object.fromEntries(["a", "b", "c", "d"].map((id) => [id, { url: `https://${id}.com/`, title: "" }]));
  const places = placesOf(strips, "w", { ...pages, blank: { url: "", title: "" } });
  expect(Object.entries(places).map(([id, { workspaceId, side, shown }]) => `${id} ${workspaceId} ${side}${shown ? " shown" : ""}`)).toEqual(["a w middle", "b w middle shown", "c w right shown", "d v middle"]);
});
