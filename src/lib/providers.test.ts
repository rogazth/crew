import { beforeEach, describe, expect, it } from "vitest";
import {
  choiceForNewSession,
  defaultModelOf,
  effortsOf,
  fastChoice,
  findModel,
  fitChoice,
  groupListed,
  isRetiredProvider,
  modelLabel,
  modelsOf,
  parseAgentChoice,
  PROVIDERS,
  providerLabel,
  providerLine,
  searchModels,
  selectedEffort,
  setFast,
  setListedModels,
  splitVariant,
  toAccess,
} from "./providers";

/** A listing whose ids carry their effort, labels as the daemon cleans them. */
const LISTED = [
  ["auto", "Auto (default)"],
  ["gpt-5.3-codex-low", "Codex 5.3 Low"],
  ["gpt-5.3-codex", "Codex 5.3"],
  ["gpt-5.3-codex-high", "Codex 5.3 High"],
  ["composer-2.5", "Composer 2.5"],
  ["composer-2.5-fast", "Composer 2.5 Fast"],
  ["grok-4.7-low", "Grok 4.7 Low"],
  ["grok-4.7-low-fast", "Grok 4.7 Low Fast"],
  ["grok-4.7-medium", "Grok 4.7 Medium"],
  ["grok-4.7-high", "Grok 4.7 High"],
  ["grok-4.7-high-fast", "Grok 4.7 High Fast"],
  ["grok-4.7-xhigh", "Grok 4.7 Extra High"],
  ["grok-4.6-medium", "Grok 4.6 Medium"],
  ["grok-4.6-high", "Grok 4.6"],
  ["claude-opus-5-5-low", "Claude Opus 5.5 1M Low"],
  ["claude-opus-5-5-medium", "Claude Opus 5.5 1M"],
  ["claude-opus-5-5-max", "Claude Opus 5.5 1M Max"],
  ["claude-fable-5-1-thinking-high", "Claude Fable 5.1 1M Thinking (NO ZDR)"],
  ["claude-fable-5-1-thinking-xhigh", "Claude Fable 5.1 1M Extra High Thinking (NO ZDR)"],
  ["gpt-5.5-high", "GPT-5.5 1M High"],
  ["gpt-5.5-extra-high", "GPT-5.5 1M Extra High"],
  ["claude-4.6-opus-high-thinking", "Claude Opus 4.6 1M Thinking"],
  ["claude-4.6-opus-max-thinking", "Claude Opus 4.6 1M Max Thinking"],
  ["claude-4.6-sonnet-medium-thinking", "Claude Sonnet 4.6 1M Thinking"],
  ["muse-spark-1.3-minimal", "Muse Spark 1.3 1M Minimal"],
  ["muse-spark-1.3-high", "Muse Spark 1.3 1M"],
].map(([id, label]) => ({ id: id!, label: label! }));

/** A Grok listing whose ids carry their effort and their fast run. */
const GROK_LISTED = [
  ["grok-4.7-low", "Grok 4.7 Low"],
  ["grok-4.7-low-fast", "Grok 4.7 Low Fast"],
  ["grok-4.7-medium", "Grok 4.7 Medium"],
  ["grok-4.7-high", "Grok 4.7 High"],
  ["grok-4.7-high-fast", "Grok 4.7 High Fast"],
  ["grok-4.7-xhigh", "Grok 4.7 Extra High"],
  ["grok-4.6-medium", "Grok 4.6 Medium"],
  ["grok-4.6-high", "Grok 4.6"],
  ["grok-4.6-max", "Grok 4.6 Max"],
  ["grok-code-2", "Grok Code 2"],
  ["grok-code-2-fast", "Grok Code 2 Fast"],
].map(([id, label]) => ({ id: id!, label: label! }));

const listGrok = () => setListedModels("grok", GROK_LISTED);

describe("splitVariant", () => {
  it("finds the effort wherever the id puts it", () => {
    expect(splitVariant("grok-4.7-high-fast")).toEqual({ base: "grok-4.7", effort: "high", fast: true });
    expect(splitVariant("claude-opus-5-thinking-xhigh")).toEqual({ base: "claude-opus-5-thinking", effort: "xhigh", fast: false });
    expect(splitVariant("claude-4.6-opus-max-thinking")).toEqual({ base: "claude-4.6-opus-thinking", effort: "max", fast: false });
    expect(splitVariant("gpt-5.5-extra-high")).toEqual({ base: "gpt-5.5", effort: "xhigh", fast: false });
    expect(splitVariant("composer-2.5")).toEqual({ base: "composer-2.5", effort: null, fast: false });
    expect(splitVariant("composer-2.5-fast")).toEqual({ base: "composer-2.5", effort: null, fast: true });
  });
});

describe("groupListed", () => {
  const models = groupListed(LISTED);
  const byLabel = (label: string) => models.find((m) => m.label === label);

  it("folds a model's efforts into one row, its default the one the label leaves bare", () => {
    expect(byLabel("Grok 4.7")).toEqual({
      // Every one of its labels names an effort: medium, then.
      id: "grok-4.7-medium",
      label: "Grok 4.7",
      variants: { low: "grok-4.7-low", medium: "grok-4.7-medium", high: "grok-4.7-high", xhigh: "grok-4.7-xhigh" },
      fastVariants: { low: "grok-4.7-low-fast", high: "grok-4.7-high-fast" },
    });
    expect(byLabel("Grok 4.6")?.id).toBe("grok-4.6-high");
    expect(byLabel("Claude Opus 5.5 1M")?.id).toBe("claude-opus-5-5-medium");
    expect(byLabel("Claude Fable 5.1 1M Thinking (NO ZDR)")?.variants).toEqual({
      high: "claude-fable-5-1-thinking-high",
      xhigh: "claude-fable-5-1-thinking-xhigh",
    });
  });

  it("folds fast ids into the model, one per effort that has a sibling", () => {
    expect(byLabel("Grok 4.7 Fast")).toBeUndefined();
    listGrok();
    expect(fastChoice("grok", "grok-4.7-high")).toEqual({ on: false, available: true });
    expect(fastChoice("grok", "grok-4.7-high-fast")).toEqual({ on: true, available: true });
    expect(fastChoice("grok", "grok-4.7-xhigh")).toEqual({ on: false, available: false });
    expect(fastChoice("grok", "grok-code-2-fast")).toEqual({ on: true, available: true });
    expect(setFast("grok", "grok-4.7-high", true)).toBe("grok-4.7-high-fast");
    expect(setFast("grok", "grok-4.7-high-fast", false)).toBe("grok-4.7-high");
    expect(setFast("grok", "grok-4.7-xhigh", true)).toBe("grok-4.7-xhigh");
    expect(setFast("grok", "grok-code-2-fast", false)).toBe("grok-code-2");
  });

  it("reads an id with no effort beside ones that have one as medium", () => {
    expect(byLabel("Codex 5.3")).toEqual({
      id: "gpt-5.3-codex",
      label: "Codex 5.3",
      variants: { low: "gpt-5.3-codex-low", medium: "gpt-5.3-codex", high: "gpt-5.3-codex-high" },
    });
  });

  it("takes the odd spellings: extra-high, an effort before -thinking, minimal", () => {
    expect(byLabel("GPT-5.5 1M")?.variants).toEqual({ high: "gpt-5.5-high", xhigh: "gpt-5.5-extra-high" });
    expect(byLabel("Claude Opus 4.6 1M Thinking")?.variants).toEqual({
      high: "claude-4.6-opus-high-thinking",
      max: "claude-4.6-opus-max-thinking",
    });
    expect(byLabel("Muse Spark 1.3 1M")?.variants).toEqual({ minimal: "muse-spark-1.3-minimal", high: "muse-spark-1.3-high" });
  });

  it("keeps the tiers a listing spoke of, including none", () => {
    const models = groupListed([
      { id: "gpt-6-luna", label: "GPT-6 Luna", tiers: [{ id: "default", label: "Standard" }, { id: "fast", label: "Fast" }, { id: "fast", label: "Fast" }] },
      { id: "gpt-5.5", label: "GPT-5.5", tiers: [] },
      { id: "composer-2.5", label: "Composer" },
    ]);
    expect(models.find((model) => model.id === "gpt-6-luna")?.tiers).toEqual([{ id: "fast", label: "Fast" }]);
    expect(models.find((model) => model.id === "gpt-5.5")?.tiers).toEqual([]);
    expect(models.find((model) => model.id === "composer-2.5")?.tiers).toBeUndefined();
  });

  it("joins a fast model the listing names on its own to the standard one", () => {
    const models = groupListed([
      { id: "grok-4.7", label: "Grok 4.7", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high" },
      { id: "grok-4.7-build-fast", label: "Grok 4.7 Fast", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high" },
      { id: "grok-4.6", label: "Grok 4.6", efforts: ["high", "medium", "low"], defaultEffort: "high" },
    ]);
    expect(models.map((model) => model.label)).toEqual(["Grok 4.7", "Grok 4.6"]);
    expect(models[0]).toMatchObject({
      id: "grok-4.7",
      label: "Grok 4.7",
      fastId: "grok-4.7-build-fast",
      efforts: ["low", "medium", "high", "xhigh"],
      defaultEffort: "high",
    });
    setListedModels("grok", [
      { id: "grok-4.7", label: "Grok 4.7", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high" },
      { id: "grok-4.7-build-fast", label: "Grok 4.7 Fast", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high" },
    ]);
    expect(fastChoice("grok", "grok-4.7")).toEqual({ on: false, available: true });
    expect(fastChoice("grok", "grok-4.7-build-fast")).toEqual({ on: true, available: true });
    expect(setFast("grok", "grok-4.7", true)).toBe("grok-4.7-build-fast");
    expect(setFast("grok", "grok-4.7-build-fast", false)).toBe("grok-4.7");
    expect(fitChoice({ provider: "grok", model: "grok-4.7-build-fast", effort: "low", access: "full" })).toMatchObject({
      model: "grok-4.7-build-fast",
      effort: "low",
    });
    // The menu shows the model's default while the stored effort stays unset.
    expect(selectedEffort("grok", "grok-4.7", "")).toBe("high");
    expect(selectedEffort("grok", "grok-4.7-build-fast", "low")).toBe("low");
  });

  it("leaves a model with one effort, or none, as it is", () => {
    expect(byLabel("Claude Sonnet 4.6 1M Thinking")).toEqual({ id: "claude-4.6-sonnet-medium-thinking", label: "Claude Sonnet 4.6 1M Thinking" });
    expect(byLabel("Composer 2.5")).toEqual({ id: "composer-2.5", label: "Composer 2.5", fastId: "composer-2.5-fast" });
    expect(models[0]).toEqual({ id: "auto", label: "Auto", note: "Default" });
  });
});

describe("searchModels", () => {
  it("finds a model by label across providers", () => {
    setListedModels("opencode", [{ id: "opencode/claude-opus-5-5", label: "Claude Opus 5.5" }]);
    const hits = searchModels(PROVIDERS, "opus");
    expect(hits.some((hit) => hit.provider === "claude" && hit.model.label === "Opus 5.5")).toBe(true);
    expect(hits.some((hit) => hit.provider === "opencode")).toBe(true);
    expect(hits.some((hit) => hit.model.label.includes("Sonnet"))).toBe(false);
  });

  it("finds a model by an id its label does not spell, variants included", () => {
    expect(searchModels(PROVIDERS, "gpt-6-astra")[0]).toMatchObject({ provider: "codex", model: { label: "GPT-6 Astra" } });
    listGrok();
    expect(searchModels(PROVIDERS, "grok-4.7-xhigh")[0]).toMatchObject({ provider: "grok", model: { label: "Grok 4.7" } });
  });

  it("lists equally good matches newest first, as the registry orders them", () => {
    const claude = searchModels(PROVIDERS, "sonnet").filter((hit) => hit.provider === "claude");
    expect(claude.map((hit) => hit.model.label)).toEqual(["Sonnet 5.5", "Sonnet 5", "Sonnet 4.6", "Sonnet 4.5"]);
  });

  it("lists a family newest first whatever order the CLI listed it in", () => {
    // Listed oldest first: Grok 4.5 ahead of 4.7.
    setListedModels("grok", [{ id: "grok-4.5-high", label: "Grok 4.5" }, ...GROK_LISTED]);
    const grok = searchModels(PROVIDERS, "grok 4").filter((hit) => hit.provider === "grok");
    expect(grok.map((hit) => hit.model.label)).toEqual(["Grok 4.7", "Grok 4.6", "Grok 4.5"]);
  });

  it("does not stitch a query together from separate fields of one model", () => {
    setListedModels("opencode", [{ id: "opencode/nemotron-3.5-super-vl-free", label: "Nemotron 3.5 Super VL Free" }]);
    const hits = searchModels(PROVIDERS, "sonn");
    expect(hits.some((hit) => hit.model.label.includes("Nemotron"))).toBe(false);
    expect(hits[0]?.model.label).toContain("Sonnet");
  });

  it("puts the provider a query names ahead of another's model of the same name", () => {
    setListedModels("opencode", [{ id: "opencode/grok-4.7", label: "Grok 4.7" }, { id: "opencode/gpt-5.3-codex", label: "Codex 5.3" }]);
    setListedModels("grok", [{ id: "grok-4.7", label: "Grok 4.7" }, { id: "grok-4.6", label: "Grok 4.6" }]);
    expect(searchModels(PROVIDERS, "grok").slice(0, 2).map((hit) => hit.provider)).toEqual(["grok", "grok"]);
    expect(searchModels(PROVIDERS, "codex")[0]?.provider).toBe("codex");
    expect(searchModels(PROVIDERS, "opencode grok")[0]?.provider).toBe("opencode");
  });

  it("matches nothing for a blank query", () => {
    expect(searchModels(PROVIDERS, "   ")).toEqual([]);
  });
});

describe("a provider whose CLI lists its models", () => {
  beforeEach(listGrok);

  it("offers what the CLI listed, Grok 4.7 included", () => {
    expect(modelsOf("grok").some((m) => m.label === "Grok 4.7")).toBe(true);
    expect(findModel("grok", "grok-4.7-xhigh")?.id).toBe("grok-4.7-medium");
    expect(modelLabel("grok", "grok-4.7-xhigh")).toBe("Grok 4.7");
    expect(effortsOf("grok", "grok-4.7-high")).toEqual(["low", "medium", "high", "xhigh"]);
  });

  it("reads the effort from the id, and picks the id from the effort", () => {
    const base = { provider: "grok", effort: "", access: "full" } as const;
    expect(fitChoice({ ...base, model: "grok-4.7-xhigh" })).toMatchObject({ model: "grok-4.7-xhigh", effort: "xhigh" });
    expect(fitChoice({ ...base, model: "grok-4.7-xhigh", effort: "low" })).toMatchObject({ model: "grok-4.7-low", effort: "low" });
    // Another model keeps the effort when it has it, else takes its own default.
    expect(fitChoice({ ...base, model: "grok-4.6-medium", effort: "max" })).toMatchObject({ model: "grok-4.6-max", effort: "max" });
    expect(fitChoice({ ...base, model: "grok-4.7-high", effort: "max" })).toMatchObject({ model: "grok-4.7-high", effort: "high" });
  });

  it("leaves a model without efforts without one", () => {
    expect(fitChoice({ provider: "grok", model: "grok-code-2", effort: "high", access: "full" })).toMatchObject({ model: "grok-code-2", effort: "" });
  });

  it("keeps fast across an effort that has a sibling, and drops it when the new one does not", () => {
    const base = { provider: "grok" as const, access: "full" as const };
    expect(fitChoice({ ...base, model: "grok-4.7-high-fast", effort: "low" })).toMatchObject({ model: "grok-4.7-low-fast", effort: "low" });
    expect(fitChoice({ ...base, model: "grok-4.7-high-fast", effort: "xhigh" })).toMatchObject({ model: "grok-4.7-xhigh", effort: "xhigh" });
    expect(fitChoice({ ...base, model: "grok-code-2-fast", effort: "high" })).toMatchObject({ model: "grok-code-2-fast", effort: "" });
  });

  it("keeps a service tier the catalog has not refused, and drops one it has", () => {
    setListedModels("codex", [
      { id: "gpt-6-luna", label: "GPT-6 Luna", tiers: [{ id: "fast", label: "Fast" }] },
      { id: "gpt-5.5", label: "GPT-5.5", tiers: [] },
    ]);
    const base = { provider: "codex" as const, effort: "high" as const, access: "auto" as const };
    expect(fitChoice({ ...base, model: "gpt-6-luna", serviceTier: "fast" }).serviceTier).toBe("fast");
    expect(fitChoice({ ...base, model: "gpt-6-luna", serviceTier: "default" }).serviceTier).toBe("default");
    expect(fitChoice({ ...base, model: "gpt-5.5", serviceTier: "fast" }).serviceTier).toBe("");
    expect(fitChoice({ ...base, model: "gpt-6-astra", serviceTier: "fast" }).serviceTier).toBe("fast");
  });

  it("does not touch providers that list nothing", () => {
    expect(fitChoice({ provider: "claude", model: "claude-opus-5-5", effort: "", access: "full" }).effort).toBe("high");
  });

  it("replaces an opencode model the live list dropped with the list's default", () => {
    setListedModels("opencode", [
      { id: "opencode/old", label: "Old" },
      { id: "opencode/flint-40b-free", label: "Flint 40B (default)" },
    ]);
    expect(defaultModelOf("opencode")).toBe("opencode/flint-40b-free");
    expect(fitChoice({ provider: "opencode", model: "opencode/muse-spark-1.3-contributor-free", effort: "", access: "full" }).model).toBe(
      "opencode/flint-40b-free",
    );
    expect(fitChoice({ provider: "opencode", model: "opencode/old", effort: "", access: "full" }).model).toBe("opencode/old");
  });
});

describe("choiceForNewSession", () => {
  const defaults = { provider: "claude" as const, model: "claude-opus-5-5", effort: "high" as const, access: "full" as const };

  it("keeps a picked model whose id names its effort", () => {
    listGrok();
    expect(choiceForNewSession({ provider: "grok", model: "grok-4.7-xhigh", effort: "", access: "full" }, defaults)).toMatchObject({
      model: "grok-4.7-xhigh",
      effort: "xhigh",
    });
  });

  it("leaves codex, opencode and grok unnamed so the daemon reads the CLI", () => {
    expect(choiceForNewSession("codex", defaults)).toMatchObject({ provider: "codex", model: "", effort: "", access: "full" });
    expect(choiceForNewSession("opencode", defaults)).toMatchObject({ provider: "opencode", model: "", effort: "", access: "full" });
    expect(choiceForNewSession("grok", defaults)).toMatchObject({ provider: "grok", model: "", effort: "", access: "full" });
  });

  it("keeps a grok model that was picked and leaves an unpicked effort unset", () => {
    setListedModels("grok", [
      { id: "grok-4.7", label: "Grok 4.7", efforts: ["xhigh", "high", "medium", "low"], defaultEffort: "high" },
      { id: "grok-4.5", label: "Grok 4.5", efforts: ["high", "medium", "low"], defaultEffort: "high" },
    ]);
    expect(effortsOf("grok", "grok-4.7")).toEqual(["low", "medium", "high", "xhigh"]);
    expect(effortsOf("grok", "grok-4.5")).toEqual(["low", "medium", "high"]);
    expect(choiceForNewSession({ provider: "grok", model: "grok-4.7", effort: "", access: "full" }, defaults)).toMatchObject({
      model: "grok-4.7",
      effort: "",
    });
    expect(choiceForNewSession({ provider: "grok", model: "grok-4.7", effort: "xhigh", access: "full" }, defaults)).toMatchObject({
      model: "grok-4.7",
      effort: "xhigh",
    });
    expect(choiceForNewSession({ provider: "grok", model: "grok-4.5", effort: "xhigh", access: "auto" }, defaults)).toMatchObject({
      model: "grok-4.5",
      effort: "",
      access: "auto",
    });
  });

  it("keeps a codex model that was picked", () => {
    expect(choiceForNewSession({ provider: "codex", model: "gpt-5.5", effort: "low", access: "auto" }, defaults)).toMatchObject({
      model: "gpt-5.5",
      effort: "low",
      access: "auto",
    });
  });

  it("still names claude's own default", () => {
    expect(choiceForNewSession("claude", defaults)).toMatchObject({ provider: "claude", model: "claude-opus-5-5", effort: "high" });
  });
});

describe("a provider Crew no longer runs", () => {
  it("names an old session's provider readably, never blank", () => {
    expect(providerLabel("grok")).toBe("Grok");
    expect(isRetiredProvider("cursor")).toBe(true);
    expect(isRetiredProvider("grok")).toBe(false);
    expect(providerLabel("cursor")).toBe("Cursor");
    expect(providerLabel("someday")).toBe("someday");
    expect(providerLine("cursor", "auto")).toBe("Cursor auto");
    expect(parseAgentChoice(JSON.stringify({ provider: "cursor", model: "auto", effort: "", access: "full" }))).toBeNull();
  });
});

describe("access", () => {
  it("is auto or full: a level Crew no longer has, or a word it does not know, is auto, never full", () => {
    expect(toAccess("full")).toBe("full");
    for (const old of ["auto", "ask", "edits", "yolo", undefined]) expect(toAccess(old)).toBe("auto");
  });

  it("reads a saved choice made with ask as auto, and one with no access as the default", () => {
    const saved = (access?: string) =>
      parseAgentChoice(JSON.stringify({ provider: "claude", model: "claude-opus-5-5", effort: "high", ...(access ? { access } : {}) }));
    expect(saved("ask")?.access).toBe("auto");
    expect(saved("edits")?.access).toBe("auto");
    expect(saved("full")?.access).toBe("full");
    expect(saved()?.access).toBe("full");
  });

  it("keeps auto on every provider", () => {
    for (const provider of PROVIDERS) {
      expect(fitChoice({ provider: provider.id, model: "", effort: "", access: "auto" }).access).toBe("auto");
    }
  });
});
