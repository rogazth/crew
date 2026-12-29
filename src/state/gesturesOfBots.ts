import { client } from "../lib/client";
import { envOfSession, getLinks, subscribeLinks } from "../lib/client/registry";
import { isOff } from "../lib/envText";
import type { HarnessEvent, SessionCreated, SessionStatusEvent, TranscriptApply, UserAsked } from "../lib/protocol";
import type { Session } from "../lib/types";
import { isArriving } from "./arriving";
import { gesture, type Happening } from "./botGestures";
import { isLongQuiet } from "./botMood";
import { useAccess } from "./browserAccess";
import { endDoing, hearDoing } from "./doing";
import { useNewBot } from "./newBots";
import { chatWord, onScreenChange, onScreenNow } from "./onScreen";
import { useSessions } from "./sessions";

/** A turn this long was work: it ends with more than a hop. */
const LONG_MS = 3 * 60_000;
/** The same bot does not greet again before. */
const GREETS_AGAIN_MS = 10 * 60_000;
/** A machine that was away for less was not asleep. */
const NAP_MS = 60_000;

/** What an event of a bot's chat means for its face. */
export function happeningOf(event: HarnessEvent): Happening | null {
  switch (event.type) {
    case "user.message":
      return event.fromBot || event.hidden ? null : "told";
    case "approval.requested":
    case "question.requested":
      return "asks";
    case "system.message":
      return event.confirm?.state === "pending" ? "asks" : null;
    case "approval.resolved":
      return event.decision === "deny" ? "refused" : event.decision === "cancelled" ? null : "answered";
    case "question.resolved":
      return event.answers ? "answered" : null;
    case "confirm.resolved":
      return event.state === "applied" ? "answered" : event.state === "declined" ? "refused" : null;
    case "tool.started":
      return event.detail?.kind === "agent" ? "handed" : null;
    default:
      return null;
  }
}

const rowOf = (id: string) => useSessions.getState().rows[id];
const isBot = (id: string) => rowOf(id)?.kind === "bot";
const tell = (id: string, happening: Happening | null) => void (happening && isBot(id) && gesture(id, happening));

/** When the turns that go began. Of one that went already when the window opened, not known. */
const began = new Map<string, number>();

function hearStatus(id: string, status: string) {
  if (status === "starting" || status === "working") {
    if (!began.has(id)) began.set(id, Date.now());
    return;
  }
  if (status === "needs-input") return;
  const since = began.get(id);
  began.delete(id);
  endDoing(id);
  if (status === "error") tell(id, "failed");
  else if (status === "done") tell(id, since !== undefined && Date.now() - since >= LONG_MS ? "finishedLong" : "finished");
}

/** It was asleep, and is given something to do. */
function followWaking() {
  useSessions.subscribe(({ rows }, { rows: before }) => {
    if (rows === before) return;
    for (const id in rows) {
      const row = rows[id]!;
      const was = before[id];
      if (row === was || !was || row.kind !== "bot" || (row.status !== "working" && row.status !== "starting")) continue;
      const now = Date.now();
      // Not one that woke while its machine could not be heard.
      if (isLongQuiet(was.updatedAt, now) && now - row.updatedAt < 10_000) gesture(id, "woke");
    }
  });
}

const chatsNow = () => [...onScreenNow()].filter((word) => word.startsWith("chat:"));

/** A machine that is back wakes the bots the person has open. Not every one it has, at once. */
function followMachines() {
  const away = new Map<string, number>();
  subscribeLinks(() => {
    for (const link of getLinks()) {
      if (isOff(link)) {
        if (!away.has(link.id)) away.set(link.id, Date.now());
        continue;
      }
      const since = away.get(link.id);
      if (link.status !== "online" || since === undefined) continue;
      away.delete(link.id);
      if (document.hidden || Date.now() - since < NAP_MS) continue;
      const open = new Set(chatsNow());
      for (const id in useSessions.getState().rows) if (open.has(chatWord(id)) && envOfSession(id) === link.id) tell(id, "woke");
    }
  });
}

function followOpening() {
  const greeted = new Map<string, number>();
  let open = new Set(chatsNow());
  onScreenChange(() => {
    const before = open;
    open = new Set(chatsNow());
    // The window shows what was open when it was left: nobody opened it.
    if (!navigator.userActivation?.hasBeenActive) return;
    const now = Date.now();
    for (const word of open) {
      const id = word.slice(chatWord("").length);
      const light = useSessions.getState().lights[id];
      if (before.has(word) || !isBot(id) || isArriving(id) || (light && light !== "unread") || isLongQuiet(rowOf(id)?.updatedAt, now)) continue;
      if (now - (greeted.get(id) ?? -Infinity) < GREETS_AGAIN_MS) continue;
      greeted.set(id, now);
      gesture(id, "opened");
    }
  });
}

/** An agent that asks to use the person's browser asks through no event of its chat. */
function followAccess() {
  const since = Date.now();
  useAccess.subscribe(({ asks, ends }, before) => {
    if (asks !== before.asks) for (const ask of asks) if (ask.createdAt >= since && !before.asks.some(({ id }) => id === ask.id)) tell(ask.chats[0]!, "asks");
    if (ends === before.ends) return;
    for (const ask of before.asks) {
      if (asks.some(({ id }) => id === ask.id)) continue;
      const end = Object.values(ends).flat().find((one) => one.ask.id === ask.id);
      if (end && end.said !== "gone") tell(ask.chats[0]!, end.said === "deny" ? "refused" : "answered");
    }
  });
}

/** Each bot's face shows what happens to it, once and as it happens: only what machines tell live gets here, never what is read from a chat. */
export function followGestures() {
  client.on("transcript-apply", (payload) => {
    const { sessionId, event } = payload as TranscriptApply;
    if (!isBot(sessionId)) return;
    hearDoing(sessionId, event);
    tell(sessionId, happeningOf(event));
  });
  client.on("session-status", (payload) => {
    const { sessionId, status } = payload as SessionStatusEvent;
    hearStatus(sessionId, status);
  });
  client.on("user-asked", (payload) => tell((payload as UserAsked).sessionId, "asks"));
  client.on("session-created", (payload) => {
    const row = (payload as SessionCreated).session as unknown as Session;
    if (row.kind === "child" && row.parentId) tell(row.parentId, "handed");
    // The one made here shows itself in its chat, once its face is there (faceMove.ts).
    if (row.kind === "bot" && !useNewBot.getState().making) gesture(row.id, "made");
  });
  followWaking();
  followMachines();
  followOpening();
  followAccess();
}
