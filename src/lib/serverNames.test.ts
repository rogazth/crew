import { describe, expect, it } from "vitest";
import { bareServerName, serverOrigin } from "./serverNames";

describe("server names", () => {
  it.each([
    ["figma", "figma", null],
    ["figma_crew", "figma", "Crew"],
    ["google_drive_ada_example_com_crew", "google_drive_ada_example_com", "Crew"],
    ["claude.ai Figma", "Figma", "claude.ai"],
    ["claude_ai_Figma", "Figma", "claude.ai"],
    ["crew", "crew", null],
    ["plugin:figma:figma", "plugin:figma:figma", null],
  ])("%s reads as %s, from %s", (name, bare, origin) => {
    expect(bareServerName(name)).toBe(bare);
    expect(serverOrigin(name)).toBe(origin);
  });
});
