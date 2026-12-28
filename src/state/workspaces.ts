import { create } from "zustand";
import { client } from "../lib/client";
import { envsOf, knows, LOCAL, newIdOf, onConnected, onWorkspacesChanged, RAIL_ORDER, sharedEnvOf } from "../lib/client/registry";
import type { IconFile, IconUpload, WorkspaceChanged, WorkspaceIcon, WorkspaceIconGet, WorkspaceIcons, WorkspaceIconSet } from "../lib/protocol";
import { reloader } from "../lib/reloader";
import type { Workspace } from "../lib/types";

type Workspaces = {
  list: Workspace[];
  activeId: string | null;
  status: "loading" | "ready" | "failed";
  /** Each workspace's image, as a data URL; null shows its initials. */
  icons: Record<string, WorkspaceIcon>;
};

export const useWorkspaces = create<Workspaces>()(() => ({ list: [], activeId: null, status: "loading", icons: {} }));

export const activeWorkspace = ({ list, activeId }: Workspaces): Workspace | null => list.find((row) => row.id === activeId) ?? null;

/** Hears of each workspace that comes into the list: one just made, or of a machine that connects late. The answer ends it. */
export const onWorkspaceListed = (hear: (id: string) => void) =>
  useWorkspaces.subscribe(({ list }, before) => {
    if (list === before.list) return;
    const known = new Set(before.list.map(({ id }) => id));
    for (const { id } of list) if (!known.has(id)) hear(id);
  });

/** The workspace to show: the one saved, else the first the person made, else Home. */
export function resolveActive(list: readonly Workspace[], saved: string | null): string | null {
  return (list.find((row) => row.id === saved) ?? list.find((row) => !row.home) ?? list[0])?.id ?? null;
}

export function activateWorkspace(id: string) {
  if (id === useWorkspaces.getState().activeId) return;
  useWorkspaces.setState({ activeId: id });
  void client.request("active_workspace_set", { id }).catch(() => {});
}

const LAST = "crew:workspace";
/** The workspace this window showed last. crewd says which it is now, a little later. */
export const lastShown = (): string | null => localStorage.getItem(LAST);

/** By its place in the list, as it is shown: Home is the first. */
export function goToWorkspace(at: number) {
  const workspace = useWorkspaces.getState().list[at];
  if (workspace) activateWorkspace(workspace.id);
}

/** The next workspace in the list, or the one before; past an end it goes round. */
export function stepWorkspace(by: 1 | -1) {
  const { list, activeId } = useWorkspaces.getState();
  const at = list.findIndex((row) => row.id === activeId);
  const next = list[(at + by + list.length) % list.length];
  if (next) activateWorkspace(next.id);
}

/** The images may be others than the ones held. A list read again only because a machine came or went does not ask for them all. */
let imagesOld = true;

const reads = reloader(read, {
  loaded: ({ list: rows, saved }) => {
    // Home stands apart from the ones the person made, and first.
    const list = [...rows.filter((row) => row.home), ...rows.filter((row) => !row.home)];
    const { activeId } = useWorkspaces.getState();
    // The one on screen may go by another id now, once its list is shared between machines.
    const held = activeId && !list.some((row) => row.id === activeId) ? newIdOf(activeId) : activeId;
    useWorkspaces.setState({ list, activeId: resolveActive(list, held ?? saved), status: "ready" });
    const { icons } = useWorkspaces.getState();
    readIcons(list.flatMap(({ id }) => (imagesOld || !icons[id] ? [id] : [])));
    imagesOld = false;
  },
  failed: (everLoaded) => {
    if (!everLoaded) useWorkspaces.setState({ status: "failed" });
  },
});

let home: Promise<unknown> | null = null;

async function read(): Promise<{ list: Workspace[]; saved: string | null }> {
  const first = useWorkspaces.getState().status !== "ready";
  // Home is made before the first list, so a fresh install lands in it. Asked for once: two at a time would make two.
  home ??= client.request("workspace_home").catch(() => {
    home = null;
  });
  await home;
  const [list, saved] = await Promise.all([
    client.request<Workspace[]>("workspace_list"),
    first ? client.request<string | null>("active_workspace_get") : null,
  ]);
  return { list, saved };
}

/** The one held is named, so the daemon does not send the same image again. */
function iconAsk(id: string): WorkspaceIconGet {
  const stamp = useWorkspaces.getState().icons[id]?.stamp;
  return { id, ...(stamp && { have: stamp }) };
}

function takeIcons(read: [string, WorkspaceIcon | undefined][]) {
  const { icons } = useWorkspaces.getState();
  const fresh = read.flatMap(([id, icon]) => (icon && !(icons[id] && icons[id].stamp === icon.stamp) ? [[id, icon] as const] : []));
  if (fresh.length > 0) useWorkspaces.setState({ icons: { ...icons, ...Object.fromEntries(fresh) } });
}

async function readIcon(id: string) {
  takeIcons([[id, await client.request<WorkspaceIcon>("workspace_icon_get", iconAsk(id)).catch(() => undefined)]]);
}

/** Each machine's in one call; one by one from a machine that has no such call. */
function readIcons(ids: string[]) {
  const oneByOne = (some: string[]) => some.forEach((id) => void readIcon(id));
  for (const envId of new Set(ids.map(sharedEnvOf))) {
    const its = ids.filter((id) => sharedEnvOf(id) === envId);
    if (!knows(envId, "workspace_icons_get")) oneByOne(its);
    else
      void client.request<WorkspaceIcons>("workspace_icons_get", { icons: its.map(iconAsk) }, envId).then(
        ({ icons }) => takeIcons(Object.entries(icons)),
        () => oneByOne(its),
      );
  }
}

/** Puts the workspace at `from` in the place of the one at `to`, as the list shows them. Home stays first. */
export async function moveWorkspace(from: number, to: number) {
  const { list } = useWorkspaces.getState();
  const moved = list[from];
  if (!moved || !list[to] || moved.home || list[to].home || from === to) return;
  const next = list.toSpliced(from, 1).toSpliced(to, 0, moved);
  useWorkspaces.setState({ list: next });
  const ids = next.filter((row) => !row.home).map((row) => row.id);
  const here = ids.filter((id) => envsOf(id).includes(LOCAL));
  await client
    .request("state_set", { key: RAIL_ORDER, value: JSON.stringify(ids) })
    .then(() => (here.length > 0 ? client.request("workspace_reorder", { ids: here }) : null))
    .catch(() => {});
  // What was kept, or the order there was if it could not be.
  reads.load();
}

/** Lists one just made, before crewd's own list says it. */
export function listWorkspace(workspace: Workspace) {
  const { list } = useWorkspaces.getState();
  if (!list.some((row) => row.id === workspace.id)) useWorkspaces.setState({ list: [...list, workspace] });
  // A list asked for before it was made must not land after this.
  reads.load();
}

/** `envId`: the machine that keeps it, for one just made. */
export async function setWorkspaceIcon({ id, ...set }: WorkspaceIconSet, envId?: string) {
  const icon = await client.request<WorkspaceIcon>("workspace_icon_set", { id, ...set }, envId);
  useWorkspaces.setState(({ icons }) => ({ icons: { ...icons, [id]: icon } }));
}
export const saveWorkspaceImage = (id: string, upload: IconUpload, envId?: string) => setWorkspaceIcon({ id, choice: "upload", upload }, envId);

/** The images its folders have, the best first. */
export const imagesFor = (id: string): Promise<IconFile[]> =>
  client.request<WorkspaceIcon>("workspace_icon_get", { id, choices: true }).then(
    ({ found }) => (found ?? []).slice(0, 3),
    () => [],
  );

export async function renameWorkspace(id: string, name: string) {
  await client.request("workspace_rename", { id, name });
  useWorkspaces.setState(({ list }) => ({ list: list.map((row) => (row.id === id ? { ...row, name } : row)) }));
  reads.load();
}

/** It goes, and the one before it in the list takes its place on screen. */
export async function deleteWorkspace(id: string) {
  await client.request("workspace_delete", { id });
  const { list, activeId } = useWorkspaces.getState();
  const at = list.findIndex((row) => row.id === id);
  const next = list[at - 1] ?? list[at + 1];
  if (activeId === id && next) activateWorkspace(next.id);
  useWorkspaces.setState({ list: list.filter((row) => row.id !== id) });
  reads.load();
}

export const reloadWorkspaces = () => reads.load();

export function startWorkspaces() {
  const readAll = () => {
    imagesOld = true;
    reads.load();
  };
  readAll();
  useWorkspaces.subscribe(({ activeId, icons }, before) => {
    if (!activeId || activeId === before.activeId) return;
    localStorage.setItem(LAST, activeId);
    // Its folder's image may be another by now. One that was never read is on its way with the list.
    if (icons[activeId]) void readIcon(activeId);
  });
  // What it said while the window could not hear it was missed.
  onConnected((env) => {
    if (env === LOCAL) imagesOld = true;
  });
  onWorkspacesChanged(reads.load);
  client.on("workspace-changed", (payload) => {
    const { workspaceId } = payload as WorkspaceChanged;
    if (useWorkspaces.getState().icons[workspaceId]) void readIcon(workspaceId);
    reads.load();
  });
  // A folder it links to goes and comes back with nobody saying so (a disk, plugged in meanwhile), and an image in a folder is changed
  // there: the list, and the image of the one on screen. The others are asked as each is gone to.
  window.addEventListener("focus", () => {
    reads.load();
    const { activeId } = useWorkspaces.getState();
    if (activeId) void readIcon(activeId);
  });
}
