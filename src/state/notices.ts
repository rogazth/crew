import { claim, COOLDOWN_MS, fits, SOUND_GAP_MS } from "../lib/burst";
import { dismissNotifications, notificationStatus, notify, onNotificationClick } from "../lib/host";
import { noticePrefsSetting, type KindPrefs, type NoticeKind } from "../lib/noticePrefs";
import { BODY_LIMIT, type NotificationTarget } from "../lib/notify";
import { playSound } from "../lib/sounds";
import { isInFront, onFront } from "./front";
import { goToNews } from "./goToNews";
import { keptSetting } from "./keptSetting";
import { onScreenChange, onScreenNow } from "./onScreen";
import { changeToast, closeAbout, showToast, type ToastLead } from "./toasts";

/** What the person chose of notices. */
export const noticePrefs = keptSetting(noticePrefsSetting);

export type News = {
  kind: Extract<NoticeKind, "done" | "needs-input" | "approval" | "error" | "process">;
  /** What it is about, as one word (onScreen.ts): it has one notice at a time, and none while it is on screen. */
  about: string;
  /** Other pages it is seen on. */
  alsoOn?: readonly string[];
  /** What counts as the same news for a while. By itself, what it is about and its kind. */
  same?: string;
  title: string;
  text: string;
  lead: ToastLead;
  target: NotificationTarget;
  /** It says more than the last one, which went out only now: it takes its place, where another would wait. */
  instead?: boolean;
};

/** News doesn't wait on a socket for what the person chose. */
const PREFS_MS = 1000;
const FOLD_MS = 300;

const said = new Map<string, number>();
const sounded = new Map<string, number>();
/** The last notice of each thing, while it may be up. */
const up = new Map<string, News>();

const isOn = (screen: ReadonlySet<string>, { about, alsoOn = [] }: News) => screen.has(about) || alsoOn.some((word) => screen.has(word));

/** Says something in the one place for it: in the window while the person is in it, by the system while they are not, and nowhere if they see it. */
export async function tell(news: News) {
  await Promise.race([noticePrefs.ready(), new Promise((resolve) => setTimeout(resolve, PREFS_MS))]);
  const { enabled, kinds, toasts, volume } = noticePrefs.now();
  const kind = kinds[news.kind];
  if (!enabled || !kind.enabled || (isInFront() && isOn(onScreenNow(), news))) return;
  const fresh = claim(said, news.same ?? `${news.about} ${news.kind}`, Date.now(), COOLDOWN_MS);
  if (!fresh && !news.instead) return;
  up.set(news.about, news);
  if (isInFront()) {
    dismissNotifications(news.about);
    if (toasts) show(news);
    // The system may keep Crew quiet. Its word is that of the last it was given.
    if ((await notificationStatus().catch(() => "unknown")) !== "blocked") sound(news.kind, kind, volume);
    return;
  }
  closeAbout(news.about);
  const { title, about, target } = news;
  const result = await notify({ title, body: news.text.slice(0, BODY_LIMIT), target, about, silent: kind.sound !== "system" }).catch(() => "unsupported" as const);
  // The system's own sound goes with what it shows.
  if (result !== "blocked" && kind.sound !== "system") sound(news.kind, kind, volume);
}

function sound(of: News["kind"], { sound }: KindPrefs, volume: number) {
  if (sound !== "none" && claim(sounded, of, Date.now(), SOUND_GAP_MS)) playSound(sound, volume, of);
}

/** What waits for the person is always shown. Of the rest, many that come together are a few and how many more. */
const FOLDS: Partial<Record<News["kind"], (count: number) => string>> = {
  done: (count) => `${count} more ${count === 1 ? "chat" : "chats"} finished`,
  error: (count) => `${count} more ${count === 1 ? "chat" : "chats"} failed`,
  process: (count) => `${count} more ${count === 1 ? "service" : "services"} failed`,
};
const recent = new Map<string, number[]>();
/** `added`: since the count was last shown. */
type Fold = { count: number; added: number; id: string | null; timer: ReturnType<typeof setTimeout> | null };
const folded = new Map<string, Fold>();

function show({ kind, title, text, lead, about, target }: News) {
  const failed = kind === "error" || kind === "process";
  const times = recent.get(kind) ?? [];
  recent.set(kind, times);
  if (FOLDS[kind] && !fits(times, Date.now())) return fold(kind, about);
  showToast({ title, text, lead, about, failed, waits: kind !== "done", open: () => goToNews(target) });
}

function fold(kind: News["kind"], about: string) {
  // What it said before is old, and now it is one of the count.
  closeAbout(about);
  const more = folded.get(kind) ?? { count: 0, added: 0, id: null, timer: null };
  folded.set(kind, more);
  more.added += 1;
  more.timer ??= setTimeout(() => {
    more.timer = null;
    const title = (count: number) => FOLDS[kind]!(count);
    // The last one was closed, or its time ended: this one counts from there.
    if (more.id === null || !changeToast(more.id, { title: title(more.count + more.added) })) {
      more.count = 0;
      more.id = showToast({ title: title(more.added), waits: kind !== "done", ...(kind === "process" && { lead: "service", failed: true }) });
    }
    more.count += more.added;
    more.added = 0;
  }, FOLD_MS);
}

/** What it said no longer stands: it was answered, or runs again. With `kinds`, only if that is what it said. */
export function settle(about: string, kinds?: readonly News["kind"][]) {
  // The next one is news however soon it comes, also if this one was seen and is no longer up.
  for (const kind of kinds ?? []) said.delete(`${about} ${kind}`);
  const news = up.get(about);
  if (news && (!kinds || kinds.includes(news.kind))) takeDown(about);
}

function takeDown(about: string) {
  up.delete(about);
  closeAbout(about);
  dismissNotifications(about);
}

/** What the person has in front of them needs no notice any more. */
function followScreen() {
  let shown = new Set<string>();
  const look = () => {
    const now = isInFront() ? onScreenNow() : new Set<string>();
    // Also what a window before this one said of it.
    for (const about of now) if (!shown.has(about)) takeDown(about);
    for (const news of [...up.values()]) if (isOn(now, news)) takeDown(news.about);
    shown = now;
  };
  onScreenChange(look);
  onFront(look);
  look();
}

export function startNotices() {
  void noticePrefs.ready();
  followScreen();
  onNotificationClick((target) => target && goToNews(target));
}
