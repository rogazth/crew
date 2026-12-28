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

const { addSources, canCreate, createWorkspace, goInside, goToStep, leaveDraft, machinesOf, nameOf, pick, pickMachine, pickPicture, pictureOf, putIn, removeDraft, showPage, turnAccount, typeAbout, typeName, useDraft } = await import("./draft");
const { closeNewWorkspace, isMaking, openNewWorkspace } = await import("./open");
const { useWorkspaces } = await import("../../../state/workspaces");

const get = useDraft.getState;
const shop = { url: "https://github.com/acme/shop" };
const made = { id: "w9", name: "Tienda" } as Workspace;

beforeEach(() => {
  machines = { several: false, list: [machine("local")] };
  asked.length = 0;
  started.length = 0;
  closeNewWorkspace();
  useDraft.setState(useDraft.getInitialState(), true);
  useWorkspaces.setState(useWorkspaces.getInitialState(), true);
  answers.workspace_repo_inspect = ({ url, path }: { url?: string; path?: string }) => ({ name: (url ?? path)!.split("/").at(-1), key: url?.replace("https://", "") ?? null, origin: "" });
  answers.workspace_create_new = () => made;
  answers.workspace_list = () => [made];
  answers.workspace_icons_get = () => ({ icons: {} });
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
    removeDraft(get().drafts[0]!);
    expect(get()).toMatchObject({ problem: null, drafts: [{ found: { name: "notes" } }] });
  });

  it("waits while its dialog is closed by something else, on the question it was, but for the list to add from", async () => {
    await addSources([shop]);
    goToStep("context");
    showPage("repository");
    closeNewWorkspace();
    openNewWorkspace();
    expect(get()).toMatchObject({ step: "context", page: null, drafts: [{ source: shop }] });
  });

  it("chooses on a page to add from, puts it in at once, and makes nothing with what is pressed right after", async () => {
    vi.useFakeTimers();
    const site = { url: "https://github.com/acme/site" };
    typeName("Tienda");
    goToStep("context");
    showPage("repository");
    pick(shop, false);
    pick(site, false);
    pick(shop, false);
    expect(get()).toMatchObject({ picks: [site], drafts: [] });
    // The way back lets go of them.
    showPage(null);
    expect(get()).toMatchObject({ picks: [], drafts: [] });
    showPage("folders");
    pick({ path: "/home/ana/notes" }, true);
    pick({ path: "/home/ana/trip" }, true);
    expect(get().picks).toEqual([{ path: "/home/ana/trip" }]);
    await putIn(get().picks);
    expect(get()).toMatchObject({ page: null, picks: [], drafts: [{ found: { name: "trip" } }] });
    expect(canCreate(get())).toBe(false);
    vi.runAllTimers();
    expect(canCreate(get())).toBe(true);
    vi.useRealTimers();
  });

  it("stays on the page with what could not be put in, and says why", async () => {
    answers.workspace_repo_inspect = ({ url }: { url: string }) => (url === shop.url ? { name: "shop", key: "github.com/acme/shop", origin: "" } : Promise.reject(new Error("Couldn’t open it")));
    showPage("repository");
    const lost = { url: "https://github.com/acme/lost" };
    pick(shop, false);
    pick(lost, false);
    await putIn(get().picks);
    expect(get()).toMatchObject({ page: "repository", picks: [lost], drafts: [{ source: shop }], problem: "Couldn’t open it" });
  });

  it("is let go of with what is typed in it, and nothing is asked", () => {
    typeName("Tienda");
    leaveDraft();
    expect(isMaking()).toBe(false);
    // It is as it was until it is out of sight.
    expect(nameOf(get())).toBe("Tienda");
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

describe("a draft kept through a reload", () => {
  it("is on the step it was, also from when that one was called Files and nothing was told", async () => {
    const kept = new Map([["crew:kept:new-workspace", JSON.stringify({ ...get(), step: "files", typed: "Tienda", about: undefined })]]);
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: () => {}, removeItem: (key: string) => kept.delete(key) });
    vi.stubGlobal("window", { sessionStorage, addEventListener: () => {} });
    vi.resetModules();
    const again = await import("./draft");
    expect(again.useDraft.getState()).toMatchObject({ step: "context", typed: "Tienda", about: "" });
    vi.unstubAllGlobals();
    vi.stubGlobal("document", { activeElement: null });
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

  it("keeps the draft when it fails, and says why, though its dialog was closed meanwhile", async () => {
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
    expect(isMaking()).toBe(false);
  });

  it("is described in the person's words, where it was made", async () => {
    typeName("Tienda");
    await createWorkspace();
    expect(asked.some(([method]) => method === "workspace_profile_save")).toBe(false);
    openNewWorkspace();
    typeName("Tienda");
    typeAbout("  Sells bread online\n");
    await createWorkspace();
    expect(asked).toContainEqual(["workspace_profile_save", "local", { id: "w9", description: "Sells bread online", add: [], edit: [], remove: [] }]);
  });

  it("stays to say what was not saved, in one sentence", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    answers.workspace_icon_set = () => Promise.reject(new Error("The image is damaged"));
    answers.workspace_profile_save = () => Promise.reject(new Error("The disk is asleep"));
    typeName("Tienda");
    typeAbout("Sells bread");
    useDraft.setState({ image: { upload: { mime: "image/png", data: "AAAA" }, url: "" } });
    turnAccount("a1", false);
    answers.connectors_list = () => Promise.reject(new Error("The machine is off"));
    await createWorkspace();
    expect(isMaking()).toBe(true);
    expect(get()).toMatchObject({ stage: "made", problem: "“Tienda” was created, but its picture, description, and connectors could not be saved" });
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
