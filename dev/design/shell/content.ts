import { type Icon, icons } from "./icons";
import type { App, Flag } from "./marks";
import type { Layout } from "./store";

/** Everything the shell says. Replace this file to give it another product's words. */

export const workspace = { name: "Acme", plan: "Pro · 8 members" };
export const user = { name: "Alex Morgan", email: "alex@example.com", initials: "AM" };

export interface NavItem {
  label: string;
  icon: Icon;
}

export const pages: NavItem[] = [
  { label: "New chat", icon: icons.compose },
  { label: "Folders", icon: icons.folder },
  { label: "Integrations", icon: icons.blocks },
];

export const projects: NavItem[] = ["Q3 Campaign", "Brand assets", "Hiring", "Research"].map((label) => ({ label, icon: icons.project }));

/** The first one is on top of the stack. */
export const news = ["Shared folders", "Scheduled chats"];

export const guide = [
  { title: "Set up your workspace", tasks: ["Name your workspace", "Invite your teammates", "Connect your first app"] },
  { title: "Start working", tasks: ["Create a folder", "Start your first chat", "Upload a file"] },
  { title: "Make it yours", tasks: ["Add a profile picture", "Choose your notifications"] },
];
export const guideDone = ["Name your workspace"];

export const empty: Record<Layout, string> = {
  inset: "Put any screen here.",
  flat: "Put any screen here.",
  floating: "Put any screen here.",
  island: "Put any screen here.",
};

export const tools = [
  { label: "Terminal", icon: icons.terminal, keys: "⌃`" },
  { label: "Browser", icon: icons.globe, keys: "⌘⇧B" },
  { label: "Notes", icon: icons.notes, keys: "⌘⇧N" },
];

export const sources = [
  { title: "GEO: Generative Engine Optimization", site: "arxiv.org", mark: "A" },
  { title: "Design tokens – naming guide", site: "notion.so", mark: "N" },
  { title: "Q3 launch checklist", site: "linear.app", mark: "L" },
  { title: "Q3 launch budget", site: "sheets.google.com", mark: "S" },
];

export const languages: { label: string; flag: Flag }[] = [
  { label: "English", flag: "en" },
  { label: "Deutsch", flag: "de" },
  { label: "Français", flag: "fr" },
  { label: "Español", flag: "es" },
];

export interface Command {
  label: string;
  hint?: string;
  icon?: Icon;
  app?: App;
  keys?: string[];
  /** Other words that find it. */
  words?: string;
  /** Commands without one only close the palette: they belong to screens the shell does not have. */
  run?: "go" | "theme";
}

/** `numbered` commands get Ctrl+1, Ctrl+2… in the order they are shown. */
export const commands: { title: string; numbered?: boolean; items: Command[] }[] = [
  {
    title: "Suggestions",
    numbered: true,
    items: [
      { label: "Write an email", hint: "Gmail", app: "gmail" },
      { label: "Ask assistant", hint: "Summaries, drafts, answers", app: "assistant", words: "ai chat" },
      { label: "Create a task", hint: "ClickUp", app: "clickup", words: "todo" },
      { label: "Add contact to CRM", hint: "HubSpot", app: "hubspot" },
      { label: "Schedule a meeting", hint: "Google Calendar", app: "calendar", words: "event call invite" },
    ],
  },
  {
    title: "Share",
    items: [
      { label: "Post an update", hint: "#team-updates", app: "slack", words: "message" },
      { label: "Save as page", hint: "Notion · Meeting notes", app: "notion", words: "document" },
    ],
  },
  {
    title: "General",
    items: [
      { label: "New document", icon: icons.file, keys: ["N"] },
      { label: "Invite teammates", icon: icons.invite, keys: ["I"] },
      { label: "Upload files", icon: icons.upload, keys: ["U"] },
      { label: "Switch to dark mode", icon: icons.moon, keys: ["⇧", "D"], words: "theme appearance light dark", run: "theme" },
    ],
  },
  { title: "Go to", items: [...pages, ...projects].map((page): Command => ({ ...page, run: "go" })) },
];
