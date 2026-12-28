import { expect, it } from "vitest";
import { nameOfType } from "./heldKinds";

it("draws a file by what the browser tells of it, and says nothing of one it does not know", () => {
  expect(["image/jpeg", "application/pdf", "text/csv", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "video/mp4"].map(nameOfType)).toEqual(["file.jpg", "file.pdf", "file.csv", "file.xlsx", "file.mp4"]);
  expect(["", "application/octet-stream", "application/x-something-else"].map(nameOfType)).toEqual(["file", "file", "file"]);
});
