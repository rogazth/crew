import { fuzzyMatch } from "./fuzzy";
import type { ListedModel } from "./protocol";
import type { Autonomy, Session } from "./types";

/** How hard a model thinks, least to most, and what each is called. */
export const EFFORTS = { none: "None", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" } as const;
export type Effort = keyof typeof EFFORTS;

export type Model = { id: string; label: string; efforts: Effort[]; defaultEffort?: Effort; tiers?: string[] };
export type Provider = {
  id: string;
  name: string;
  /** Its command, as it is looked for on a machine. */
  binary: string;
  efforts: Effort[];
  /** What it runs when nothing was picked. Its model, where that is Crew's to say and not its own settings'. */
  effort?: Effort;
  model?: string;
  /** Until its command says which it has. */
  models: [id: string, label: string][];
  /** What it lists is all it can run. The others still run some that they no longer show. */
  whole?: boolean;
};

const UP_TO_MAX: Effort[] = ["low", "medium", "high", "xhigh", "max"];

export const PROVIDERS: Provider[] = [
  {
    id: "claude",
    name: "Claude",
    binary: "claude",
    efforts: UP_TO_MAX,
    effort: "high",
    model: "claude-opus-5-5",
    models: [
      ["claude-fable-5-2", "Fable 5.2"],
      ["claude-opus-5-5", "Opus 5.5"],
      ["claude-sonnet-5-5", "Sonnet 5.5"],
      ["claude-haiku-5-5", "Haiku 5.5"],
    ],
  },
  {
    id: "codex",
    name: "Codex",
    binary: "codex",
    efforts: ["minimal", ...UP_TO_MAX],
    effort: "medium",
    models: [
      ["gpt-6-astra", "GPT-6 Astra"],
      ["gpt-6-luna", "GPT-6 Luna"],
      ["gpt-5.6-sol", "GPT-5.6 Sol"],
    ],
  },
  { id: "grok", name: "Grok", binary: "grok", efforts: [], models: [] },
  { id: "opencode", name: "OpenCode", binary: "opencode", efforts: [], models: [["opencode/big-pickle", "Big Pickle"]], whole: true },
];

/** One that Crew no longer runs: its old chats are read, and take nothing new. */
const RETIRED: Record<string, string> = { cursor: "Cursor" };
export const isRetired = (provider: string): boolean => provider in RETIRED;

export const providerOf = (id: string): Provider | undefined => PROVIDERS.find((provider) => provider.id === id);
export const providerName = (id: string): string => providerOf(id)?.name ?? RETIRED[id] ?? id;

/** What each provider's command listed on a machine; none for one that has not said. */
export type Listed = Readonly<Record<string, Model[]>>;

const isEffort = (word: string): word is Effort => word in EFFORTS;

/** "Auto (default)" is Auto. */
const bare = (label: string) => label.replace(/ \(default\)$/, "");

export function modelsFrom(provider: string, rows: readonly ListedModel[]): Model[] {
  const { efforts: all = [] } = providerOf(provider) ?? {};
  return rows.map(({ id, label, efforts, defaultEffort, tiers }) => {
    const own = efforts?.filter(isEffort);
    const usual = defaultEffort && isEffort(defaultEffort) ? defaultEffort : undefined;
    return { id, label: bare(label), efforts: own ?? all, ...(usual && { defaultEffort: usual }), ...(tiers && { tiers: tiers.map((tier) => tier.id) }) };
  });
}

/** One whose models are not known goes by its own name, and runs the one it is set to. */
export function modelsOf(provider: string, listed: Listed): Model[] {
  const { efforts = [], models = [] } = providerOf(provider) ?? {};
  const known = models.length > 0 ? models : [["", providerName(provider)] as const];
  return listed[provider] ?? known.map(([id, label]) => ({ id, label, efforts }));
}

/** The model a chat runs: the one it names, or its provider's first while it names none. Undefined for one that is not listed. */
export function modelOf(provider: string, id: string, listed: Listed): Model | undefined {
  const models = modelsOf(provider, listed);
  return id ? models.find((model) => model.id === id) : models[0];
}

/** A model that is not listed, by its id: `claude-opus-4-8` is Opus 4.8. */
function nameOf(id: string): string {
  const words = id.replace(/^.*\//, "").replace(/^claude-/, "").replace(/-\d{8}$/, "").replace(/(\d)-(?=\d)/g, "$1.");
  return words
    .split("-")
    .map((word) => (word === "gpt" ? "GPT" : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ")
    .replace(/^GPT /, "GPT-");
}

export const modelLabel = (provider: string, id: string, listed: Listed): string => modelOf(provider, id, listed)?.label ?? (id ? nameOf(id) : providerName(provider));

/** It can't be run any more: its provider says all it has, and this is not there. */
export const isGone = (provider: string, id: string, listed: Listed): boolean => id !== "" && Boolean(providerOf(provider)?.whole && listed[provider]) && !modelOf(provider, id, listed);

/** How hard it thinks: as picked, or as it does when nothing was. Null for a model that has no such choice. */
export function effortOf(provider: string, model: Model | undefined, picked: string): Effort | null {
  const efforts = model?.efforts ?? [];
  if (efforts.length === 0) return null;
  const usual = model?.defaultEffort ?? providerOf(provider)?.effort;
  return efforts.find((effort) => effort === picked) ?? efforts.find((effort) => effort === usual) ?? efforts.at(-1)!;
}

const SPEEDS: Record<string, string> = { flex: "Flex", default: "Standard", fast: "Fast", ultrafast: "Ultrafast" };

/** How quickly a model can be served, from the least to the most. None for one that is served in one way. */
export function speedsOf(model: Model | undefined): { id: string; label: string }[] {
  const others = (model?.tiers ?? []).filter((id) => id !== "default");
  if (others.length === 0) return [];
  const order = Object.keys(SPEEDS);
  const place = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  return ["default", ...others].toSorted((a, b) => place(a) - place(b)).map((id) => ({ id, label: SPEEDS[id] ?? id.charAt(0).toUpperCase() + id.slice(1) }));
}

/** The speed that was picked, when it is not the usual one. */
export const speedOf = (model: Model | undefined, serviceTier: string): string | null => (serviceTier === "default" ? null : (speedsOf(model).find(({ id }) => id === serviceTier)?.label ?? null));

/** The choice at another speed. Claude has no word for the usual one. */
export const atSpeed = (choice: Choice, speed: string): Choice => ({ ...choice, serviceTier: speed === "default" && choice.provider === "claude" ? "" : speed });

/** Claude's models with the speeds of the account they run on: its command lists none. */
export const withFast = (models: Model[], fast: boolean): Model[] => models.map((model) => ({ ...model, tiers: fast ? ["fast"] : [] }));

/** What a chat runs with. */
export type Choice = { provider: string; model: string; effort: string; serviceTier: string; autonomy: Autonomy };

export const choiceOf = ({ provider, model, effort, serviceTier = "", autonomy }: Session): Choice => ({ provider, model, effort, serviceTier, autonomy });

/** The choice with another model. What does not fit it goes: an effort it does not have, a tier that is not its own. */
export function withModel(choice: Choice, provider: string, model: Model): Choice {
  const effort = model.efforts.some((one) => one === choice.effort) ? choice.effort : "";
  const serviceTier = provider === choice.provider && (!model.tiers || choice.serviceTier === "default" || model.tiers.includes(choice.serviceTier)) ? choice.serviceTier : "";
  return { ...choice, provider, model: model.id, effort, serviceTier };
}

export type ModelRow = { provider: string; model: Model };

/** Each word starts or is in what a row is called: its name, its provider's, its id. In the order they were listed, the ones whose name has it whole first. */
export function searchModels(rows: readonly ModelRow[], query: string): ModelRow[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...rows];
  const said = ({ provider, model }: ModelRow) => `${providerName(provider)} ${model.label}`.toLowerCase();
  const whole = rows.filter((row) => words.every((word) => said(row).includes(word) || row.model.id.toLowerCase().includes(word)));
  return whole.length ? whole : rows.filter((row) => fuzzyMatch(query, said(row)));
}
