import { expect, it } from "vitest";
import { bubblesOf } from "./bubbles";

it("cuts a message at each line of hyphens, leaving no empty bubble", () => {
  expect(bubblesOf("---\nFirst idea.\n---\n\nSecond:\n- one\n- two\n-----  \n---\nThird?\n---")).toEqual(["First idea.", "Second:\n- one\n- two", "Third?"]);
});

it("does not cut inside code, nor at a rule that is indented or has more on it", () => {
  const text = "```yaml\na: 1\n---\nb: 2\n```\n - - -\n--- not a cut";
  expect(bubblesOf(text)).toEqual([text]);
});

it("holds a last line that may become a cut while the message is written", () => {
  expect(bubblesOf("Hello.\n--", true)).toEqual(["Hello."]);
  expect(bubblesOf("Hello.\n--")).toEqual(["Hello.\n--"]);
  expect(bubblesOf("```\n--", true)).toEqual(["```\n--"]);
});
