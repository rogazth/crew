// What the specs of agents in the browser share: an agent at work in its chat, driven from the spec as its own tools drive it.
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { BrowserAccess, BrowserLeases } from "../src/lib/protocol.ts";
import type { Session } from "../src/lib/types.ts";
import { waitFor, type Crew } from "./harness.ts";

const CREW = path.join(fileURLToPath(new URL("..", import.meta.url)), "target/debug/crew");
const run = promisify(execFile);

export type Said = { ok: boolean; text: string };
export type Piece = { type: string; text?: string; data?: string; mimeType?: string };
export type Agent = {
  session: Session;
  /** Calls one of its tools, as `crew <args>` does in its shell, with its own token. */
  crew: (...args: string[]) => Promise<Said>;
  /** Calls one as its CLI does, with what a command has no word for. */
  tool: (name: string, args?: object) => Promise<Said & { pieces: Piece[] }>;
  /** A script that does one of those calls, for an agent it starts: it runs with that one's token. */
  script: (...args: string[]) => string;
  /** Opens a page in the person's browser and answers with its tab. It is asked for if it has to be: `allow` answers. */
  open: (url: string) => Promise<string>;
  /** Its turn ends. */
  end: () => Promise<void>;
  /** Its turn ends and another begins, as when the person writes to it again: a stop is over with the turn. */
  again: () => Promise<void>;
};

/** What main hears when the person writes in a chat: what they said no to there may be asked again. */
export const wroteIn = (crew: Crew, { session }: Agent) => crew.window.evaluate((id) => window.crewHost!.browser!.wrote!("local", [id]), session.id);

let made = 0;
let scripts = 0;
type Kind = {
  name?: string;
  kind?: "bot" | "terminal";
  autonomy?: "auto" | "full";
  workspace?: number;
  shown?: boolean;
  /** One of another machine's, in a workspace of its own, by the name the window has for that machine. */
  on?: { machine: string; workspaceId: string; request: Crew["request"] };
};

/** The apps where agents are let in beforehand, and those at work there. */
const free = new WeakSet<Crew>();
const agents = new WeakMap<Crew, { machine: string; workspaceId: string; sessionId: string }[]>();

/** The person's yes for any site, as the window says it when they press Allow: main looks for the press as well. */
export async function letIn(crew: Crew, { machine, workspaceId, sessionId }: { machine: string; workspaceId: string; sessionId: string }): Promise<void> {
  await crew.app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]!;
    for (const type of ["keyDown", "keyUp"] as const) webContents.sendInputEvent({ type, keyCode: "F15" });
  });
  const given = { machine, workspaceId, sessionId, url: "http://any.example/", tab: null, any: true, signsIn: false };
  await waitFor(() => crew.window.evaluate((given) => window.crewHost!.browser!.allow!(given), given), { message: "main takes the yes" });
}

/** A bot or a session in the middle of a turn, which lasts until `end`. Its chat is the open tab, unless it is said not to be. */
export async function agentAtWork(crew: Crew, { name = `Agent ${made + 1}`, kind = "bot", autonomy = "full", workspace = 0, on, shown = !on }: Kind = {}): Promise<Agent> {
  const { machine, workspaceId, request } = on ?? { machine: "local", workspaceId: crew.workspaces[workspace]!.id, request: crew.request };
  const session = await request<Session>("session_create", { workspaceId, kind, name, provider: "claude", model: "", description: "", autonomy, worktree: null });
  if (shown) {
    const list = crew.window.getByRole("complementary", { name: "Sidebar" });
    const row = list.getByRole("button", { name, exact: false }).first();
    // The list shows the first few of many.
    const more = list.getByRole("button", { name: "Show more" }).first();
    await waitFor(async () => (await row.count()) > 0 || ((await more.count()) > 0 && (await more.click(), false)), { message: `${name} is in the list` });
    await row.click();
    await crew.window.getByRole("form", { name: "Message" }).first().waitFor();
  }
  const mine = { machine, workspaceId, sessionId: session.id };
  agents.set(crew, [...(agents.get(crew) ?? []), mine]);
  if (free.has(crew)) await letIn(crew, mine);
  let [dir, socket, token]: (string | undefined)[] = [];
  const work = async () => {
    dir = path.join(crew.root, "agents", String(++made));
    await mkdir(dir, { recursive: true });
    const [env, done] = [path.join(dir, "env"), path.join(dir, "done")];
    await writeFile(path.join(dir, "work.sh"), [`printf '%s\\n%s\\n' "$CREW_SOCKET" "$CREW_TOKEN" > '${env}.part' && mv '${env}.part' '${env}'`, `while [ ! -f '${done}' ]; do sleep 0.1; done`].join("\n"));
    await request("turn_start", { sessionId: session.id, cwd: "", text: `!sh '${dir}/work.sh'`, nonce: crypto.randomUUID() });
    [socket, token] = (await waitFor(() => readFile(env, "utf8").catch(() => null), { timeout: 30_000, message: `${name} is at work` })).split("\n");
  };
  const end = () => writeFile(path.join(dir!, "done"), "");
  const status = async () => (await request<Session[]>("session_list", { workspaceId })).find(({ id }) => id === session.id)?.status;
  await work();
  const { CREW_DATA_DIR: _dir, CREW_SOCKET: _socket, CREW_TOKEN: _token, ...rest } = process.env;
  const call = (...args: string[]): Promise<Said> =>
    run(CREW, args, { env: { ...rest, HOME: crew.home, CREW_SOCKET: socket, CREW_TOKEN: token } as NodeJS.ProcessEnv, maxBuffer: 64 << 20 }).then(
      ({ stdout }) => ({ ok: true, text: stdout }),
      ({ stdout = "", stderr = "", message }: { stdout?: string; stderr?: string; message: string }) => ({ ok: false, text: `${stdout}${stderr}` || message }),
    );
  return {
    session,
    crew: call,
    tool: (name, args = {}) =>
      new Promise((resolve, reject) => {
        const bridge = connect(socket!, () => bridge.write(`${JSON.stringify({ token, method: "tools/call", params: { name, arguments: args } })}\n`));
        let heard = "";
        bridge.on("error", reject);
        bridge.on("data", (data) => {
          heard += String(data);
          if (!heard.includes("\n")) return;
          bridge.destroy();
          const { result, error } = JSON.parse(heard) as { error?: string; result?: { isError?: boolean; content: Piece[] } };
          const pieces = result?.content ?? [];
          resolve({ ok: !error && !result?.isError, text: error ?? pieces.map(({ text }) => text ?? "").join("\n"), pieces });
        });
      }),
    script: (...args) => {
      const file = path.join(dir!, `call-${++scripts}.sh`);
      writeFileSync(file, `'${CREW}' ${args.map((arg) => `'${arg}'`).join(" ")}\n`);
      return file;
    },
    open: async (url) => {
      const { ok, text } = await call("tabs", "open", url, "--browser", "user");
      const tab = /browser:[\w-]+/.exec(text)?.[0];
      if (!ok || !tab) throw new Error(`it did not open: ${text}`);
      return tab;
    },
    end,
    again: async () => {
      await end();
      await waitFor(async () => !["starting", "working"].includes((await status())!), { message: `${name} is done` });
      if (free.has(crew)) await letIn(crew, mine);
      await crew.window.evaluate(([on, id]) => window.crewHost!.browser!.wrote!(on, [id]), [machine, session.id] as const);
      await work();
    },
  };
}

/** The card that asks for leave, in the chat on screen. */
export const askOf = (crew: Crew, name: string, what = "your browser") => crew.window.getByRole("group", { name: `${name} wants to use ${what}` });
/** Answers it as soon as it is there. */
export const allow = (crew: Crew, name: string) => askOf(crew, name).getByRole("button", { name: "Allow", exact: true }).click();

export const leases = async (crew: Crew) => (await crew.request<BrowserLeases>("browser_leases_list")).leases;
export const access = (crew: Crew) => crew.request<BrowserAccess>("browser_access_list");
/** Leave for any site, given beforehand to every agent there is and will be, for what is not about asking. */
export async function allowAll(crew: Crew): Promise<void> {
  // So its crewd does not ask first.
  await crew.request("settings_set", { key: "browser.user_access", value: "always", scope: "global" });
  free.add(crew);
  for (const agent of agents.get(crew) ?? []) await letIn(crew, agent);
}
/** From here on each is asked about. What was given stays given. */
export async function askEach(crew: Crew): Promise<void> {
  await crew.request("settings_set", { key: "browser.user_access", value: "ask", scope: "global" });
  free.delete(crew);
}

/** The uid an element has in what the agent reads of a page. */
export async function uidOf(agent: Agent, tab: string, element: string): Promise<string> {
  const { text } = await agent.crew("tabs", "snapshot", "--tab", tab);
  const uid = new RegExp(`uid=(\\S+) ${element.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).exec(text)?.[1];
  if (!uid) throw new Error(`no ${element} in:\n${text}`);
  return uid;
}

/** The bar at the foot of a page an agent has. */
export const holdBar = (crew: Crew, side: "middle" | "right" = "right") => crew.window.locator(`.pg[data-side=${side}][data-shown]`).getByRole("group", { name: "Who uses this page" });
