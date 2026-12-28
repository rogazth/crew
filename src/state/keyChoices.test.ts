import { expect, it } from "vitest";
import { COMMAND_KEYS, type CommandId } from "../lib/commandKeys";
import { give, keysOf, ownerOf, putBack, type KeyChoices } from "./keyChoices.pretend";

const none: KeyChoices = {};

it("no two commands come with the same keys", () => {
  for (const id of Object.keys(COMMAND_KEYS) as CommandId[]) for (const chord of COMMAND_KEYS[id]) expect(ownerOf(none, chord, id)).toBeNull();
});

it("gives a command its keys, and takes them from who had them", () => {
  expect(ownerOf(none, "Mod+K", "print")).toBe("open-palette");
  const now = give(none, "print", "Mod+K");
  expect(keysOf(now, "print")).toEqual(["Mod+K"]);
  expect(keysOf(now, "open-palette")).toEqual([]);
  // Of two, the other stays.
  expect(keysOf(give(none, "print", "Ctrl+Tab"), "next-tab")).toHaveLength(1);
});

it("the keys it came with are no change", () => {
  expect(give(give(none, "print", "Mod+J"), "print", "Mod+P")).toEqual({});
});

it("puts one back, and whoever had taken its keys", () => {
  const taken = give(give(none, "print", "Mod+K"), "open-palette", "Mod+P");
  expect(putBack(taken, "print")).toEqual({});
  expect(putBack(give(none, "print", "Mod+K"), "open-palette")).toEqual({});
  const apart = give(give(none, "print", "Mod+J"), "close", "Mod+E");
  expect(Object.keys(putBack(apart, "print"))).toEqual(["close"]);
});
