import { expect, it } from "vitest";
import { drawnText } from "./drawnText";

it("drawnText is what is on screen", () => {
  const text = "# One **two**\n\n- [three](https://hidden.dev) `four`\n\n| a | b |\n|---|---|\n| five | six |\n\n```hidden\nseven\n```\n\n<!-- hidden -->\n\nR&amp;D";
  expect(drawnText(text).split("\n").map((line) => line.trim()).filter(Boolean)).toEqual(["One", "two", "three", "four", "a", "b", "five", "six", "seven", "R&D"]);
});

it("leaves out a comment and nothing after it, and reads one that never ends as its letters", () => {
  const lines = (text: string) => drawnText(text).split("\n").map((line) => line.trim()).filter(Boolean);
  expect(lines("<!-- summary --> The **invoice** is due.\n\nSecond <!-- a --> part.")).toEqual(["The", "invoice", "is due.", "Second", "part."]);
  expect(lines("Plan.\n\n<!-- TODO\nCall Ana.\n\nPay the rent.")).toEqual(["Plan.", "<!-- TODO", "Call Ana.", "", "Pay the rent."].filter(Boolean));
});
