import { create } from "zustand";
import type { HarnessEvent } from "../lib/protocol";
import type { Doing } from "./botMood";

/** What the bots at work are on, by session, as their machines tell it. One not heard since the window opened is not here. */
export const useDoing = create<Record<string, Doing | undefined>>()(() => ({}));

/** What it is on lasts this long at least: a call that takes a moment does not make its face jump. */
const HOLD_MS = 1200;

type Held = { doing: Doing; /** The calls that go. */ calls: Set<string>; since: number; timer?: ReturnType<typeof setTimeout> | undefined };

const held = new Map<string, Held>();

/** Null for what says nothing of it. */
export function doingAfter(event: HarnessEvent, calls: Set<string>): Doing | null {
  switch (event.type) {
    case "user.message":
    case "reasoning.delta":
      return "thinks";
    case "message.delta":
      return "writes";
    case "tool.started":
      calls.add(event.callId);
      return "works";
    case "tool.updated":
      if (!event.status || event.status === "pending" || !calls.delete(event.callId)) return null;
      return calls.size > 0 ? "works" : "thinks";
    default:
      return null;
  }
}

export function hearDoing(sessionId: string, event: HarnessEvent) {
  // A turn that completes is over when its status says so, a moment later: ended here, its face would go back to work for it.
  if (event.type === "session.ended" || event.type === "session.error") return endDoing(sessionId);
  const kept = held.get(sessionId);
  const calls = kept?.calls ?? new Set<string>();
  const doing = doingAfter(event, calls);
  if (!doing) return;
  if (!kept) {
    held.set(sessionId, { doing, calls, since: Date.now() });
    useDoing.setState({ [sessionId]: doing });
    return;
  }
  kept.doing = doing;
  if (kept.timer || useDoing.getState()[sessionId] === doing) return;
  const say = () => {
    kept.timer = undefined;
    if (useDoing.getState()[sessionId] === kept.doing) return;
    kept.since = Date.now();
    useDoing.setState({ [sessionId]: kept.doing });
  };
  const wait = kept.since + HOLD_MS - Date.now();
  if (wait > 0) kept.timer = setTimeout(say, wait);
  else say();
}

export function endDoing(sessionId: string) {
  const kept = held.get(sessionId);
  if (!kept) return;
  clearTimeout(kept.timer);
  held.delete(sessionId);
  useDoing.setState({ [sessionId]: undefined });
}
