import claude from "../../../../src/assets/providers/claude.svg";
import codex from "../../../../src/assets/providers/codex.svg";
import grok from "../../../../src/assets/providers/grok.svg";
import type { Status } from "./kit";

const MARKS = { claude, codex, grok };
export type Provider = keyof typeof MARKS;
export const ProviderMark = ({ of }: { of: Provider }) =>
  of === "grok" ? <span className="k-prov" data-mask style={{ maskImage: `url("${grok}")` }} /> : <img className="k-prov" data-of={of} src={MARKS[of]} alt="" />;

export interface Session {
  title: string;
  provider: Provider;
  when: string;
  status: Status;
}
export const SESSIONS: Session[] = [
  { title: "Winter menu page", provider: "claude", when: "now", status: "needs" },
  { title: "Reply to suppliers", provider: "codex", when: "2m", status: "working" },
  { title: "December invoices", provider: "claude", when: "40m", status: "unread" },
  { title: "Booking form error", provider: "grok", when: "3h", status: "failed" },
  { title: "Photos for the window", provider: "claude", when: "Mon", status: "idle" },
  { title: "Opening hours, holidays", provider: "codex", when: "Sat", status: "idle" },
];
export const MODELS = [
  { group: "Claude" },
  { label: "Opus 5.6", icon: <ProviderMark of="claude" />, checked: true },
  { label: "Sonnet 5.6", icon: <ProviderMark of="claude" /> },
  { group: "Codex" },
  { label: "GPT-6 Astra", icon: <ProviderMark of="codex" /> },
  { label: "GPT-6 Luna", icon: <ProviderMark of="codex" /> },
  { group: "Grok" },
  { label: "Grok 4.7", icon: <ProviderMark of="grok" /> },
];
export const PRICES = [
  { item: "Cardamom bun", was: "3.80", now: "4.20" },
  { item: "Mulled apple", was: "4.50", now: "5.00" },
];
