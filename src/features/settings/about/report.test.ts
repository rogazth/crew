import { expect, it } from "vitest";
import type { AppInfo } from "../../../lib/appInfo";
import { buildLine, buildText, reportUrl } from "./report";

const app: AppInfo = { version: "0.13.1", commit: "c8fc9579aabbccdd", arch: "arm64", electron: "39.1.0", chrome: "142.0", node: "22.1", os: "macOS 15.2", crewd: null, release: false };

it("the build in a line, and in full to copy", () => {
  expect(buildLine(app)).toBe("c8fc9579, macOS 15.2 arm64");
  expect(buildLine({ ...app, commit: "unknown" })).toBe("macOS 15.2 arm64");
  expect(buildText({ version: "0.13.1", app })).toBe("Version 0.13.1 (local build)\nCommit c8fc9579aabbccdd\nElectron 39.1.0\nChromium 142.0\nNode 22.1\nmacOS 15.2 arm64");
  expect(buildText({ version: "0.13.1", app: null })).toBe("Version 0.13.1");
});

it("a report carries the build and nothing else", () => {
  const { origin, pathname, searchParams } = new URL(reportUrl({ version: "0.13.1", app }));
  expect(origin + pathname).toBe("https://github.com/rogazth/crew/issues/new");
  expect([...searchParams.keys()]).toEqual(["body"]);
  expect(searchParams.get("body")).toBe(`**What happened**\n\n\n**What you expected**\n\n\n**Build**\n\n${buildText({ version: "0.13.1", app })}`);
});
