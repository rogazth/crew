import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL } from "../lib/client/registry";
import { awayText } from "./away";

type Link = { id: string; name: string; status: string; mismatch: boolean; info?: { hostname: string } };
const links = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../lib/client/registry", () => ({ LOCAL: "local", linkOf: (id: string) => links.get(id) ?? null, getLinks: () => [...links.values()], subscribeLinks: () => () => {} }));

const put = (id: string, name: string, more: Partial<Link> = {}) => links.set(id, { id, name, status: "offline", mismatch: false, ...more });
const altair = (status: string) => put(LOCAL, "altair", { status, info: { hostname: "altair" } });

describe("what is said of a machine that does not answer", () => {
  beforeEach(() => {
    links.clear();
    altair("online");
    put("vega", "vega");
    put("deneb", "deneb");
    vi.stubGlobal("navigator", { onLine: true });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is off while the one that serves the window answers", () => {
    expect(awayText("vega")).toBe("vega is off");
    expect(awayText("vega", "deneb")).toBe("vega and deneb are off");
  });

  it("can't be reached when it is the one that serves the window, and then nor can the others", () => {
    altair("offline");
    expect(awayText(LOCAL)).toBe("Can’t reach altair");
    expect(awayText("vega")).toBe("Can’t reach vega");
    expect(awayText(LOCAL, "vega")).toBe("Can’t reach altair and vega");
  });

  it("can't be reached when its Crew does not go with this one", () => {
    put("vega", "vega", { mismatch: true });
    expect(awayText("vega")).toBe("Can’t reach vega");
    expect(awayText("vega", "deneb")).toBe("Can’t reach vega, and deneb is off");
  });

  it("is no machine's while this device has no network", () => {
    altair("offline");
    vi.stubGlobal("navigator", { onLine: false });
    expect(awayText(LOCAL, "vega")).toBe("No connection");
  });
});
