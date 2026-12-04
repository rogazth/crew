import { beforeEach, describe, expect, it, vi } from "vitest";
import { addressOf, cachedLinkPreview, forgetLinkPreviews, landedHost, loadLinkPreview, previewable, type LinkPreview } from "./linkPreview";

const page = (over: Partial<LinkPreview> = {}): LinkPreview => ({
  url: "https://example.com/a",
  title: "A page",
  description: null,
  siteName: null,
  image: null,
  ...over,
});

beforeEach(() => forgetLinkPreviews());

describe("previewable", () => {
  it("takes public web addresses", () => {
    for (const ok of ["https://example.com", "http://news.ycombinator.com/item?id=1", "https://1.1.1.1/x"]) expect(previewable(ok), ok).toBe(true);
  });

  it("leaves this machine, the local network and other schemes alone", () => {
    for (const no of [
      undefined,
      "",
      "mailto:a@b.co",
      "file:///etc/hosts",
      "http://localhost:3000",
      "http://app.localhost",
      "http://printer.local",
      "http://intranet/",
      "http://127.0.0.1",
      "http://10.0.0.2",
      "http://172.16.4.4",
      "http://192.168.1.1",
      "http://169.254.169.254",
      "http://100.100.2.3",
      "http://[::1]/",
      "not a url",
      `https://example.com/${"a".repeat(2100)}`,
    ])
      expect(previewable(no), String(no)).toBe(false);
  });
});

describe("loadLinkPreview", () => {
  it("asks once for many hovers and keeps the answer", async () => {
    const fetcher = vi.fn(async () => page());
    const [a, b] = await Promise.all([loadLinkPreview("https://example.com/a", fetcher), loadLinkPreview("https://example.com/a", fetcher)]);
    expect(a).toEqual(page());
    expect(b).toBe(a);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cachedLinkPreview("https://example.com/a")).toEqual(page());
    await loadLinkPreview("https://example.com/a", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("reads a failure or an empty page as nothing to show", async () => {
    expect(await loadLinkPreview("https://example.com/down", () => Promise.reject(new Error("offline")))).toBeNull();
    expect(await loadLinkPreview("https://example.com/empty", async () => page({ title: null }))).toBeNull();
    expect(await loadLinkPreview("https://example.com/none", async () => null)).toBeNull();
    expect(cachedLinkPreview("https://example.com/down")).toBeNull();
  });

  it("never asks about a private address", async () => {
    const fetcher = vi.fn(async () => page());
    expect(await loadLinkPreview("http://localhost:5173", fetcher)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("drops a picture that is not a raster data URL", async () => {
    const remote = await loadLinkPreview("https://example.com/r", async () => page({ image: "https://evil.example/pixel.png" }));
    expect(remote?.image).toBeNull();
    const svg = await loadLinkPreview("https://example.com/s", async () => page({ image: "data:image/svg+xml;base64,PHN2Zz4=" }));
    expect(svg?.image).toBeNull();
    const png = await loadLinkPreview("https://example.com/p", async () => page({ image: "data:image/png;base64,iVBORw0KGgo=" }));
    expect(png?.image).toBe("data:image/png;base64,iVBORw0KGgo=");
  });
});

describe("addressOf and landedHost", () => {
  it("splits the link's own host from its path, readable", () => {
    expect(addressOf("https://www.example.com/caf%C3%A9?q=1#x")).toEqual({ host: "example.com", path: "/café?q=1" });
    expect(addressOf("https://example.com/")).toEqual({ host: "example.com", path: "" });
    expect(addressOf("https://example.com/%E0%A4%A")).toEqual({ host: "example.com", path: "/%E0%A4%A" });
  });

  it("names another site a redirect landed on, never the link's own", () => {
    expect(landedHost("https://bit.ly/x", "https://www.nytimes.com/a")).toBe("nytimes.com");
    expect(landedHost("https://www.example.com/a", "https://example.com/b")).toBeNull();
    expect(landedHost("https://example.com/a", undefined)).toBeNull();
    expect(landedHost("https://example.com/a", "javascript:alert(1)")).toBeNull();
  });
});
