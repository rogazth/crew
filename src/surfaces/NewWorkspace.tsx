// "New workspace": a pane of smoked glass with the workspace's face in a glass ball, the initials its place in the
// rail will show or an image of the person's, beside a sheet with its name and the folders and repositories it
// starts with. Only the name is needed, and the first thing added gives it one until the person types theirs. What
// was added scrolls between the name and Create, which stay. What it is about, its rules and its accounts are for its
// settings.
// Everything is a draft until Create; a close keeps the draft for the next "New workspace" without asking.
import { ChevronDownIcon, FolderIcon, GitBranchIcon, ImageIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { TailFirst } from "../chrome/FolderPath";
import { InkButton, Pill, RoundButton } from "../chrome/glass";
import { ROW_VALUE } from "../chrome/kit";
import { MachineMenu } from "../chrome/MachineMenu";
import { useNewMachines, type NewMachine } from "../hooks/useMachinesOf";
import { useModal } from "../hooks/useModal";
import { useSharesList } from "../hooks/useRepoMachines";
import type { useSettingsDialog } from "../hooks/useSettingsDialog";
import * as api from "../lib/api";
import { LOCAL, centralOf, heardOf, linkOf, nodeOf } from "../lib/client/registry";
import { failureText } from "../lib/failure";
import { setUp } from "../lib/machineSetup";
import { open, pathForFile } from "../lib/host";
import { addDraft, addressOf, nameProblem, type Draft } from "../lib/newWorkspace";
import type { RepoSource } from "../lib/protocol";
import { machinesText } from "../lib/workspaceMachines";
import { keyOf } from "../lib/repoFinder";
import type { Workspace } from "../lib/types";
import { mimeOf, problemOf, readUpload, upload, UPLOAD_TYPES } from "../lib/workspaceIcons";
import { shortenPath, workspaceMark } from "../lib/workspaces";
import type { AddFailure } from "./AddRepository";
import { GithubPage } from "./GithubPage";

export type Frame = Pick<ReturnType<typeof useSettingsDialog>, "leaving" | "backdrop" | "panel">;

/** An image picked for it: the file to upload, and the same as the ball draws it. */
type Picked = { file: File; url: string };

/** What was in it when it closed, by the machine it was for. Lives as long as the window: a reload forgets it. */
type Kept = { typed: string | null; image: Picked | null; drafts: Draft[]; on: string[] | null };
const kept = new Map<string, Kept>();

export function NewWorkspace({
  frame,
  envId,
  onCreated,
  onClose,
}: {
  frame: Frame;
  /** This Mac, or a machine that shares no list with it. */
  envId: string;
  /** Made; `imageProblem`, why its image wasn't saved. */
  onCreated: (workspace: Workspace, imageProblem: string | null) => void;
  onClose: () => void;
}) {
  const { leaving, backdrop, panel } = frame;
  const [back] = useState(() => kept.get(envId));
  // The name the person typed; null while the first thing added names it.
  const [typed, setTyped] = useState<string | null>(back?.typed ?? null);
  const [image, setImage] = useState<Picked | null>(back?.image ?? null);
  const [drafts, setDrafts] = useState<Draft[]>(back?.drafts ?? []);
  /** The machines it goes on, by the ids they give themselves; null while no one chose: this Mac. */
  const [chosen, setChosen] = useState<string[] | null>(back?.on ?? null);
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The GitHub list is over the sheet: what it covers takes no focus. */
  const [finding, setFinding] = useState(false);
  /** Something is being dragged over the window. */
  const [over, setOver] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const fromGithub = useRef<HTMLButtonElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const local = envId === LOCAL;
  const shares = useSharesList();
  // Said under the name when it will only be on another machine.
  const machine = local ? null : (linkOf(envId)?.name ?? null);
  const machines = useNewMachines();
  const choices = local ? machines : [];
  const folders = drafts.some((draft) => draft.source.path);
  // A folder is on this Mac, so with one the workspace is too.
  const on = choices.filter((one) => !one.blocked && (chosen ? chosen.includes(one.node) || (one.local && folders) : one.local)).map((one) => one.node);
  const name = typed ?? drafts[0]?.found.name ?? "";
  const nameless = nameProblem(name) !== null;

  useModal(panel);
  // After useModal, which notes what had the focus to give it back.
  useEffect(() => nameField.current?.focus({ preventScroll: true }), []);

  // Back from the GitHub list, the focus is on what opened it.
  const found = useRef(false);
  useEffect(() => {
    if (!finding && found.current) fromGithub.current?.focus({ preventScroll: true });
    found.current = finding;
  }, [finding]);

  // The see-through chrome turns solid under the veil's blur (index.css).
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.glassVeil = "";
    return () => void delete root.dataset.glassVeil;
  }, []);

  // What was just added is at the end of the list, with the ways to add more; a problem takes room from it.
  const listed = useRef(drafts.length);
  useEffect(() => {
    if (problem || drafts.length > listed.current) scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
    listed.current = drafts.length;
  }, [problem, drafts.length]);

  /** Each checked and listed in order, so the same repository twice, in two spellings, is said; what wasn't listed comes back. */
  async function add(sources: RepoSource[]): Promise<AddFailure[]> {
    setAdding(true);
    setProblem(null);
    const failed: AddFailure[] = [];
    try {
      for (const source of sources) {
        try {
          const draft: Draft = { source, found: await api.inspectRepo(source, envId) };
          // Against the list as it is by now: one can be removed while another is checked.
          const next = addDraft(await latest(setDrafts), draft);
          if ("problem" in next) failed.push({ source, problem: next.problem });
          else setDrafts((prev) => [...prev, draft]);
        } catch (error) {
          failed.push({ source, problem: failureText(error) });
        }
      }
      // An emptied name is nobody's: what was added may give it one again.
      setTyped((prev) => (prev?.trim() ? prev : null));
      return failed;
    } finally {
      setAdding(false);
    }
  }

  async function addFolders(paths: string[]) {
    const failed = await add(paths.map((path) => ({ path })));
    if (failed.length) setProblem(failed.map((one) => one.problem).join("\n"));
  }

  async function chooseFolders() {
    const picked = await open({ directory: true, multiple: true });
    const paths = typeof picked === "string" ? [picked] : (picked ?? []);
    if (paths.length) await addFolders(paths);
  }

  async function pickImage(file: File | undefined) {
    if (!file) return;
    try {
      const { mime, data } = await readUpload(file);
      setImage({ file, url: `data:${mime};base64,${data}` });
      setProblem(null);
    } catch (error) {
      setProblem(failureText(error));
    }
  }

  async function create() {
    if (creating || adding || nameless) return;
    setCreating(true);
    setProblem(null);
    let workspace: Workspace;
    try {
      workspace = await makeWorkspace(
        name.trim(),
        drafts.map((draft) => draft.source),
        envId,
        on,
      );
    } catch (error) {
      setProblem(failureText(error));
      setCreating(false);
      // Create lost the focus while it worked: on the name, Enter tries again and Escape closes.
      nameField.current?.focus({ preventScroll: true });
      return;
    }
    kept.delete(envId);
    if (image) await upload(workspace.id, image.file);
    onCreated(workspace, image ? problemOf(workspace.id) : null);
  }

  const leave = () => {
    if (creating) return;
    if (typed?.trim() || image || drafts.length) kept.set(envId, { typed, image, drafts, on: chosen });
    else kept.delete(envId);
    onClose();
  };

  // Dropped anywhere on the window: an image is its face, a folder on this Mac goes in. Neither reaches what is under it.
  const drag = {
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      setOver(true);
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.relatedTarget) setOver(false);
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setOver(false);
      if (creating) return;
      const files = [...event.dataTransfer.files];
      const face = files.find((file) => UPLOAD_TYPES.split(",").includes(mimeOf(file)));
      if (face) void pickImage(face);
      const paths = local ? files.filter((file) => file !== face).map(pathForFile).filter(Boolean) : [];
      if (paths.length) void addFolders(paths);
    },
  };

  return createPortal(
    <div role="presentation" className={`fixed inset-0 z-50 ${leaving ? "pointer-events-none" : ""}`} onMouseDown={leave} {...drag}>
      <div ref={backdrop} className="crew-glass-veil absolute inset-0" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="New workspace"
        tabIndex={-1}
        inert={leaving}
        data-over={over || undefined}
        // Its top runs under the tab bar's window drag, which would take the clicks meant for it.
        data-tauri-drag-region="false"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
          event.stopPropagation();
          leave();
        }}
        className="crew-glass absolute top-1/2 left-1/2 grid h-[392px] max-h-[calc(100vh-32px)] w-[700px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 grid-cols-[290px_minmax(0,1fr)] outline-none max-[760px]:h-[578px] max-[760px]:w-[400px] max-[760px]:grid-cols-1 max-[760px]:grid-rows-[230px_minmax(0,1fr)]"
      >
        <div inert={finding} className="relative flex flex-col items-center justify-center text-white">
          <button
            type="button"
            aria-label={image ? "Change image" : "Add image"}
            onClick={() => picker.current?.click()}
            className="crew-glass-ball mt-6 size-[184px] max-[760px]:mt-2 max-[760px]:size-[132px]"
          >
            <Face name={name} image={image?.url ?? null} />
          </button>
          <button
            type="button"
            onClick={() => (image ? setImage(null) : picker.current?.click())}
            className="mt-7 h-7 rounded-full px-3 text-[12.5px] font-medium outline-none hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white max-[760px]:mt-4"
          >
            {image ? "Remove image" : "Add image"}
          </button>
          <input
            ref={picker}
            type="file"
            accept={UPLOAD_TYPES}
            hidden
            onChange={(event) => {
              void pickImage(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </div>
        <div className="crew-glass-sheet relative my-2 mr-2 overflow-hidden rounded-[19px] max-[760px]:mt-0 max-[760px]:ml-2">
          <RoundButton inert={finding} icon={XIcon} label="Close" className="absolute top-3.5 right-3.5 z-10" onClick={leave} />
          <div inert={finding} className="flex h-full flex-col">
            <div className="flex shrink-0 flex-col px-[22px] pt-[22px] pb-1.5">
              <input
                ref={nameField}
                aria-label="Workspace name"
                placeholder="Workspace name"
                value={name}
                maxLength={80}
                spellCheck={false}
                onChange={(event) => {
                  setTyped(event.target.value);
                  setProblem(null);
                }}
                onKeyDown={(event) => pressedEnter(event) && void create()}
                className="mr-8 h-10 min-w-0 bg-transparent text-[25px] font-semibold tracking-[-0.026em] text-ellipsis outline-none placeholder:font-medium"
              />
              {machine && (
                <p data-machine className="truncate text-[12.5px] text-text-muted">
                  On {machine}
                </p>
              )}
            </div>
            <div ref={scroller} data-scroller className="crew-glass-scroll min-h-0 flex-1 overflow-y-auto px-[22px] pb-1">
              {drafts.length > 0 && (
                <ul aria-label="Folders and repositories" className="mb-2">
                  {drafts.map((draft) => (
                    <DraftRow
                      key={draft.source.url ?? draft.source.path}
                      draft={draft}
                      onlyHere={local && shares && draft.found.key === null}
                      twin={drafts.some((other) => other !== draft && sameTitle(other, draft))}
                      onRemove={() => {
                        setDrafts((prev) => prev.filter((other) => other !== draft));
                        setProblem(null);
                        // The button goes with its row: the dialog keeps the focus, and with it Escape.
                        panel.current?.focus({ preventScroll: true });
                      }}
                    />
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                {local && (
                  <Pill icon={FolderIcon} onClick={() => void chooseFolders()}>
                    Add folder
                  </Pill>
                )}
                <Pill ref={fromGithub} icon={GitBranchIcon} onClick={() => setFinding(true)}>
                  From GitHub
                </Pill>
              </div>
            </div>
            <div className="flex shrink-0 flex-col gap-2.5 px-[22px] pt-4 pb-5">
              {problem && (
                <p data-error role="alert" className="max-h-[68px] overflow-y-auto text-[12.5px] leading-[17px] break-words whitespace-pre-line text-danger">
                  {problem}
                </p>
              )}
              {choices.length > 0 && (
                <MachinePicks
                  machines={choices}
                  on={on}
                  folders={folders}
                  onChange={(next) => {
                    setChosen(next);
                    setProblem(null);
                  }}
                />
              )}
              <InkButton loading={creating} disabled={adding || nameless || (choices.length > 0 && on.length === 0)} onClick={() => void create()}>
                Create workspace
              </InkButton>
            </div>
          </div>
          {finding && (
            <GithubPage
              envId={envId}
              have={drafts.flatMap((draft) => [draft.found.key ?? "", draft.source.url ?? ""]).filter(Boolean)}
              onAdd={async (url) => (await add([{ url }]))[0]?.problem ?? null}
              onRemove={(url) => setDrafts((prev) => prev.filter((draft) => !isAt(draft, url)))}
              onClose={() => setFinding(false)}
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The machines it goes on, in one line that opens the list of them: each gets it ready when it is made, and any can be changed in its settings. */
function MachinePicks({ machines, on, folders, onChange }: { machines: NewMachine[]; on: string[]; folders: boolean; onChange: (on: string[]) => void }) {
  const choices = machines.map((machine) => {
    const checked = on.includes(machine.node);
    const kept = !checked ? null : on.length === 1 ? "" : machine.local && folders ? "The folders you added are here." : null;
    return {
      key: machine.node,
      name: machine.name,
      local: machine.local,
      checked,
      note: machine.blocked ?? (kept || machine.note),
      disabled: machine.blocked !== null || kept !== null,
    };
  });
  const names = machines.filter((machine) => on.includes(machine.node)).map((machine) => machine.name);
  return (
    <div className="mb-1 flex min-w-0 items-center justify-between gap-3">
      <span className="text-[13px] text-text-muted">Machines</span>
      <MachineMenu
        side="top"
        choices={choices}
        onChoose={(node) => onChange(on.includes(node) ? on.filter((other) => other !== node) : [...on, node])}
        trigger={<button type="button" data-machine-picks className={`${ROW_VALUE} -mr-2 min-w-0 text-[13px] font-medium text-text!`} />}
      >
        <span className="truncate" title={names.join(", ")}>
          {machinesText(names)}
        </span>
        <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-icon" />
      </MachineMenu>
    </div>
  );
}

/** What the ball holds: the image, else the initials the rail will show, else the sign that an image goes there. */
function Face({ name, image }: { name: string; image: string | null }) {
  if (image) return <img src={image} alt="" draggable={false} />;
  if (!name.trim()) return <ImageIcon aria-hidden strokeWidth={1.25} className="size-11 opacity-60" />;
  const mark = workspaceMark(name);
  // Keyed by what it says, so new initials fade in and the same ones hold still.
  return (
    <span key={mark} aria-hidden className="crew-glass-mark text-[66px] max-[760px]:text-[48px]">
      {mark}
    </span>
  );
}

/** Whether it is the repository at `url`, however either is spelled. */
const isAt = ({ source, found }: Draft, url: string) => [found.key, source.url].some((one) => one && keyOf(one) === keyOf(url));

/** What its row calls it: a folder by its name, a repository with the account it is in, as GitHub writes it. */
const titleOf = ({ source, found }: Draft) =>
  source.url && !/^(file:|[/~])/i.test(source.url) ? addressOf(source.url).split("/").slice(-2).join("/") : found.name;

const sameTitle = (a: Draft, b: Draft) => titleOf(a).toLowerCase() === titleOf(b).toLowerCase();

/** Where it is from: the folder it is in, or its whole address. */
const placeOf = ({ source }: Draft) =>
  source.url ? addressOf(source.url) : shortenPath((source.path ?? "").replace(/\/+$/, "").replace(/\/[^/]*$/, "") || "/");

/**
 * A folder or a repository picked, not added yet: its name, and where it is from only beside a `twin` of the same
 * name (else in its tooltip). Only its X answers the pointer: the row does nothing.
 */
/** `onlyHere`: a folder with no address, which the other machines can't copy. */
function DraftRow({ draft, twin, onlyHere, onRemove }: { draft: Draft; twin: boolean; onlyHere: boolean; onRemove: () => void }) {
  const Glyph = draft.source.url ? GitBranchIcon : FolderIcon;
  return (
    <li className="flex h-9 items-center gap-[11px]" data-draft={draft.found.name}>
      <Glyph className="size-4 shrink-0 text-icon" />
      <div className="flex min-w-0 flex-1 items-baseline gap-2" title={draft.source.url ?? shortenPath(draft.source.path ?? "")}>
        <span className={`truncate text-[13.5px] font-medium ${twin ? "max-w-[60%] shrink-0" : ""}`}>{titleOf(draft)}</span>
        {twin && <TailFirst className="text-[12px] text-text-muted">{placeOf(draft)}</TailFirst>}
      </div>
      {onlyHere && (
        <span className="shrink-0 text-[12px] text-text-muted" title="It has no address to copy it from, so chats on your other machines can’t open it.">
          Only on this Mac
        </span>
      )}
      <RoundButton small icon={XIcon} label={`Remove ${draft.found.name}`} className="-mr-2" onClick={onRemove} />
    </li>
  );
}

/** Whether this key is an Enter, spent here so nothing behind the dialog hears it. */
function pressedEnter(event: KeyboardEvent<HTMLElement>): boolean {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return false;
  event.preventDefault();
  event.stopPropagation();
  event.nativeEvent.stopImmediatePropagation();
  return true;
}

/**
 * With Central, a workspace goes to the list every machine shares, for the machines it is `on`: each gets it ready by
 * itself. This Mac, as one of them, gets its folder first, so it opens ready, and its repositories after. Made is
 * made: if this Mac can't get ready, it opens all the same and its first screen says so (`setupOf`). Without Central,
 * or with it off (whose refusal says so), this Mac makes it, folder and all. With a Central that doesn't choose
 * machines, `on` is empty, and it is this Mac's.
 */
async function makeWorkspace(name: string, sources: RepoSource[], envId: string, on: string[]): Promise<Workspace> {
  const central = envId === LOCAL ? centralOf(LOCAL) : null;
  if (!central || linkOf(central)?.status !== "online") return api.createNewWorkspace(name, sources, envId);
  const made = await api.createCentralWorkspace(central, name, await api.centralSources(sources), on);
  await heardOf(made.id);
  const mine = nodeOf(LOCAL);
  if (on.length > 0 && (!mine || !on.includes(mine))) return made;
  return (await setUp(made.id, LOCAL)) ?? made;
}

/** The latest value of a list held in state, read through its setter without changing it. */
function latest<T>(set: (update: (prev: T) => T) => void): Promise<T> {
  return new Promise((resolve) =>
    set((prev) => {
      resolve(prev);
      return prev;
    }),
  );
}
