import { create } from "zustand";
import { inDays, readAgain, readOn, type Day, type Visits } from "../lib/browser/visited";
import { forgetDown } from "../lib/left";
import { forgetVisit, forgetVisits, listVisits } from "./browserHistory";
import { historyTab, onTabClosed, openTab, type TabSide } from "./tabs";

/** How many are asked for at a time. */
const PAGE = 100;
/** Typing goes on for as long as each key comes this soon after the last one. */
const TYPING_MS = 120;

/** What a workspace's History tab shows. Coming back to it finds it as it was left, with what was typed. */
export type Look = {
  text: string;
  /** What `visits` were found with: while another answer is on its way, what is there stays. */
  found: string;
  /** Null until crewd says. */
  visits: Visits | null;
  days: readonly Day[];
  /** There are older ones. */
  more: boolean;
  /** It could not be read: an older crewd does not have it. */
  failed: boolean;
};
const BLANK: Look = { text: "", found: "", visits: null, days: [], more: false, failed: false };

export const useLooks = create<Record<string, Look>>()(() => ({}));
export const lookOf = (looks: Record<string, Look>, workspaceId: string): Look => looks[workspaceId] ?? BLANK;
const lookNow = (workspaceId: string) => lookOf(useLooks.getState(), workspaceId);

function change(workspaceId: string, to: (look: Look) => Partial<Look>) {
  useLooks.setState((looks) => {
    const look = lookOf(looks, workspaceId);
    const next = { ...look, ...to(look) };
    // Also when it is the same: past midnight its days have other names.
    return { [workspaceId]: { ...next, days: inDays(next.visits ?? [], Date.now(), look.days) } };
  });
}

/** Which question each is on. An answer to an older one is let go. */
const turns = new Map<string, number>();
const turnOf = (workspaceId: string) => turns.get(workspaceId) ?? 0;
const typing = new Map<string, ReturnType<typeof setTimeout>>();
/** The question whose older ones are being read. */
const reading = new Map<string, number>();

/** What was removed, and its last visit: an answer that was on its way still has it. */
const removed = new Map<string, number>();
async function ask(text: string, before?: number) {
  const words = text.trim();
  const page = await listVisits({ limit: PAGE, ...(words && { text: words }), ...(before !== undefined && { before }) });
  return page && { whole: page.length < PAGE, visits: page.filter(({ urlKey, lastVisitedAt }) => lastVisitedAt > (removed.get(urlKey) ?? 0)) };
}

/** Reads its start again: what was gone to since is there. */
export async function readVisits(workspaceId: string) {
  const turn = turnOf(workspaceId);
  const { text } = lookNow(workspaceId);
  const page = await ask(text);
  if (turn !== turnOf(workspaceId)) return;
  change(workspaceId, (look) => {
    const held = look.found === text ? look.visits : null;
    if (!page) return { failed: true, found: text, visits: held, more: look.more && held !== null };
    const visits = readAgain(held ?? [], page.visits, page.whole);
    const reached = visits.length > page.visits.length;
    return { failed: false, found: text, visits, more: !page.whole && (look.more || !reached) };
  });
}

/** Reads on from the last one held. */
export async function readOlder(workspaceId: string) {
  const { found, visits, more } = lookNow(workspaceId);
  const last = visits?.at(-1);
  const turn = turnOf(workspaceId);
  if (!last || !more || reading.get(workspaceId) === turn) return;
  reading.set(workspaceId, turn);
  // Others may be of that same moment.
  const page = await ask(found, last.lastVisitedAt + 1);
  if (reading.get(workspaceId) === turn) reading.delete(workspaceId);
  if (turn !== turnOf(workspaceId) || lookNow(workspaceId).visits?.at(-1) !== last) return;
  change(workspaceId, ({ visits }) => {
    const next = page ? readOn(visits!, page.visits) : visits!;
    return { visits: next, more: page !== null && !page.whole && next.length > visits!.length };
  });
}

/** Looks for what is typed, once it is. */
export function searchVisits(workspaceId: string, text: string) {
  turns.set(workspaceId, turnOf(workspaceId) + 1);
  change(workspaceId, () => ({ text }));
  clearTimeout(typing.get(workspaceId));
  typing.set(workspaceId, setTimeout(() => void readVisits(workspaceId), TYPING_MS));
}

export function removeVisit(urlKey: string, at: number) {
  removed.set(urlKey, at);
  for (const workspaceId of Object.keys(useLooks.getState())) change(workspaceId, ({ visits }) => ({ visits: visits && visits.filter((visit) => visit.urlKey !== urlKey) }));
  void forgetVisit(urlKey);
}

export async function clearVisits() {
  await forgetVisits();
  for (const workspaceId of Object.keys(useLooks.getState())) {
    turns.set(workspaceId, turnOf(workspaceId) + 1);
    change(workspaceId, () => ({ visits: [], more: false }));
  }
}

/** Closed, it starts from its top the next time. */
onTabClosed((id, key) => key === historyTab().key && forgetDown("history", id));

/** The workspace whose History the person has just asked for, until it shows; and the one that shows, for when it is asked for again. */
let asked: string | null = null;
const shown = new Map<string, () => void>();

/** Opens a workspace's History on that side, or goes to where it is. */
export function openHistory(workspaceId: string, side?: TabSide) {
  asked = workspaceId;
  openTab(workspaceId, historyTab(), side);
  shown.get(workspaceId)?.();
}

export const wasHistoryAsked = (workspaceId: string) => asked === workspaceId;

/** While it shows, `focus` is called each time it is asked for. The answer ends it. */
export function whileHistoryShows(workspaceId: string, focus: () => void): () => void {
  asked = null;
  const hear = () => {
    asked = null;
    focus();
  };
  shown.set(workspaceId, hear);
  return () => {
    if (shown.get(workspaceId) === hear) shown.delete(workspaceId);
  };
}
