import { describe, expect, it } from "vitest";
import { MAX_UPLOAD, mimeOf, readUpload, splitDataUrl } from "./iconUpload";

describe("an image for a workspace", () => {
  it("types a file by its name when the browser does not", () => {
    expect(mimeOf({ name: "favicon.ico", type: "" })).toBe("image/x-icon");
    expect(mimeOf({ name: "Logo.SVG", type: "" })).toBe("image/svg+xml");
    expect(mimeOf({ name: "a.png", type: "image/png" })).toBe("image/png");
    expect(mimeOf({ name: "notes.txt", type: "" })).toBe("");
  });

  it("takes the bytes out of a data URL", () => {
    expect(splitDataUrl("data:image/png;base64,iVBOR", "image/png")).toEqual({ mime: "image/png", data: "iVBOR" });
    expect(splitDataUrl("data:image/svg+xml,<svg/>", "image/svg+xml")).toBeNull();
  });

  it("refuses what is not an image, or too big, before reading it", async () => {
    await expect(readUpload(new File(["a"], "notes.txt", { type: "text/plain" }))).rejects.toThrow("Use a PNG");
    await expect(readUpload(new File([new Uint8Array(MAX_UPLOAD + 1)], "a.png", { type: "image/png" }))).rejects.toThrow("over 2 MB");
  });
});
