import { keyOfSource, type Source } from "./connectorEntries";
import type { BuiltinConnector, RegistryServer } from "./protocol";

export type App = { key: string; name: string; source: Source };

/** Each lets Crew sign in with nothing asked but the person's leave. The machine's own copy of the registry goes before what is said here. */
const listed = (name: string, title: string, publisher: string, remoteUrl: string): App => {
  const server: RegistryServer = { name, title, description: "", publisher, remoteUrl, iconUrl: null, firstParty: true, updatedAt: "" };
  const source: Source = { kind: "registry", server };
  return { key: keyOfSource(source), name: title, source };
};
const NOTION = listed("com.notion/mcp", "Notion", "notion.com", "https://mcp.notion.com/mcp");
const LINEAR = listed("app.linear/linear", "Linear", "linear.app", "https://mcp.linear.app/mcp");
const REST = [
  listed("com.atlassian/atlassian-mcp-server", "Atlassian", "atlassian.com", "https://mcp.atlassian.com/v1/mcp"),
  listed("com.supabase/mcp", "Supabase", "supabase.com", "https://mcp.supabase.com/mcp"),
  listed("com.stripe/mcp", "Stripe", "stripe.com", "https://mcp.stripe.com"),
  listed("com.airtable/mcp", "Airtable", "airtable.com", "https://mcp.airtable.com/mcp"),
  listed("com.monday/monday.com", "monday.com", "monday.com", "https://mcp.monday.com/mcp"),
  listed("com.webflow/mcp", "Webflow", "webflow.com", "https://mcp.webflow.com/mcp"),
  listed("co.huggingface/hf-mcp-server", "Hugging Face", "huggingface.co", "https://huggingface.co/mcp?login"),
];

/** The apps most people have, the best known first. One that Crew builds in is there only where it can be connected. */
export function popularApps(builtins: readonly BuiltinConnector[]): App[] {
  const own = (id: string): App[] =>
    builtins.flatMap((builtin) => {
      const source: Source = { kind: "builtin", builtin };
      return builtin.id === id && !builtin.unavailable ? [{ key: keyOfSource(source), name: builtin.name, source }] : [];
    });
  return [...own("google.gmail"), NOTION, LINEAR, ...own("google.drive"), ...REST];
}

/** How many a chat shows, and how many it offers. The rest are in Settings. */
const SHOWN = 3;
const OFFERED = 6;

/** Some number for some words, always the same one. */
function chanceOf(words: string): number {
  let mixed = 0x811c9dc5;
  for (const letter of words) mixed = Math.imul(mixed ^ letter.charCodeAt(0), 0x01000193);
  // Without this, words that differ at the end alone come out in the order of their ends.
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x85ebca6b);
  return (mixed ^ (mixed >>> 13)) >>> 0;
}

/** Those a chat shows, by chance but always the same ones for it, and those it offers: these and the best known of the rest. */
export function appsFor(chat: string, apps: readonly App[]): { shown: App[]; offered: App[] } {
  const byChance = apps.toSorted((a, b) => chanceOf(chat + a.key) - chanceOf(chat + b.key));
  const shown = byChance.slice(0, SHOWN);
  const among = new Set([...shown, ...apps.filter((app) => !shown.includes(app)).slice(0, OFFERED - SHOWN)]);
  return { shown, offered: apps.filter((app) => among.has(app)) };
}
