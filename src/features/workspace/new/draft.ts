import { create } from "zustand";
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
import { keepThroughReload } from "../../../state/keepThroughReload";
import { isHere, machineChoices, machineName, type MachineChoices } from "../../../state/machines";
import { newSession } from "../../../state/newSessions";
import { activateWorkspace, listWorkspace, saveWorkspaceImage } from "../../../state/workspaces";
import { closeNewWorkspace, isMaking, onOpened, openNewWorkspace } from "./open";

/** What is asked, in its order. */
export type Step = "name" | "files" | "connectors";
export type AddFrom = "github" | "folders";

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
  drafts: Draft[];
  /** The machines picked, by the ids of their choices; null while nobody picked: this one. */
  machines: string[] | null;
  /** The accounts turned on or off by hand. The rest are as any new workspace gets them. */
  accounts: Record<string, boolean>;
  /** How many are being looked at before they are listed. */
  adding: number;
  /** `made`: there is a workspace, so what was in here is forgotten the next time it opens. */
  stage: "draft" | "creating" | "made";
  /** The one that was made. */
  made: string | null;
  problem: string | null;
  notice: string | null;
  /** Open in the question about its files, to add from. */
  page: AddFrom | null;
  /** Asked whether to let go of it, on the way out. */
  asking: boolean;
};

const EMPTY: NewWorkspace = {
  step: "name",
  asks: null,
  back: false,
  typed: null,
  image: null,
  words: "",
  drafts: [],
  machines: null,
  accounts: {},
  adding: 0,
  stage: "draft",
  made: null,
  problem: null,
  notice: null,
  page: null,
  asking: false,
};

/** A workspace that is not made yet. It outlives its page: only the person lets go of it. */
export const useDraft = create<NewWorkspace>()(() => EMPTY);

const { getState: get } = useDraft;
/** Any change but its own takes away what was said of the last one. */
const set = (change: Partial<NewWorkspace>) => useDraft.setState({ problem: null, notice: null, asking: false, ...change });

onOpened(() => set(get().stage === "made" ? EMPTY : { page: null }));

export const nameOf = ({ typed, drafts }: NewWorkspace): string => typed ?? drafts[0]?.found.name ?? "";

export const canCreate = (draft: NewWorkspace): boolean => draft.stage === "draft" && draft.adding === 0 && nameOf(draft).trim() !== "";

/** Whether leaving would lose something. */
const isTouched = (draft: NewWorkspace): boolean => draft.stage === "draft" && (nameOf(draft).trim() !== "" || draft.image !== null || draft.drafts.length > 0);

export const typeName = (typed: string) => set({ typed });

keepThroughReload(
  "new-workspace",
  () => (isTouched(get()) ? { ...get(), adding: 0, asking: false, page: null, problem: null, notice: null } : null),
  (kept: NewWorkspace) => useDraft.setState(kept),
);
const ORDER: readonly Step[] = ["name", "files", "connectors"];
export const goToStep = (step: Step) => set({ step, page: null, back: ORDER.indexOf(step) < ORDER.indexOf(get().step) });
export const leaveName = (asks: boolean) => {
  set({ asks });
  goToStep("files");
};
export const showPage = (page: AddFrom | null) => set({ page, back: page === null });
export const say = (problem: string | null) => set({ problem });
export const removeDraft = (draft: Draft) => set({ drafts: get().drafts.filter((other) => other !== draft) });
export const turnAccount = (id: string, on: boolean) => set({ accounts: { ...get().accounts, [id]: on } });

/** The person's way out. What was typed is asked about; one on its way is made all the same. */
export function leaveDraft() {
  if (isTouched(get())) return void useDraft.setState({ asking: true });
  if (get().stage === "draft") set(EMPTY);
  closeNewWorkspace();
}
export const stayInDraft = () => useDraft.setState({ asking: false });
export function discardDraft() {
  set(EMPTY);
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
      const found = await client.request<RepoInspected>("workspace_repo_inspect", source, envId);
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

/** Puts it in, or takes it out when it is there. */
export async function toggleSource(source: RepoSource) {
  const held = get().drafts.find((draft) => isFrom(draft, source));
  if (held) removeDraft(held);
  else await addSources([source]);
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

/** Dropped on the window: a folder goes in the list, and an image is the workspace's. */
export async function drop(transfer: DataTransfer) {
  if (get().stage !== "draft") return;
  // Read now: the browser empties it as soon as this waits for anything.
  const dropped = [...transfer.items].flatMap((item) => {
    const file = item.getAsFile();
    return file ? [{ file, folder: item.webkitGetAsEntry()?.isDirectory ?? false }] : [];
  });
  const image = dropped.find((one) => !one.folder);
  if (image) await takeImage(image.file);
  const folders = dropped.filter((one) => one.folder);
  if (folders.length === 0) return;
  const envId = askedEnv();
  if (await isHere(envId)) await addSources(folders.map(({ file }) => ({ path: pathForFile(file) })));
  else say(`${machineName(envId)} can’t open a folder of this computer`);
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
  const name = nameOf(draft).trim();
  const choices = machineChoices();
  const source = sourceEnv(draft, choices);
  set({ stage: "creating" });

  let made: Workspace;
  let envId: string;
  try {
    ({ made, envId } = await make(
      name,
      drafts.map((one) => one.source),
      choices,
    ));
  } catch (error) {
    if (!isMaking()) openNewWorkspace();
    set({ stage: "draft", problem: failureText(error) });
    return;
  }

  const { id } = made;
  const upload = image === "initials" ? null : image && "upload" in image ? image.upload : drawnUpload(image?.words ?? name);
  const lost = await unsaved({
    picture: upload && (() => saveWorkspaceImage(id, upload, envId)),
    connectors: Object.keys(accounts).length > 0 && (() => bindWorkspace(source, id, accounts)),
  });
  listWorkspace(made);
  const waiting = isMaking();
  if (waiting) activateWorkspace(id);
  // There is something to read before it goes.
  else if (lost.length > 0) openNewWorkspace();
  set({ stage: "made", made: id, problem: lost.length > 0 ? `“${name}” was created, but its ${new Intl.ListFormat("en").format(lost)} could not be saved` : null });
  if (waiting && lost.length === 0) goInside();
}

/** Into the one that was made, on something to write in. */
export function goInside() {
  const { made } = get();
  if (!made) return;
  activateWorkspace(made);
  // First: what is under this page takes no keys.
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
