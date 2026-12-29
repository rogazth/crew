import { useState } from "react";
import { LookCorner } from "../../../kit/LookCorner";
import type { PlanUsage, UsageSnapshot, UsageTokens } from "../../../lib/protocol";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const LOOKS = [
  { value: "accounts", label: "Accounts" },
  { value: "none", label: "No usage" },
  { value: "one", label: "One provider" },
  { value: "five", label: "Five accounts" },
  { value: "spent", label: "Spent and old" },
  { value: "limits", label: "Limits only" },
  { value: "tokens", label: "Tokens only" },
] as const;
type Look = (typeof LOOKS)[number]["value"];

const five = (used: number, now: number, inHours: number) => ({ id: "five_hour", label: "5 hours", usedPercent: used, resetsAt: now + inHours * HOUR, windowMinutes: 300 });
const week = (used: number, now: number, inHours: number, id = "seven_day", label = "Weekly") => ({ id, label, usedPercent: used, resetsAt: now + inHours * HOUR, windowMinutes: 10_080 });
const plan = (provider: string, account: string, name: string, now: number, windows: PlanUsage["windows"], ago = 0): PlanUsage => ({ provider, account, plan: name, windows, updatedAt: now - ago, source: "api" });

const two = (value: number) => String(value).padStart(2, "0");
/** So many tokens of a model on most of the last days. */
function spent(now: number, provider: string, model: string, most: number, days = 30): UsageTokens[] {
  return Array.from({ length: days }, (_, back) => {
    const day = new Date(now - back * DAY);
    const much = Math.round(most * (0.3 + 0.7 * Math.abs(Math.sin(day.getDate() * 1.7 + model.length))));
    return { provider, model, day: `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`, input: much * 0.1, output: much * 0.05, cacheWrite: much * 0.1, cacheRead: much * 0.75 };
  });
}

function shown(look: Look, now: number): UsageSnapshot | null {
  const claude = plan("claude", "ana@acme.com", "max", now, [five(38, now, 3), week(21, now, 96), week(54, now, 96, "seven_day_opus", "Weekly Opus")]);
  const ofClaude = [...spent(now, "claude", "claude-opus-5-5", 7e6), ...spent(now, "claude", "claude-sonnet-5-5", 2e6), ...spent(now, "claude", "claude-haiku-5-5", 3e5)];
  switch (look) {
    case "accounts":
      return null;
    case "none":
      return { readings: [], tokens: [] };
    case "one":
      return { readings: [claude], tokens: ofClaude };
    case "five":
      return {
        readings: [
          claude,
          plan("claude", "ana@example.com", "team", now, [five(9, now, 4), week(72, now, 48)]),
          plan("claude", "ana.with.a.long.name@subsidiary.example.com", "pro", now, [five(96, now, 1), week(88, now, 60)]),
          plan("codex", "ana@acme.com", "plus", now, [five(72, now, 2), week(44, now, 72)]),
          plan("grok", "ana@acme.com", "heavy", now, [week(31, now, 60)]),
        ],
        tokens: [...ofClaude, ...spent(now, "codex", "gpt-6-astra", 3e6), ...spent(now, "grok", "grok-4.5", 1e6, 9), ...["a", "b", "c", "d", "e", "f"].flatMap((one, at) => spent(now, "opencode", `opencode/big-pickle-${one}`, 9e5 / (at + 1)))],
      };
    case "spent":
      return { readings: [plan("claude", "ana@acme.com", "max", now, [five(100, now, 2), week(83, now, 20)]), plan("codex", "ana@acme.com", "plus", now, [five(72, now, -3), week(100, now, 72)], 9 * HOUR)], tokens: spent(now, "claude", "claude-opus-5-5", 7e6, 30).slice(9) };
    case "limits":
      return { readings: [claude], tokens: [] };
    case "tokens":
      return { readings: [], tokens: spent(now, "opencode", "opencode/big-pickle", 2e6) };
  }
}

/** To see Usage in the ways that cannot be brought about at will. Only while the window is developed: to take it out, this file and where it is used go. */
export default function UsageLook({ now, onLook }: { now: number; onLook: (snapshot: UsageSnapshot | null) => void }) {
  const [look, setLook] = useState<Look>("accounts");
  return (
    <LookCorner
      options={LOOKS}
      value={look}
      className="w-36"
      onChange={(next) => {
        setLook(next);
        onLook(shown(next, now));
      }}
    />
  );
}
