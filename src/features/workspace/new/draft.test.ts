import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../lib/types";
import type { MachineChoices } from "../../../state/machines";

const answers: Record<string, (params: never) => unknown> = {};
vi.mock("../../../lib/client", () => ({
  client: {
    request: async (method: string, params: never, envId?: string) => {
      asked.push([method, envId, params]);
      return answers[method]?.(params);
    },
    on: () => () => {},
  },
}));
vi.stubGlobal("document", { activeElement: null });
const asked: [string, string | undefined, unknown][] = [];

const machine = (id: string, blocked: string | null = null) => ({ id, name: id, local: id === "local", blocked, fact: null });
let machines: MachineChoices;
vi.mock("../../../state/machines", () => ({ machineChoices: () => machines, machineName: (id: string) => id, isHere: async () => false }));

/** No canvas here: the words it was asked for. */
vi.mock("../../../lib/drawnPicture", () => ({ drawnPicture: (words: string) => `drawn:${words}`, drawnUpload: (words: string) => ({ mime: "image/png", data: words }) }));
const started: string[] = [];
vi.mock("../../../state/newSessions", () => ({ newSession: (id: string) => void started.push(id) }));

const { addSources, canCreate, createWorkspace, discardDraft, goInside, goToStep, leaveDraft, machinesOf, nameOf, pickMachine, pickPicture, pictureOf, removeDraft, showPage, toggleSource, turnAccount, typeName, useDraft } = await import("./draft");
const { closeNewWorkspace, isMaking, openNewWorkspace } = await import("./open");
const { closeSettings, openSettings, overIs } = await import("../../../state/settings");
const { useWorkspaces } = await import("../../../state/workspaces");

const get = useDraft.getState;
const shop = { url: "https://github.com/acme/shop" };
const made = { id: "w9", name: "Tienda" } as Workspace;

beforeEach(() => {
  machines = { several: false, list: [machine("local")] };
  asked.length = 0;
  started.length = 0;
  closeSettings();
  useDraft.setState(useDraft.getInitialState(), true);
  useWorkspaces.setState(useWorkspaces.getInitialState(), true);
  answers.workspace_repo_inspect = ({ url, path }: { url?: string; path?: string }) => ({ name: (url ?? path)!.split("/").at(-1), key: url?.replace("https://", "") ?? null, origin: "" });
  answers.workspace_create_new = () => made;
  answers.workspace_list = () => [made];
  openNewWorkspace();
});

describe("the draft of a workspace", () => {
  it("is named by the first thing added until a name is typed, and again once that is emptied", async () => {
    expect(canCreate(get())).toBe(false);
    await addSources([shop, { path: "/home/ana/notes" }]);
    expect(nameOf(get())).toBe("shop");
    removeDraft(get().drafts[0]!);
    expect(nameOf(get())).toBe("notes");
    typeName("Tienda");
    await addSources([shop]);
    expect(nameOf(get())).toBe("Tienda");
    typeName(" ");
    expect(canCreate(get())).toBe(false);
    await addSources([{ path: "/home/ana/trip" }]);
    expect(nameOf(get())).toBe("notes");
  });

  it("says each one it could not add, and keeps the rest", async () => {
    expect(await addSources([shop, shop, { path: "/home/ana/notes" }])).toBe(false);
    expect(get().drafts).toHaveLength(2);
    expect(get().problem).toBe("Already added as “shop”");
    await toggleSource(shop);
    expect(get()).toMatchObject({ problem: null, drafts: [{ found: { name: "notes" } }] });
  });

  it("waits while its page is closed by something else, on the question it was, but for the list to add from", async () => {
    await addSources([shop]);
    goToStep("files");
    showPage("github");
    openSettings();
    openNewWorkspace();
    expect(get()).toMatchObject({ step: "files", page: null, drafts: [{ source: shop }] });
  });

  it("is asked about before it is let go of, unless there is nothing in it", () => {
    leaveDraft();
    expect(isMaking()).toBe(false);
    openNewWorkspace();
    typeName("Tienda");
    leaveDraft();
    expect(get().asking).toBe(true);
    expect(isMaking()).toBe(true);
    // Going on with it is an answer.
    typeName("Tiendas");
    expect(get().asking).toBe(false);
    leaveDraft();
    discardDraft();
    expect(isMaking()).toBe(false);
    openNewWorkspace();
    expect(nameOf(get())).toBe("");
  });

  it("is pictured by its name once that rests, until another picture is picked", () => {
    vi.useFakeTimers();
    typeName("Tien");
    typeName("Tienda ");
    expect(pictureOf(get())).toBeNull();
    vi.runAllTimers();
    expect(pictureOf(get())).toBe("drawn:Tienda");
    pickPicture({ words: "tienda 3" });
    typeName("Shop");
    vi.runAllTimers();
    expect(pictureOf(get())).toBe("drawn:tienda 3");
    pickPicture("initials");
    expect(pictureOf(get())).toBeNull();
    pickPicture(null);
    expect(pictureOf(get())).toBe("drawn:Shop");
    typeName("");
    expect(pictureOf(get())).toBeNull();
    vi.useRealTimers();
  });
});

describe("making it", () => {
  it("lists it with the picture of its name, opens it on a new session, and forgets the draft", async () => {
    typeName("  Tienda ");
    await createWorkspace();
    expect(asked).toContainEqual(["workspace_create_new", "local", { name: "Tienda", repos: [] }]);
    expect(asked).toContainEqual(["workspace_icon_set", "local", { id: "w9", choice: "upload", upload: { mime: "image/png", data: "Tienda" } }]);
    expect(useWorkspaces.getState()).toMatchObject({ activeId: "w9", list: [made] });
    expect(started).toEqual(["w9"]);
    expect(isMaking()).toBe(false);
    openNewWorkspace();
    expect(nameOf(get())).toBe("");
  });

  it("keeps the draft when it fails, and says why, though its page was closed meanwhile", async () => {
    answers.workspace_create_new = () => Promise.reject(new Error("The disk is asleep"));
    typeName("Tienda");
    const making = createWorkspace();
    closeNewWorkspace();
    await making;
    expect(isMaking()).toBe(true);
    expect(get()).toMatchObject({ typed: "Tienda", stage: "draft", problem: "The disk is asleep" });
  });

  it("does not take the person to it when they went somewhere else", async () => {
    typeName("Tienda");
    const making = createWorkspace();
    closeNewWorkspace();
    await making;
    expect(useWorkspaces.getState()).toMatchObject({ activeId: null, list: [made] });
    expect(started).toEqual([]);
    expect(overIs("new")).toBe(false);
  });

  it("stays to say what was not saved, in one sentence", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    answers.workspace_icon_set = () => Promise.reject(new Error("The image is damaged"));
    typeName("Tienda");
    useDraft.setState({ image: { upload: { mime: "image/png", data: "AAAA" }, url: "" } });
    turnAccount("a1", false);
    answers.connectors_list = () => Promise.reject(new Error("The machine is off"));
    await createWorkspace();
    expect(isMaking()).toBe(true);
    expect(get()).toMatchObject({ stage: "made", problem: "“Tienda” was created, but its picture and connectors could not be saved" });
    expect(useWorkspaces.getState().activeId).toBe("w9");
    expect(started).toEqual([]);
    goInside();
    expect(isMaking()).toBe(false);
    expect(started).toEqual(["w9"]);
  });
});

describe("the machines it goes on", () => {
  const picked = () => machinesOf(get(), machines);

  it("is one where no list is shared: what was on another's disk is taken out, and said", async () => {
    machines = { several: false, list: [machine("local"), machine("server")] };
    expect(picked()).toEqual(["local"]);
    await addSources([shop, { path: "/home/ana/notes" }]);
    pickMachine("server");
    expect(get()).toMatchObject({ notice: "“notes” was taken out: it is on local", drafts: [{ source: shop }] });
    await addSources([{ path: "/srv/site" }]);
    expect(asked.at(-1)).toEqual(["workspace_repo_inspect", "server", { path: "/srv/site" }]);
    expect(get().notice).toBeNull();
    typeName("Tienda");
    await createWorkspace();
    expect(asked.find(([method]) => method === "workspace_create_new")?.[1]).toBe("server");
  });

  it("is any of a shared list's, at least one, and this one while it has the folders", async () => {
    machines = { several: true, list: [machine("local"), machine("studio"), machine("attic", "Needs update")] };
    pickMachine("studio");
    expect(picked()).toEqual(["local", "studio"]);
    pickMachine("local");
    expect(picked()).toEqual(["studio"]);
    await addSources([{ path: "/home/ana/notes" }]);
    expect(picked()).toEqual(["local", "studio"]);
    expect(asked.at(-1)?.[1]).toBe("local");
  });
});
