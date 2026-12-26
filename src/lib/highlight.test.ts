import { describe, expect, it } from "vitest";
import { highlight } from "./highlight";
import { languageCalled, languageOf, loadLanguage } from "./languages";

describe("languages", () => {
  it("are known by a file's name", () => {
    expect(["a.ts", "a.tsx", "/w/Dockerfile", ".env.local", "a.YML", "Cargo.lock", ".gitignore", "a", "b.xyz"].map(languageOf)).toEqual(["typescript", "tsx", "dockerfile", "ini", "yaml", "toml", null, null, null]);
    expect(languageCalled("C++")).toBe("c");
  });
  it("all load", async () => {
    for (const name of ["swift", "rust", "sql", "shell", "csharp"] as const) expect((await loadLanguage(name)).language).toBeTruthy();
  });
});

describe("highlight", () => {
  it("cuts a block by lines and colours, and leaves its text as it is", async () => {
    const code = 'const a = "b"; // c\n\nrun(1)';
    const lines = (await highlight(code, "ts"))!;
    expect(lines.map((line) => line.map(({ text }) => text).join("")).join("\n")).toBe(code);
    const inked = Object.fromEntries(lines.flat().map(({ text, className }) => [text, className]));
    expect(inked).toMatchObject({ const: "ink-word", '"b"': "ink-string", "// c": "ink-aside", run: "ink-name", "1": "ink-value" });
  });
  it("knows what it does not know", async () => {
    expect(await highlight("a", "klingon")).toBeNull();
  });
});
