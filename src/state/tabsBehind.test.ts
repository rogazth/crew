import { expect, it, vi } from "vitest";

vi.mock("./tabs", () => ({}));
const { behind } = await import("./tabsBehind");

const strip = (tabs: string) => ({ tabs: [...tabs].map((key) => ({ key })), active: tabs[0]! });
const said = (...given: Parameters<typeof behind>) => behind(...given).tabs.map(({ key }) => key).join("");

it("goes beside the tab it came from, after those that came from it before", () => {
  expect(said(strip("abc"), { key: "1" }, "b", new Set())).toBe("ab1c");
  expect(said(strip("ab1c"), { key: "2" }, "b", new Set(["1"]))).toBe("ab12c");
  // One that was moved away is not looked for.
  expect(said(strip("1abc"), { key: "2" }, "b", new Set(["1"]))).toBe("1ab2c");
  expect(behind(strip("abc"), { key: "1" }, "b", new Set()).active).toBe("a");
});
