/**
 * What crosses between the window and main for a desktop banner. Main shows
 * it; the window decides whether it should, and where a click on it leads.
 */
export const NOTIFY_CHANNELS = {
  show: "notify",
  click: "notify:click",
  take: "notify:take",
  beep: "notify:beep",
  status: "notify:status",
  settings: "notify:settings",
  badge: "notify:badge",
  dismiss: "notify:dismiss",
  /** main → window: whether it is now the one the person is in. */
  front: "notify:front",
  /** window → main: whether it is. */
  isFront: "notify:is-front",
} as const;

/** The Dock's count of sessions waiting on the user. */
export type DockBadge = { count: number };

/** What a banner is about, a chat or a service: clicking it brings the window up on it. */
export type NotificationTarget = { workspaceId: string } & ({ sessionId: string } | { serviceId: string });

export type Banner = {
  title: string;
  body: string;
  target?: NotificationTarget | null;
  /** What it is news of, as one word. A later one of the same takes its place, and seeing that thing takes it away. */
  about?: string;
  /** The window plays its own sound, so the OS stays quiet. */
  silent?: boolean;
};

/**
 * Whether macOS took it. `blocked` is the one definite answer: notifications
 * are off for Crew in System Settings. A banner that never says either way
 * counts as shown.
 */
export type BannerResult = "shown" | "blocked" | "unsupported";

/** What the last banner said, for Settings; `unknown` until one is shown. */
export type BannerState = BannerResult | "unknown";

/** A banner's body is a glance, not the transcript. */
export const BODY_LIMIT = 200;
