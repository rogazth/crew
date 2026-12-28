// What the specs of Settings and of its connectors share.
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Locator } from "playwright-core";
import type { Connector, RegistryServer } from "../src/lib/protocol.ts";
import { externalOpens, waitFor, type Crew } from "./harness.ts";

/** Crew's connectors sign in to plain http on this computer only when they are told they may. Before the launch. */
export const allowFakes = () => void (process.env.CREW_CONNECTORS_INSECURE = "1");

export const settings = (crew: Crew): Locator => crew.window.getByRole("main", { name: "Settings" });
export const sections = (crew: Crew): Locator => crew.window.getByRole("navigation", { name: "Settings" });
export const connectorRow = (crew: Crew, name: string): Locator => settings(crew).getByRole("listitem").filter({ has: crew.window.getByRole("button", { name, exact: true }) });
export const group = (crew: Crew, name: string): Locator => settings(crew).getByRole("region", { name, exact: true }).getByRole("listitem");

export async function openConnectors(crew: Crew) {
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Settings", exact: true }).click();
  await sections(crew).getByRole("button", { name: "Connectors", exact: true }).click();
  await settings(crew).getByRole("heading", { name: "Connectors", level: 1 }).waitFor();
}

export const connectorsOf = (crew: Crew) => crew.request<Connector[]>("connectors_list", {});

/** Puts connectors in a daemon's copy of the registry: the sandbox has no web to read it from. */
export function listInRegistry(dataDir: string, servers: Partial<RegistryServer>[]) {
  const db = new DatabaseSync(path.join(dataDir, "crew.sqlite3"));
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    const put = db.prepare("INSERT OR REPLACE INTO registry_servers (name, title, description, publisher, remote_url, icon_url, first_party, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    for (const { name, title = null, description = "", publisher = "example.com", remoteUrl = "https://mcp.example.com/mcp", iconUrl = null, firstParty = true } of servers) put.run(name!, title, description, publisher, remoteUrl, iconUrl, firstParty ? 1 : 0, "2026-12-01T00:00:00Z");
  } finally {
    db.close();
  }
}

/** The page Crew opens next in the person's browser, once `act` is done. */
export async function pageOpenedBy(crew: Crew, act: () => Promise<unknown>): Promise<URL> {
  const before = (await externalOpens(crew)).length;
  await act();
  const opened = await waitFor(async () => (await externalOpens(crew))[before], { message: "a page opens in the browser" });
  return new URL(opened);
}

/** The person allows it on that page, or does not, and it sends them back. */
export async function decide(page: URL, allow: boolean) {
  if (allow) return void (await fetch(page));
  const back = new URL(page.searchParams.get("redirect_uri")!);
  back.searchParams.set("error", "access_denied");
  back.searchParams.set("state", page.searchParams.get("state")!);
  await fetch(back);
}
