import { describe, expect, it } from "vitest";
import { atSpeed, effortOf, isGone, modelLabel, modelOf, modelsFrom, modelsOf, searchModels, speedOf, speedsOf, withFast, withModel, type Choice, type ModelRow } from "./models";

const claude = modelsFrom("claude", [
  { id: "opus", label: "Opus 5.5 (default)", efforts: ["low", "high", "max"], defaultEffort: "high" },
  { id: "haiku", label: "Haiku 5.5", efforts: [] },
  { id: "sonnet", label: "Sonnet 5.5" },
]);
const listed = { claude };
const choice: Choice = { provider: "claude", model: "opus", effort: "max", serviceTier: "fast", autonomy: "auto" };

describe("the models a provider listed", () => {
  it("take the place of the ones Crew knows, and one that names none runs the first", () => {
    expect(modelsOf("claude", listed).map((model) => model.label)).toEqual(["Opus 5.5", "Haiku 5.5", "Sonnet 5.5"]);
    expect(modelOf("claude", "", listed)?.id).toBe("opus");
    expect(modelsOf("codex", listed)[0]!.label).toBe("GPT-6 Astra");
    expect(modelsOf("grok", listed)).toEqual([{ id: "", label: "Grok", efforts: [] }]);
  });

  it("say which one is gone, but only where the list is all there is", () => {
    const pickle = { opencode: modelsFrom("opencode", [{ id: "opencode/big-pickle", label: "Big Pickle" }]) };
    expect(isGone("opencode", "opencode/beam-free", pickle)).toBe(true);
    expect(isGone("opencode", "opencode/beam-free", {})).toBe(false);
    expect(isGone("opencode", "", pickle)).toBe(false);
    expect(isGone("claude", "claude-opus-4-8", listed)).toBe(false);
  });

  it("read well by their id when they are not listed", () => {
    expect(["claude-opus-4-8", "claude-haiku-4-5-20251001", "gpt-5.5", "opencode/glm-5.3-flash"].map((id) => modelLabel("claude", id, {}))).toEqual(["Opus 4.8", "Haiku 4.5", "GPT-5.5", "Glm 5.3 Flash"]);
  });
});

describe("the effort", () => {
  it("is the picked one, or the model's own, or its provider's", () => {
    expect(effortOf("claude", claude[0], "low")).toBe("low");
    expect(effortOf("claude", claude[0], "")).toBe("high");
    expect(effortOf("claude", claude[0], "xhigh")).toBe("high");
    expect(effortOf("claude", claude[2], "")).toBe("high");
  });

  it("is none for a model without that choice", () => {
    expect(effortOf("claude", claude[1], "high")).toBeNull();
    expect(effortOf("opencode", modelOf("opencode", "", {}), "")).toBeNull();
  });
});

describe("another model", () => {
  it("keeps what fits it", () => {
    expect(withModel(choice, "claude", claude[2]!)).toEqual({ ...choice, model: "sonnet" });
    expect(withModel(choice, "claude", claude[1]!).effort).toBe("");
  });

  it("drops a tier that is another provider's, or that it says it does not have", () => {
    const codex = modelsFrom("codex", [{ id: "sol", label: "Sol", tiers: [] }])[0]!;
    expect(withModel(choice, "codex", codex).serviceTier).toBe("");
    expect(withModel({ ...choice, provider: "codex" }, "codex", codex).serviceTier).toBe("");
  });
});

describe("the speed", () => {
  const codex = modelsFrom("codex", [{ id: "sol", label: "Sol", tiers: [{ id: "ultrafast", label: "Ultrafast" }, { id: "fast", label: "Fast" }, { id: "flex", label: "Flex" }] }])[0]!;

  it("goes from the least to the most, and is no choice where there is one", () => {
    expect(speedsOf(codex).map(({ id }) => id)).toEqual(["flex", "default", "fast", "ultrafast"]);
    expect(speedsOf(claude[0])).toEqual([]);
    expect(speedsOf(withFast(claude, false)[0])).toEqual([]);
    expect(speedsOf(withFast(claude, true)[0]).map(({ label }) => label)).toEqual(["Standard", "Fast"]);
  });

  it("is said when it is not the usual one, and only where it is to be had", () => {
    expect(speedOf(codex, "flex")).toBe("Flex");
    expect(speedOf(codex, "default")).toBeNull();
    expect(speedOf(codex, "")).toBeNull();
    expect(speedOf(claude[0], "fast")).toBeNull();
  });

  it("goes back to the usual one by the word its provider has for it", () => {
    expect(atSpeed(choice, "default").serviceTier).toBe("");
    expect(atSpeed({ ...choice, provider: "codex" }, "default").serviceTier).toBe("default");
  });
});

describe("searching", () => {
  const rows: ModelRow[] = ["claude", "codex"].flatMap((provider) => modelsOf(provider, listed).map((model) => ({ provider, model })));
  const found = (query: string) => searchModels(rows, query).map((row) => row.model.label);

  it("finds by name, by provider and by both", () => {
    expect(found("opus")).toEqual(["Opus 5.5"]);
    expect(found("claude hai")).toEqual(["Haiku 5.5"]);
    expect(found("codex")).toHaveLength(3);
    expect(found("")).toHaveLength(rows.length);
  });

  it("forgives missing letters only when nothing has them all", () => {
    expect(found("sont")).toEqual(["Sonnet 5.5"]);
    expect(found("zzz")).toEqual([]);
  });
});
