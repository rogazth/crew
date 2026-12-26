import { describe, expect, it } from "vitest";
import { classifyLoadFailure, describeLoadError } from "./loadError";

const failure = (patch: Partial<Parameters<typeof classifyLoadFailure>[0]> = {}) => ({
  errorCode: -102,
  errorDescription: "ERR_CONNECTION_REFUSED",
  validatedURL: "http://localhost:3000/",
  isMainFrame: true,
  ...patch,
});

describe("classifyLoadFailure", () => {
  it("reports a real main-frame failure", () => {
    expect(classifyLoadFailure(failure(), "http://fallback/")).toEqual({
      code: -102,
      description: "ERR_CONNECTION_REFUSED",
      url: "http://localhost:3000/",
    });
  });

  it("ignores ERR_ABORTED, which a redirect race reports even when the page loads", () => {
    expect(classifyLoadFailure(failure({ errorCode: -3, errorDescription: "ERR_ABORTED" }), "")).toBeNull();
  });

  it("ignores a subframe that failed", () => {
    expect(classifyLoadFailure(failure({ isMainFrame: false }), "")).toBeNull();
  });

  it("ignores code 0, which is not an error", () => {
    expect(classifyLoadFailure(failure({ errorCode: 0 }), "")).toBeNull();
  });

  it("falls back to the attempted URL when Chromium gives none", () => {
    expect(classifyLoadFailure(failure({ validatedURL: "" }), "http://fallback/")?.url).toBe("http://fallback/");
  });

  it("says something when Chromium gives no description", () => {
    expect(classifyLoadFailure(failure({ errorDescription: "" }), "")?.description).toBe("Unknown error");
  });
});

describe("describeLoadError", () => {
  it("says the failures people run into, and by whom", () => {
    for (const code of [-7, -100, -101, -102, -105, -106, -109, -118, -310, -324]) expect(describeLoadError(code, "a.com").title).not.toBe(describeLoadError(-9999, "a.com").title);
    expect(describeLoadError(-102, "localhost:3000")).toEqual({ title: "Nothing answers at localhost:3000", detail: "It may not be running" });
  });
});
