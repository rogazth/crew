import { globSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

/** What is said while something is written stays by it, with the keyboard; the others are not on a phone. */
const NOT_DRAWERS = ["src/kit/Tip.tsx", "src/kit/TimeField.tsx", "src/kit/PageOver.tsx", "src/kit/ChartDetail.tsx", "src/features/browser/Suggestions.tsx", "src/features/chat/composer/rich/LinkCard.tsx", "src/shell/AppearancePopover.tsx"];

test("all that floats is a drawer on a phone", () => {
  const floating = globSync("src/**/*.tsx").filter((path) => readFileSync(path, "utf8").includes(".Positioner"));
  expect(floating.length).toBeGreaterThan(NOT_DRAWERS.length);
  expect(floating.filter((path) => !readFileSync(path, "utf8").includes("<DrawerHead ")).toSorted()).toEqual(NOT_DRAWERS.toSorted());
});
