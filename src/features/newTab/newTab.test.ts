import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const along = { on: false };
  vi.stubGlobal("document", { activeElement: { matches: () => along.on } });
  return { along };
});
vi.mock("../../state/sessions", () => ({ useSessions: { getState: () => ({ rows: {} }) }, onSessionsGone: () => {}, onSessionsWhole: () => {} }));
vi.mock("../../state/frame", () => ({ useFrame: { getState: () => ({ panel: true }) } }));
vi.mock("../../lib/media", () => ({ matches: () => false, TIGHT: "", PHONE: "" }));
vi.mock("../../state/workspaces", () => ({ useWorkspaces: { getState: () => ({ activeId: null }) } }));
vi.mock("../../lib/client", () => ({}));
vi.mock("../../lib/client/registry", () => ({ newIdOf: () => null }));

const { closeTab, openNewTab, openSession, selectTab, stepTab, useTabs } = await import("../../state/tabs");
const { askedFor, whileShown } = await import("./arrival");
const { find } = await import("./offered");

describe("the field takes the focus", () => {
  /** What the page does when it shows: whether it takes the focus, and how it hears of the next time. */
  const show = (focus = () => {}) => {
    const took = askedFor("w");
    const leave = whileShown("w", focus);
    return { took, leave };
  };

  beforeEach(() => {
    fake.along.on = false;
    useTabs.setState({ strips: {} });
    show().leave();
    openSession("w", "a", "right");
  });

  it("when the person opens a new tab, or goes to the one there is", () => {
    openNewTab("w", "right");
    expect(askedFor("w")).toBe(true);
    show().leave();
    selectTab("w", "right", "session:a");
    expect(askedFor("w")).toBe(false);
    selectTab("w", "right", "new");
    expect(askedFor("w")).toBe(true);
    show().leave();
    selectTab("w", "right", "session:a");
    stepTab("w", "right", 1);
    expect(askedFor("w")).toBe(true);
  });

  it("again when it is the open one already, and no strip changes", () => {
    openNewTab("w", "right");
    const focus = vi.fn();
    const { leave } = show(focus);
    const drawn = vi.fn();
    const stop = useTabs.subscribe(drawn);
    openNewTab("w", "right");
    selectTab("w", "right", "new");
    expect(focus).toHaveBeenCalledTimes(2);
    expect(drawn).not.toHaveBeenCalled();
    stop();
    leave();
  });

  it("not when it shows because the last tab closed, nor when it shows once more", () => {
    closeTab("w", "right", "session:a");
    const alone = show();
    expect(alone.took).toBe(false);
    alone.leave();
    openSession("w", "a", "right");
    openNewTab("w", "right");
    const { took, leave } = show();
    expect(took).toBe(true);
    leave();
    expect(show().took).toBe(false);
  });

  it("not for the middle's, nor while the arrows go along the strip, but for being asked for", () => {
    openNewTab("w", "middle");
    fake.along.on = true;
    openNewTab("w", "right");
    show().leave();
    selectTab("w", "right", "new");
    expect(askedFor("w")).toBe(false);
    openNewTab("w", "right");
    expect(askedFor("w")).toBe(true);
  });
});

it("finds by name, the closest first, and among equals in the order given", () => {
  const named = ["Fix the login page", "Login", "Release notes", "Fix the logic gate"].map((name) => ({ id: name, name }));
  expect(find("login", named)).toEqual(["Login", "Fix the login page"]);
  expect(find("fix", named)).toEqual(["Fix the login page", "Fix the logic gate"]);
  expect(find("zzz", named)).toEqual([]);
});
