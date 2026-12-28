import { describe, expect, it, vi } from "vitest";
import { addCommands, answerTo, commandOf } from "./shortcuts";

// Only which command a key is: what the commands change talks to crewd.
vi.mock("../state/transcripts", () => ({}));
vi.mock("../state/frame", () => ({}));
vi.mock("../state/tabs", () => ({ reopenTab: null, turnRightSide: null }));
vi.mock("../state/workspaces", () => ({}));

const press = (key: string, code: string, held: Partial<KeyboardEvent> = {}) =>
  ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, ...held }) as KeyboardEvent;

describe("the two sides", () => {
  it("⌘B is the sidebar alone", () => {
    expect(commandOf(press("b", "KeyB", { metaKey: true }), true)).toEqual({ id: "toggle-sidebar", run: true });
  });

  it("⌘⌥B is the right side, though ⌥ makes the B a ∫", () => {
    expect(commandOf(press("∫", "KeyB", { metaKey: true, altKey: true }), true)).toEqual({ id: "toggle-explorer", run: true });
  });

  it("the ∫ that ⌥B types is left to the page", () => {
    expect(commandOf(press("∫", "KeyB", { altKey: true }), true)).toBeNull();
  });

  it("off a Mac they are Ctrl+B and Ctrl+Alt+B", () => {
    expect(commandOf(press("b", "KeyB", { ctrlKey: true }), false)?.id).toBe("toggle-sidebar");
    expect(commandOf(press("b", "KeyB", { ctrlKey: true, altKey: true }), false)?.id).toBe("toggle-explorer");
  });

  it("held down, neither goes back and forth", () => {
    expect(commandOf(press("∫", "KeyB", { metaKey: true, altKey: true, repeat: true }), true)?.run).toBe(false);
  });
});

describe("Ctrl+Tab", () => {
  it.each([true, false])("goes to the next tab and with Shift to the one before, held down too (a Mac: %s)", (isMac) => {
    expect(commandOf(press("Tab", "Tab", { ctrlKey: true }), isMac)).toEqual({ id: "next-tab", run: true });
    expect(commandOf(press("Tab", "Tab", { ctrlKey: true, shiftKey: true, repeat: true }), isMac)).toEqual({ id: "prev-tab", run: true });
  });

  it("leaves Tab alone and with Command to the page and the system", () => {
    expect(commandOf(press("Tab", "Tab"), true)).toBeNull();
    expect(commandOf(press("Tab", "Tab", { shiftKey: true }), true)).toBeNull();
    expect(commandOf(press("Tab", "Tab", { metaKey: true }), true)).toBeNull();
  });
});

it("reopens a closed tab with Shift on the new tab's keys", () => {
  expect(commandOf(press("T", "KeyT", { metaKey: true, shiftKey: true }), true)).toEqual({ id: "reopen-tab", run: true });
  expect(commandOf(press("t", "KeyT", { metaKey: true }), true)?.id).toBe("open-launcher");
});

it("behind a dialog no command runs, and the one that closes a tab closes the dialog", () => {
  const hit = (id: string, run = true) => ({ id, run });
  expect(answerTo(hit("close"), false)).toBe("run");
  expect(answerTo(hit("close"), true)).toBe("leave");
  expect(answerTo(hit("close", false), true)).toBe("nothing");
  for (const id of ["open-launcher", "next-tab", "toggle-sidebar", "open-workspace", "workspace-1"]) expect(answerTo(hit(id), true)).toBe("nothing");
});

it("a part's own keys are answered only while it is there", () => {
  let there = false;
  addCommands([{ id: "reload", keys: "Mod+R", repeat: false, run: () => {}, when: () => there }]);
  const reload = press("r", "KeyR", { metaKey: true });
  expect(commandOf(reload, true)).toBeNull();
  there = true;
  expect(commandOf(reload, true)?.id).toBe("reload");
});
