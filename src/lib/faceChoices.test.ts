import { expect, it } from "vitest";
import { BLOUB_SET } from "./bloubSet";
import { CHOICES, has, OPTIONS } from "./faceChoices";

it("offers every part of each face a bot may come with, and each of them once", () => {
  for (const face of BLOUB_SET) for (const { id } of CHOICES) expect(OPTIONS[id].filter((option) => has(face, option))).toHaveLength(1);
});
