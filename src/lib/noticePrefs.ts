import { defineSetting } from "./settingsEngine/define";

/** The kinds of news, each with its own switch and sound. Bell and connection are only kept: nothing tells them here yet. */
export const NOTICE_KINDS = ["needs-input", "approval", "done", "error", "process", "bell", "connection"] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

/** `system` is the sound the system gives its own. */
const SOUNDS = ["none", "system", "pop-up", "pop-down", "thud", "bubble"] as const;
export type SoundId = (typeof SOUNDS)[number];

/** Off, the kind is neither shown nor heard. */
export type KindPrefs = { enabled: boolean; sound: SoundId };

export type NoticePrefs = {
  /** Off, nothing is shown or played. */
  enabled: boolean;
  kinds: Record<NoticeKind, KindPrefs>;
  /** With the window in front, news shows in it. Off, it only sounds. */
  toasts: boolean;
  /** The Dock's icon counts the chats that wait for the person. */
  badge: boolean;
  /** 0 to 100, of the sounds Crew plays itself. */
  volume: number;
};

export const NOTICE_DEFAULTS: NoticePrefs = {
  enabled: true,
  kinds: {
    "needs-input": { enabled: true, sound: "pop-up" },
    approval: { enabled: true, sound: "pop-up" },
    done: { enabled: true, sound: "pop-down" },
    error: { enabled: true, sound: "thud" },
    process: { enabled: true, sound: "thud" },
    bell: { enabled: true, sound: "bubble" },
    connection: { enabled: true, sound: "none" },
  },
  toasts: true,
  badge: true,
  volume: 70,
};

/** The sounds there were before, and what took the place of each. */
const RENAMED: Record<string, SoundId> = { ping: "pop-up", chime: "pop-down", alert: "thud", tap: "bubble" };

function kindOf(raw: unknown, fallback: KindPrefs): KindPrefs {
  if (!raw || typeof raw !== "object") return fallback;
  // `banner` is what the switch was saved as when it only ruled the system's own.
  const { enabled, banner, sound } = raw as { enabled?: unknown; banner?: unknown; sound?: unknown };
  const on = enabled ?? banner;
  return {
    enabled: typeof on === "boolean" ? on : fallback.enabled,
    sound: SOUNDS.find((id) => id === sound) ?? RENAMED[String(sound)] ?? fallback.sound,
  };
}

/** What can't be read is no choice. */
function read(raw: string | null): Partial<Record<keyof NoticePrefs, unknown>> {
  try {
    const saved: unknown = JSON.parse(raw ?? "null");
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

/** Whatever was saved, made whole: what it lacks takes its default. */
export function parseNoticePrefs(raw: string | null): NoticePrefs {
  const saved = read(raw);
  const isOn = (key: "enabled" | "toasts" | "badge") => (typeof saved[key] === "boolean" ? saved[key] : NOTICE_DEFAULTS[key]);
  const kinds = (saved.kinds ?? {}) as Record<string, unknown>;
  return {
    enabled: isOn("enabled"),
    kinds: Object.fromEntries(NOTICE_KINDS.map((kind) => [kind, kindOf(kinds[kind], NOTICE_DEFAULTS.kinds[kind])])) as NoticePrefs["kinds"],
    toasts: isOn("toasts"),
    badge: isOn("badge"),
    volume: typeof saved.volume === "number" && Number.isFinite(saved.volume) ? Math.round(Math.min(100, Math.max(0, saved.volume))) : NOTICE_DEFAULTS.volume,
  };
}

/** Under the key and in the shape the window before this one kept them. */
export const noticePrefsSetting = defineSetting<NoticePrefs>({
  key: "notifications:prefs",
  scope: "device",
  fallback: NOTICE_DEFAULTS,
  parse: parseNoticePrefs,
  format: JSON.stringify,
});
