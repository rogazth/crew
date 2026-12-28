import { expect, it } from "vitest";
import { downOf, forgetDown, keepDown, keepPage, leftKey, pageLeft } from "./left";

it("forgets a place with all that is inside of it, and nothing beside it", () => {
  for (const key of [leftKey("place", "a", "library"), leftKey("place", "a", "library", "folder x"), leftKey("place", "a", "library2"), leftKey("place", "b", "library")]) keepDown(key, 40);
  forgetDown("place", "a", "library");
  expect(downOf(leftKey("place", "a", "library"))).toBe(0);
  expect(downOf(leftKey("place", "a", "library", "folder x"))).toBe(0);
  expect(downOf(leftKey("place", "a", "library2"))).toBe(40);
  expect(downOf(leftKey("place", "b", "library"))).toBe(40);
});

it("forgets what the page of a tab was left with, and not the tabs beside it", () => {
  const left = { fields: [], keys: null, boxes: [] };
  for (const key of ["session:1", "session:12"]) keepPage(leftKey("tab", "a", key), left);
  forgetDown("tab", "a", "session:1");
  expect(pageLeft(leftKey("tab", "a", "session:1"))).toBeUndefined();
  expect(pageLeft(leftKey("tab", "a", "session:12"))).toBe(left);
});
