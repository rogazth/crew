import { describe, expect, it } from "vitest";
import { iconType } from "./icon-type";

const of = (text: string) => iconType(Buffer.from(text, "latin1"));

describe("iconType", () => {
  it("knows an image by its first bytes", () => {
    expect(of("\0\0\x01\0\x02\0")).toBe("image/x-icon");
    expect(of("\x89PNG\r\n\x1a\n")).toBe("image/png");
    expect(of("RIFF\x10\0\0\0WEBPVP8 ")).toBe("image/webp");
    expect(of("RIFF\x10\0\0\0WAVEfmt ")).toBeNull();
  });

  it("finds an SVG after what may come before it", () => {
    expect(of('<svg xmlns="http://www.w3.org/2000/svg"/>')).toBe("image/svg+xml");
    expect(of('\n<?xml version="1.0"?>\n<!-- one --><!-- two -->\n<!DOCTYPE svg PUBLIC "x" "y"><svg/>')).toBe("image/svg+xml");
  });

  it("does not take a page for one, though it has an SVG in it", () => {
    expect(of("<!doctype html><title>Not found</title><svg></svg>")).toBeNull();
    expect(of("<!-- never ends <svg>")).toBeNull();
    expect(of("")).toBeNull();
  });
});
