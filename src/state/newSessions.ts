import { create } from "zustand";
import { client } from "../lib/client";
import { envOfSession, envsOf, linkOf, newIdOf, onConnected, pickStart, placeSession, reconnect, startOf } from "../lib/client/registry";
import { isOff } from "../lib/envText";
import { failureText } from "../lib/failure";
import { choiceOf } from "../lib/models";
import { samePick, saysNothing, UNNAMED } from "../lib/newSession";
import type { Session } from "../lib/types";
import { openChatDraft, send, sendWaiting } from "./composer";
import { followDraft } from "./draftFiles";
import { draftOf, hasDraft, isBlank, moveDraft, startDraft, useDrafts } from "./drafts";
import { passField, toField } from "./fieldFocus";
import { machineName } from "./machines";
import { agentsOn, choose, readInstalled, useAgents } from "./models";
import { firstAccess, pickWhere, readPicks } from "./picks";
import { changeSession, dropSession, onSessionsGone, onSessionsLost, putSession, relist, useSessions } from "./sessions";
import { pickOn, soon } from "./startPick";
import { openSession, sessionTab, useTabs, type TabSide } from "./tabs";
import { isOpen, openIn, swapTabs } from "./tabSwap";
import { awaitOne, changeUnsaid, forgetUnsaid, keepUnsaid, unsaidNow, useUnsaid, type Unsaid } from "./unsaid";
import { useWorkspaces } from "./workspaces";
import { readTrees } from "./worktrees";

/**
 * A new session is shown as soon as it is asked for, under an id of this window's, and made on its machine meanwhile. Once made it takes that
 * one's place (`become`): its tab, its words, its page, all but the id. Moving it to another machine or folder is making another in its place.
 */

/** Why each could not be made. */
export const useNotMade = create<Record<string, string>>()(() => ({}));

const sayNotMade = (id: string, problem: string | null) => useNotMade.setState(({ [id]: _, ...rest }) => (problem === null ? rest : { ...rest, [id]: problem }), true);

/** What is shown of one until its machine says it. */
function rowOf(id: string, { workspaceId, worktree, choice }: Unsaid): Session {
  const now = Date.now();
  return { id, workspaceId, kind: "terminal", name: UNNAMED, ...choice, providerSessionId: null, worktree, description: "", notifications: true, status: "idle", createdAt: now, updatedAt: now };
}

function show(id: string, unsaid: Unsaid) {
  placeSession(id, unsaid.envId);
  keepUnsaid(id, unsaid);
  putSession(rowOf(id, unsaid), null);
}

/** The page of a session is the same one while others take its place: by the first of them. */
const pages = new Map<string, string>();
export const pageOf = (id: string): string => pages.get(id) ?? id;

/** Those that are sent as soon as they are made. */
const eager = new Set<string>();

function become(from: string, to: string, next: Unsaid, row: Session) {
  const { envId } = unsaidNow(from)!;
  pages.set(to, pageOf(from));
  pages.delete(from);
  if (eager.delete(from)) eager.add(to);
  passField(from, to);
  keepUnsaid(to, next);
  putSession(row, next.made ? next.envId : null);
  moveDraft(from, to);
  followDraft(to, envId, next.envId);
  sayNotMade(from, null);
  forgetUnsaid(from);
  swapTabs(sessionTab(from).key, sessionTab(to));
  dropSession(from);
}

/** It is gone from here at once. One whose machine does not hear it now is kept, unseen, to be told later. */
function remove(id: string, unsaid: Unsaid) {
  forgetUnsaid(id);
  dropSession(id);
  if (!unsaid.made) return;
  client.request("session_delete", { id }, unsaid.envId).catch(() => {
    startDraft(id);
    keepUnsaid(id, { ...unsaid, listed: false });
  });
}

/** Says what it runs with, as it is about to be made. */
async function fit(id: string) {
  await soon(readPicks());
  const { envId, guess, choice } = unsaidNow(id) ?? {};
  if (!envId) return;
  const pick = await pickOn(envId, guess ? undefined : choice);
  if (!pick) throw new Error(`No agent is installed on ${machineName(envId)}`);
  const now = unsaidNow(id);
  // Picked meanwhile: it is told once it is made.
  if (!now || now.choice !== choice) return;
  const fits = { ...now.choice, ...pick, ...(guess && { autonomy: firstAccess() }) };
  changeUnsaid(id, { choice: fits });
  changeSession(id, (row) => ({ ...row, ...fits }));
}

const making = new Set<string>();

async function make(id: string) {
  const first = unsaidNow(id);
  if (!first || first.made || making.has(id)) return;
  const { workspaceId, envId } = first;
  making.add(id);
  sayNotMade(id, null);
  const answered = awaitOne(workspaceId, envId, UNNAMED);
  try {
    await fit(id);
    const asked = unsaidNow(id);
    if (!asked) return;
    const { provider, model, effort, serviceTier, autonomy } = asked.choice;
    const spec = { workspaceId, kind: "terminal", name: UNNAMED, provider, model, description: "", autonomy, worktree: asked.worktree, ...(effort && { effort }), ...(serviceTier && { serviceTier }) };
    const row = await client.request<Session>("session_create", spec, envId);
    const now = unsaidNow(id);
    // Closed, or moved, meanwhile.
    if (!now) return remove(row.id, { ...asked, made: true });
    become(id, row.id, { ...now, choice: choiceOf(row), made: true }, row);
    sendWaiting(row.id);
    // Another was picked meanwhile.
    if (now.choice !== asked.choice) await choose(row.id, () => now.choice);
    if (eager.delete(row.id)) send(row.id);
    if (!isOpen(row.id)) void settle(row.id);
  } catch (failure) {
    // The words are in the field still, to be sent when the person says so again.
    eager.delete(id);
    const link = linkOf(envId);
    if (unsaidNow(id)) sayNotMade(id, link && isOff(link) ? `${machineName(envId)} is off` : failureText(failure));
  } finally {
    making.delete(id);
    answered();
    relist([workspaceId]);
  }
}

/** Its tab was closed. With nothing written it goes, if crewd says that nothing is lost with it. */
async function settle(id: string) {
  const written = await hasDraft(id);
  const held = unsaidNow(id);
  if (!held || isOpen(id)) return;
  // What is written waits for it to be made.
  if (!held.made) return written ? undefined : remove(id, held);
  if (written) return changeUnsaid(id, { listed: true });
  const free = await client.request<boolean>("session_is_disposable", { id }, held.envId).catch(() => null);
  // Not known: it is asked again once its machine is back.
  if (free === null || isOpen(id) || !unsaidNow(id)) return;
  if (free) remove(id, held);
  else forgetUnsaid(id);
}

/** Its machine deleted it as it started. One that is open, or has something written, is made again. */
async function again(id: string) {
  const held = unsaidNow(id);
  if (!held) return;
  if (envsOf(held.workspaceId).length === 0 || (!isOpen(id) && !(await hasDraft(id)))) return remove(id, { ...held, made: false });
  changeUnsaid(id, { made: false });
  await make(id);
}

/** Tries again to make one, reaching for its machine now. */
export function tryAgain(id: string) {
  const { envId, made } = unsaidNow(id) ?? {};
  const link = envId && linkOf(envId);
  if (link && link.status !== "online") reconnect(link.id);
  if (made === false) void make(id);
}

/** Whether nothing is written in one, nor on its way. */
const isEmpty = (id: string) => {
  const draft = draftOf(useDrafts.getState(), id);
  return isBlank(draft) && draft.out.length === 0 && !eager.has(id);
};

/** One that waited since starts with what a new one would now, if nobody picked anything for it. */
async function freshen(id: string) {
  const { envId, choice, guess } = unsaidNow(id)!;
  const pick = guess && (await pickOn(envId));
  if (!pick || unsaidNow(id)?.choice !== choice) return;
  // With no model named it has its provider's own already.
  const next = { ...(pick.model || pick.provider !== choice.provider ? { ...choice, ...pick } : choice), autonomy: firstAccess() };
  if (samePick(next, choice) && next.autonomy === choice.autonomy) return;
  await choose(id, () => next);
  changeUnsaid(id, { guess: true });
}

/** Opens a new session, ready to write in. The one there is, while nothing is written in it. */
export function newSession(workspaceId: string, side?: TabSide) {
  const { rows } = useSessions.getState();
  // Without a row it is only waiting to be deleted.
  const mine = Object.entries(useUnsaid.getState()).flatMap(([id, one]) => (one.workspaceId === workspaceId && rows[id] ? [id] : []));
  // One that could not be made and was closed with something written is on no list: this is the way back to it.
  const held = mine.find(isEmpty) ?? mine.find((id) => !unsaidNow(id)!.made && !isOpen(id));
  const id = held ?? begin(workspaceId);
  openSession(workspaceId, id, side);
  toField(id);
  if (unsaidNow(id)!.made) void freshen(id);
  else void make(id);
}

function begin(workspaceId: string): string {
  const id = crypto.randomUUID();
  const { env } = startOf(workspaceId);
  const { installed } = agentsOn(useAgents.getState(), env);
  const choice = { ...(pickWhere(installed) ?? pickWhere(null)!), autonomy: firstAccess() };
  startDraft(id);
  show(id, { workspaceId, envId: env, worktree: null, choice, guess: true, made: false, listed: false });
  return id;
}

/** Where a session nothing was said in works, whoever made it. */
function heldOf(id: string): Unsaid | null {
  const row = useSessions.getState().rows[id];
  if (!row) return null;
  return unsaidNow(id) ?? { workspaceId: row.workspaceId, envId: envOfSession(id), worktree: row.worktree, choice: choiceOf(row), guess: false, made: true, listed: true };
}

/** Moves it to another machine or folder, with what is written: another one, made there, takes its place. Its field has the keys again. */
export async function placeNew(id: string, where: { envId: string; worktree: string | null }) {
  toField(id);
  await openChatDraft(id);
  const held = heldOf(id);
  if (!held || (held.envId === where.envId && held.worktree === where.worktree)) return;
  if (!unsaidNow(id)) keepUnsaid(id, held);
  if (held.envId !== where.envId) pickStart(held.workspaceId, where.envId);
  const next = crypto.randomUUID();
  const unsaid = { ...held, ...where, made: false, listed: false };
  placeSession(next, where.envId);
  become(id, next, unsaid, rowOf(next, unsaid));
  if (held.made) remove(id, held);
  await make(next);
}

/** Sends what is written, as soon as there is a session to send it to. */
export function sendWritten(id: string) {
  if (unsaidNow(id)?.made !== false) return send(id);
  if (isBlank(draftOf(useDrafts.getState(), id))) return;
  eager.add(id);
  tryAgain(id);
}

export function startNewSessions() {
  for (const [id, unsaid] of Object.entries(useUnsaid.getState())) {
    show(id, unsaid);
    void openChatDraft(id);
  }
  onSessionsLost((ids) => ids.forEach((id) => void again(id)));
  onSessionsGone((ids) => {
    for (const id of ids) {
      forgetUnsaid(id);
      pages.delete(id);
    }
  });
  useSessions.subscribe(({ rows }, before) => {
    if (rows === before.rows) return;
    // Something was said in it another way, or it was given a name.
    for (const id of Object.keys(useUnsaid.getState())) if (rows[id] && (!saysNothing(rows[id]) || rows[id].name !== UNNAMED)) forgetUnsaid(id);
  });
  useTabs.subscribe(({ strips }, before) => {
    if (strips === before.strips) return;
    const ids = Object.keys(useUnsaid.getState());
    if (ids.length === 0) return;
    const [now, was] = [openIn(strips), openIn(before.strips)];
    for (const id of ids) if (was.has(id) && !now.has(id)) void settle(id);
  });
  onConnected((env) => {
    for (const [id, { envId, made, listed }] of Object.entries(useUnsaid.getState())) {
      if (envId !== env) continue;
      if (!made) void make(id);
      else if (!listed && !isOpen(id)) void settle(id);
    }
  });
  useWorkspaces.subscribe(({ list, activeId }, before) => {
    if (list !== before.list)
      for (const [id, { workspaceId }] of Object.entries(useUnsaid.getState())) {
        const now = newIdOf(workspaceId);
        if (!now) continue;
        changeUnsaid(id, { workspaceId: now });
        changeSession(id, (row) => ({ ...row, workspaceId: now }));
      }
    if (activeId && activeId !== before.activeId) requestIdleCallback(() => readAhead(activeId));
  });
}

/** What a new session in a workspace asks for, so that it is known by then. */
function readAhead(workspaceId: string) {
  const { env } = startOf(workspaceId);
  void readPicks();
  if (!agentsOn(useAgents.getState(), env).installed) void readInstalled(env);
  void readTrees(workspaceId, env);
}
