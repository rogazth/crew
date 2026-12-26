import { beforeEach, describe, expect, it, vi } from "vitest";
import { NOTICE_DEFAULTS, type NoticePrefs } from "../lib/noticePrefs";

const fake = vi.hoisted(() => ({
  front: true,
  screen: [] as string[],
  prefs: null as unknown,
  status: "unknown",
  given: "shown",
  log: [] as string[],
}));
vi.mock("../lib/host", () => ({
  dismissNotifications: (about: string) => void fake.log.push(`dismiss ${about}`),
  notificationStatus: async () => fake.status,
  notify: async ({ title, silent }: { title: string; silent: boolean }) => (fake.log.push(`system ${title}${silent ? "" : ", aloud"}`), fake.given),
  onNotificationClick: () => {},
}));
vi.mock("../lib/sounds", () => ({ playSound: (sound: string) => void fake.log.push(`sound ${sound}`) }));
vi.mock("./front", () => ({ isInFront: () => fake.front, onFront: () => {} }));
vi.mock("./goToNews", () => ({ goToNews: () => {} }));
vi.mock("./keptSetting", () => ({ keptSetting: () => ({ ready: async () => {}, now: () => fake.prefs }) }));
vi.mock("./onScreen", () => ({ onScreenNow: () => new Set(fake.screen), onScreenChange: () => {} }));
vi.mock("./toasts", () => ({ showToast: ({ title }: { title: string }) => (fake.log.push(`toast ${title}`), title), changeToast: () => true, closeAbout: (about: string) => void fake.log.push(`close ${about}`) }));

const { settle, tell } = await import("./notices");
const prefs = (change: Partial<NoticePrefs>) => (fake.prefs = { ...NOTICE_DEFAULTS, ...change });
const news = { kind: "done", title: "Planner", text: "All green", lead: { provider: "claude" }, target: { workspaceId: "w", sessionId: "s" } } as const;
let made = 0;
const said = () => fake.log.splice(0).filter((line) => !/^(dismiss|close) /.test(line));

beforeEach(() => {
  vi.useFakeTimers({ now: Date.now() + 60_000 });
  Object.assign(fake, { front: true, screen: [], status: "unknown", given: "shown", log: [] });
  prefs({});
  made += 1;
});

/** Another thing in each test. */
const about = () => `chat:${made}`;

describe("where news goes", () => {
  it("is the window in front, the system behind, and nowhere if it is seen", async () => {
    await tell({ ...news, about: about() });
    expect(said()).toEqual(["toast Planner", "sound pop-down"]);
    fake.front = false;
    fake.screen = [`${about()}b`];
    await tell({ ...news, about: `${about()}b`, kind: "error" });
    expect(said()).toEqual(["system Planner", "sound thud"]);
    fake.front = true;
    await tell({ ...news, about: `${about()}b`, kind: "approval" });
    await tell({ ...news, about: "chat:child", alsoOn: [`${about()}b`] });
    expect(said()).toEqual([]);
  });

  it("follows what the person chose", async () => {
    prefs({ enabled: false });
    await tell({ ...news, about: about() });
    prefs({ kinds: { ...NOTICE_DEFAULTS.kinds, done: { enabled: false, sound: "thud" } } });
    await tell({ ...news, about: about() });
    expect(said()).toEqual([]);
    prefs({ toasts: false });
    await tell({ ...news, about: about() });
    expect(said()).toEqual(["sound pop-down"]);
    fake.front = false;
    prefs({ kinds: { ...NOTICE_DEFAULTS.kinds, done: { enabled: true, sound: "system" } } });
    await tell({ ...news, about: `${about()}b` });
    expect(said()).toEqual(["system Planner, aloud"]);
  });

  it("is silent where the system keeps Crew quiet", async () => {
    fake.status = "blocked";
    await tell({ ...news, about: about() });
    expect(said()).toEqual(["toast Planner"]);
    Object.assign(fake, { front: false, given: "blocked" });
    await tell({ ...news, about: `${about()}b` });
    expect(said()).toEqual(["system Planner"]);
  });
});

it("says it again at once when what it said was answered, also after it was seen", async () => {
  const chat = about();
  const asks = { ...news, about: chat, kind: "approval" } as const;
  await tell(asks);
  said();
  // Answered in its chat: nothing is up by then.
  settle(chat, ["approval", "needs-input"]);
  await tell(asks);
  // Without its sound, which has a pause of its own.
  expect(said()).toEqual(["toast Planner"]);
});

it("says the same once in a while, unless it says more; what waits for the person is not the same as what was said", async () => {
  await tell({ ...news, about: about() });
  await tell({ ...news, about: about() });
  expect(said()).toHaveLength(2);
  await tell({ ...news, about: about(), kind: "approval" });
  expect(said()).toEqual(["toast Planner", "sound pop-up"]);
  await tell({ ...news, about: about(), instead: true });
  expect(said()).toContain("toast Planner");
});

it("takes one away once it no longer stands", async () => {
  await tell({ ...news, about: about(), kind: "approval" });
  fake.log = [];
  settle(about(), ["error"]);
  expect(fake.log).toEqual([]);
  settle(about(), ["approval"]);
  expect(fake.log).toEqual([`close ${about()}`, `dismiss ${about()}`]);
});
