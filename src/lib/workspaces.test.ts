import { describe, expect, it } from "vitest";
import type { Workspace } from "./types";
import { activeAfter, named, workspaceMark } from "./workspaces";

const row = (id: string, home = false) => ({ id, name: id, path: `/${id}`, home }) as Workspace;
const rail = [row("home", true), row("a"), row("b"), row("c")];

describe("activeAfter", () => {
  it("goes to the first project left", () => {
    expect(activeAfter(rail, "a")).toBe("b");
    expect(activeAfter(rail, "c")).toBe("a");
  });

  it("goes home when no project is left, and nowhere when nothing is", () => {
    expect(activeAfter([row("home", true), row("a")], "a")).toBe("home");
    expect(activeAfter([row("a")], "a")).toBeNull();
  });

  it("does not need the workspace to be in the list still", () => {
    expect(activeAfter([row("home", true), row("b")], "a")).toBe("b");
  });
});

describe("named", () => {
  it("renames one and leaves the rest", () => {
    expect(named(rail, "b", "Backend").map((w) => w.name)).toEqual(["home", "a", "Backend", "c"]);
  });

  it("undoes a rename only while its name still stands", () => {
    const later = named(named(rail, "b", "first"), "b", "second");
    expect(named(later, "b", "b", "first").find((w) => w.id === "b")?.name).toBe("second");
    expect(named(later, "b", "b", "second").find((w) => w.id === "b")?.name).toBe("b");
  });
});

describe("workspaceMark", () => {
  it("takes up to two initials, each a whole character", () => {
    expect(workspaceMark("storefront-api")).toBe("SA");
    expect(workspaceMark("crew")).toBe("C");
    expect(workspaceMark("🌴 trip")).toBe("🌴T");
    expect(workspaceMark("🇵🇹")).toBe("🇵🇹");
    expect(workspaceMark(" - ")).toBe("?");
  });
});
