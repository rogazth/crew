import { expect, test } from "vitest";
import { findWorkspaces, flipWorkspace, placesSaid, type WorkspaceRow } from "./workspaceRows";

const row = (id: string, name: string, place?: string): WorkspaceRow => ({ id, name, home: false, image: null, photo: false, place });
const ROWS = [row("a", "Café web"), row("b", "app", "attic"), row("c", "app", "studio")];
const ids = (query: string) => findWorkspaces(ROWS, query).map(({ id }) => id);

test("a workspace is found by its name, without its accents, and by where it is", () => {
  expect(ids("")).toEqual(["a", "b", "c"]);
  expect(ids("CAFE")).toEqual(["a"]);
  expect(ids("studio app")).toEqual(["c"]);
  expect(ids("nothing")).toEqual([]);
});

test("one that is pressed is in or out", () => {
  expect(flipWorkspace(["a"], "b", ROWS)).toEqual(["a", "b"]);
  expect(flipWorkspace(["a", "b"], "a", ROWS)).toEqual(["b"]);
});

test("every one is chosen or none, without one it is the others, and with the last one it is not those to come", () => {
  expect(flipWorkspace(["a"], null, ROWS)).toBeNull();
  expect(flipWorkspace(null, null, ROWS)).toEqual([]);
  expect(flipWorkspace(null, "a", ROWS)).toEqual(["b", "c"]);
  expect(flipWorkspace(["b", "c"], "a", ROWS)).toEqual(["b", "c", "a"]);
});

test("where something is used, in a few words", () => {
  expect(placesSaid(null, ROWS)).toBe("All workspaces");
  expect(placesSaid(["gone"], ROWS)).toBe("No workspace");
  expect(placesSaid(["a", "gone"], ROWS)).toBe("Café web");
  expect(placesSaid(["a", "b"], ROWS)).toBe("2 workspaces");
});
