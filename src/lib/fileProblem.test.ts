import { expect, it } from "vitest";
import { problemOf } from "./fileProblem";

it("reads what the machine said", () => {
  const said = (words: string) => problemOf(new Error(words)).is;
  expect(said("stream did not contain valid UTF-8")).toBe("binary");
  expect(said("Is a directory (os error 21)")).toBe("folder");
  expect(said("No such file or directory (os error 2)")).toBe("gone");
  expect(said("Permission denied (os error 13)")).toBe("locked");
  expect(said("File is too large to open")).toBe("large");
  expect(said("Input/output error (os error 5)")).toBe("other");
  expect(problemOf(Object.assign(new Error("x"), { name: "EnvDown" })).is).toBe("away");
});
