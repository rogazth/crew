import { create } from "zustand";
import type { Brought } from "../../../kit/drop";
import { client } from "../../../lib/client";
import { centralOf, heardOf, LOCAL, nodeOf } from "../../../lib/client/registry";
import { drawnPicture, drawnUpload } from "../../../lib/drawnPicture";
import { failureText } from "../../../lib/failure";
import { open as openSystemWindow, pathForFile } from "../../../lib/host";
import { pickImage, readUpload } from "../../../lib/iconUpload";
import { addDraft, isFrom, isOnDisk, type Draft } from "../../../lib/newWorkspace";
import type { CentralRepo, IconUpload, RepoInspected, RepoSource } from "../../../lib/protocol";
import type { Workspace } from "../../../lib/types";
import { bindWorkspace } from "../../../state/connectors";
import { foundOwn, isOwn } from "../../../state/gitAccounts";
import { keepThroughReload } from "../../../state/keepThroughReload";
import { isHere, machineChoices, machineName, type MachineChoices } from "../../../state/machines";
import { newSession } from "../../../state/newSessions";
import { closeSettings } from "../../../state/settings";
import { addFolder } from "../../../state/workspaceFolders";
import { saveProfile } from "../../../state/workspaceProfile";
import { activateWorkspace, listWorkspace, saveWorkspaceImage } from "../../../state/workspaces";
import { closeNewWorkspace, isMaking, onOpened, openNewWorkspace } from "./open";

/** What is asked, in its order. */
export type Step = "name" | "context" | "connectors";
const ORDER: readonly Step[] = ["name", "context", "connectors"];
export type AddFrom = "repository" | "folders";

/** Its picture: one that words draw, an image of the person's, or its initials. */
export type Picture = { words: string } | { upload: IconUpload; url: string } | "initials";

export type NewWorkspace = {
  step: Step;
  /** Whether there is a question about connectors. Settled as the first one is left, so the number of them holds from there. */
  asks: boolean | null;
  /** It is come back to, so it comes from the other side. */
  back: boolean;
  /** The name the person typed; null while the first folder names it. */
  typed: string | null;
  /** The one that was picked; null while its name draws it. */
  image: Picture | null;
  /** The name as it draws it: a moment after it is typed. */
  words: string;
  /** What the work is, as the person tells it: its description. */
  about: string;
  drafts: Draft[];
  /** The machines picked, by the ids of their choices; null while nobody picked: this one. */
  machines: string[] | null;
  /** The accounts turned on or off by hand. The rest are as any new workspace gets them. */
  accounts: Record<string, boolean>;
  /** How many are being looked at before they are listed. */
  adding: number;
  /** `made`: there is a workspace; `left`: it was let go of. What was in here is then seen as it goes, and forgotten the next time it opens. */
  stage: "draft" | "creating" | "made" | "left";
  /** The one that was made. */
  made: string | null;
  problem: string | null;
  notice: string | null;
  /** Open in the question about its context, to add from. */
  page: AddFrom | null;
  /** What is chosen there, and not in it yet. */
  picks: RepoSource[];
  /** Something was just put in from there: what is pressed again meanwhile was meant for that. */
  settling: boolean;
};

const EMPTY: NewWorkspace = {
  step: "name",
  asks: null,
  back: false,
  typed: null,
  image: null,
  words: "",
  about: "",
  drafts: [],
  machines: null,
  accounts: {},
  adding: 0,
  stage: "draft",
  made: null,
  problem: null,
  notice: null,
  page: null,
  picks: [],
  settling: false,
};

/** A workspace that is not made yet. */
export const useDraft = create<NewWorkspace>()(() => EMPTY);

const { getState: get } = useDraft;
/** Any change but its own takes away what was said of the last one. */
const set = (change: Partial<NewWorkspace>) => useDraft.setState({ problem: null, notice: null, ...change });

let went = false;
/** Whether its dialog closed for the one that was made. */
export const wentInside = () => went;

onOpened(() => {
  went = false;
  set(["made", "left"].includes(get().stage) ? EMPTY : { page: null, picks: [] });
});

export const nameOf = ({ typed, drafts }: NewWorkspace): string => typed ?? drafts[0]?.found.name ?? "";

export const canCreate = (draft: NewWorkspace): boolean => draft.stage === "draft" && draft.adding === 0 && !draft.settling && nameOf(draft).trim() !== "";

/** Whether leaving would lose something. */
const isTouched = (draft: NewWorkspace): boolean => draft.stage === "draft" && (nameOf(draft).trim() !== "" || draft.image !== null || draft.about.trim() !== "" || draft.drafts.length > 0);

export const typeName = (typed: string) => set({ typed });
export const typeAbout = (about: string) => set({ about });

keepThroughReload(
  "new-workspace",
  () => (isTouched(get()) ? { ...get(), adding: 0, page: null, picks: [], settling: false, problem: null, notice: null } : null),
  // One kept by a window from before this one may lack something, or be on a step that is called something else now.
  (kept: NewWorkspace) => useDraft.setState({ ...EMPTY, ...kept, step: ORDER.includes(kept.step) ? kept.step : "context" }),
);
export const goToStep = (step: Step) => set({ step, page: null, picks: [], back: ORDER.indexOf(step) < ORDER.indexOf(get().step) });
export const leaveName = (asks: boolean) => {
  set({ asks });
  goToStep("context");
};
export const showPage = (page: AddFrom | null) => set({ page, picks: [], back: page === null });
export const say = (problem: string | null) => set({ problem });
export const removeDraft = (draft: Draft) => set({ drafts: get().drafts.filter((other) => other !== draft) });
export const turnAccount = (id: string, on: boolean) => set({ accounts: { ...get().accounts, [id]: on } });

/** The person's way out, which asks nothing: what was typed goes. One on its way is made all the same. */
export function leaveDraft() {
  const draft = get();
  if (draft.stage === "draft") discardDraft();
  else if (draft.stage === "made") goInside();
  else closeNewWorkspace();
}
function discardDraft() {
  useDraft.setState({ stage: "left" });
  closeNewWorkspace();
}

/* Its picture. */

/** How long a name rests before it draws its picture, so one does not flicker by with each letter. */
const REST_MS = 220;
let resting: ReturnType<typeof setTimeout> | undefined;
useDraft.subscribe((now, before) => {
  const name = nameOf(now).trim();
  if (name === nameOf(before).trim()) return;
  clearTimeout(resting);
  if (!name) return useDraft.setState({ words: "" });
  resting = setTimeout(() => useDraft.setState({ words: name }), REST_MS);
});

export const pickPicture = (image: Picture | null) => set({ image });

/** To draw; null while it has none, or for its initials. */
export function pictureOf({ image, words }: Pick<NewWorkspace, "image" | "words">): string | null {
  if (image === "initials") return null;
  if (image && "url" in image) return image.url;
  const drawn = image?.words ?? words;
  return drawn ? drawnPicture(drawn) : null;
}

export async function chooseImage() {
  const file = await pickImage();
  if (file) await takeImage(file);
}

async function takeImage(file: File) {
  try {
    const upload = await readUpload(file);
    set({ image: { upload, url: `data:${upload.mime};base64,${upload.data}` } });
  } catch (error) {
    say(failureText(error));
  }
}

/* The machines. */

/** The ones it goes on. A folder is on this one, so with one the workspace is too. */
export function machinesOf({ machines, drafts }: Pick<NewWorkspace, "machines" | "drafts">, { several, list }: MachineChoices): string[] {
  const picked = list.filter((one) => machines?.includes(one.id) && !(several && one.blocked)).map((one) => one.id);
  const here = list.find((one) => one.local)?.id;
  if (!here) return picked;
  if (several && drafts.some(isOnDisk)) return [...new Set([here, ...picked])];
  return picked.length > 0 ? picked : [here];
}

/** The machine whose folders and GitHub it starts from: the one it is for, or in a shared list this one. */
export function sourceEnv(draft: Pick<NewWorkspace, "machines" | "drafts">, choices: MachineChoices): string {
  return choices.several ? LOCAL : (machinesOf(draft, choices)[0] ?? LOCAL);
}
const askedEnv = () => sourceEnv(get(), machineChoices());

export function pickMachine(id: string) {
  const { machines, drafts } = get();
  const choices = machineChoices();
  const on = machinesOf({ machines, drafts }, choices);
  if (choices.several) return set({ machines: on.includes(id) ? on.filter((other) => other !== id) : [...on, id] });
  const before = sourceEnv({ machines, drafts }, choices);
  if (id === before) return;
  // What is on the other's disk stays there; an address is as good from this one.
  const lost = drafts.filter(isOnDisk);
  const where = machineName(before);
  const notice = lost.length === 0 ? null : lost.length === 1 ? `“${lost[0]!.found.name}” was taken out: it is on ${where}` : `${lost.length} folders were taken out: they are on ${where}`;
  set({ machines: [id], drafts: drafts.filter((draft) => !isOnDisk(draft)), notice });
}

/* What it starts with. */

/** Each checked and listed in its turn. Whether all of them are in. */
export async function addSources(sources: RepoSource[]): Promise<boolean> {
  const envId = askedEnv();
  const problems: string[] = [];
  set({ adding: get().adding + 1 });
  for (const source of sources) {
    try {
      const found = isOwn(source) ? foundOwn(source) : await client.request<RepoInspected>("workspace_repo_inspect", source, envId);
      // Another machine was picked meanwhile: that folder is not on it.
      if (source.path && envId !== askedEnv()) continue;
      const next = addDraft(get().drafts, { source, found });
      if ("problem" in next) problems.push(next.problem);
      // An emptied name is nobody's: what was added may give it one again.
      else set({ drafts: next.list, typed: get().typed?.trim() ? get().typed : null });
    } catch (error) {
      problems.push(failureText(error));
    }
  }
  set({ adding: get().adding - 1, problem: problems.join("\n") || null });
  return problems.length === 0;
}

/** Chosen, or no longer. Of folders only one is, by its name on what links it. */
export function pick(source: RepoSource, one: boolean) {
  const { picks } = get();
  const held = picks.filter((other) => !isSame(other, source));
  set({ picks: held.length < picks.length ? held : one ? [source] : [...picks, source] });
}
export const letGo = () => set({ picks: [] });
export const isSame = (a: RepoSource, b: RepoSource): boolean => a.url === b.url && a.path === b.path;

/** How long after something is put in the second press of a double one may come. */
const SETTLE_MS = 500;

/** Puts them in, and goes back to the question they are for. What can't be is said there, and stays chosen. */
export async function putIn(sources: RepoSource[]) {
  const { page, adding } = get();
  if (!page || adding > 0) return;
  const done = await addSources(sources);
  // They went back meanwhile.
  if (get().page !== page) return;
  if (!done) return useDraft.setState(({ picks, drafts }) => ({ picks: picks.filter((one) => !drafts.some((draft) => isFrom(draft, one))) }));
  set({ page: null, picks: [], back: true, settling: true });
  setTimeout(() => useDraft.setState({ settling: false }), SETTLE_MS);
}

/** The system's own window, where it shows the folders that machine sees; a list of them anywhere else. */
export async function chooseFolders() {
  if (!(await isHere(askedEnv()))) return showPage("folders");
  try {
    const picked = await openSystemWindow({ directory: true, multiple: true });
    const paths = typeof picked === "string" ? [picked] : (picked ?? []);
    if (paths.length > 0) await addSources(paths.map((path) => ({ path })));
  } catch (error) {
    say(failureText(error));
  }
}

/** Dropped on the window: a folder goes in the list, and an image is the workspace's. Whether a folder was added. */
export async function drop({ files: [image], folders }: Brought): Promise<boolean> {
  if (get().stage !== "draft") return false;
  if (image) await takeImage(image);
  if (folders.length === 0) return false;
  const envId = askedEnv();
  if (await isHere(envId)) return addSources(folders.map((folder) => ({ path: pathForFile(folder) })));
  say(`${machineName(envId)} can’t open a folder of this computer`);
  return false;
}

/* Making it. */

/** Made, and the machine that keeps what is its own: its image. */
async function make(name: string, repos: RepoSource[], choices: MachineChoices): Promise<{ made: Workspace; envId: string }> {
  const central = choices.several ? centralOf(LOCAL) : null;
  if (!central) {
    const envId = askedEnv();
    return { made: await client.request<Workspace>("workspace_create_new", { name, repos }, envId), envId };
  }
  const machines = machinesOf(get(), choices);
  const sources = await client.request<CentralRepo[]>("central_sources", { repos }, LOCAL);
  const made = await client.request<Workspace>("central_workspace_create", { name, repos: sources, machines }, central);
  await heardOf(made.id);
  const here = nodeOf(LOCAL);
  if (!here || !machines.includes(here)) return { made, envId: central };
  // This one's folder first, so it opens ready. Made is made: a machine that can't yet tries again by itself.
  const ready = await client.request<Workspace>("workspace_prepare", { id: made.id }, LOCAL).catch(() => made);
  return { made: ready, envId: central };
}

/** Makes it, and goes to it. It goes on if the person leaves meanwhile, and opens again only to say what went wrong. */
export async function createWorkspace() {
  const draft = get();
  if (!canCreate(draft)) return;
  const { drafts, image, accounts } = draft;
  const description = draft.about.trim();
  const sources = drafts.map((one) => one.source);
  const name = nameOf(draft).trim();
  const choices = machineChoices();
  const source = sourceEnv(draft, choices);
  set({ stage: "creating" });

  let made: Workspace;
  let envId: string;
  try {
    ({ made, envId } = await make(
      name,
      sources.filter((one) => !isOwn(one)),
      choices,
    ));
  } catch (error) {
    if (!isMaking()) openNewWorkspace();
    set({ stage: "draft", problem: failureText(error) });
    return;
  }

  const { id } = made;
  for (const one of sources.filter(isOwn)) await addFolder(id, one, envId);
  const upload = image === "initials" ? null : image && "upload" in image ? image.upload : drawnUpload(image?.words ?? name);
  const lost = await unsaved({
    picture: upload && (() => saveWorkspaceImage(id, upload, envId)),
    description: description !== "" && (() => saveProfile(id, { description }, envId)),
    connectors: Object.keys(accounts).length > 0 && (() => bindWorkspace(source, id, accounts)),
  });
  listWorkspace(made);
  const waiting = isMaking();
  if (waiting) activateWorkspace(id);
  // There is something to read before it goes.
  else if (lost.length > 0) openNewWorkspace();
  set({ stage: "made", made: id, problem: lost.length > 0 ? `“${name}” was created, but its ${new Intl.ListFormat("en").format(lost)} could not be saved` : null });
  if (!waiting || lost.length > 0) return;
  // It is seen to be done.
  await new Promise((done) => setTimeout(done, MADE_MS));
  if (get().made === id && isMaking()) goInside();
}

const MADE_MS = 850;

/** Into the one that was made, on something to write in. */
export function goInside() {
  const { made } = get();
  if (!made) return;
  went = true;
  activateWorkspace(made);
  // They may have asked for it from there.
  closeSettings();
  closeNewWorkspace();
  newSession(made);
}

/** Saves each, and answers with the ones that could not be. */
async function unsaved(saves: Record<string, false | null | (() => Promise<unknown>)>): Promise<string[]> {
  const asked = Object.entries(saves).flatMap(([what, save]) => (save ? [{ what, done: save() }] : []));
  const ended = await Promise.allSettled(asked.map((one) => one.done));
  return ended.flatMap((end, at) => {
    if (end.status === "fulfilled") return [];
    console.warn(`new workspace: its ${asked[at]!.what} could not be saved`, end.reason);
    return [asked[at]!.what];
  });
}
