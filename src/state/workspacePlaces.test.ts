import { expect, it, vi } from "vitest";

const envs: Record<string, string[]> = { home: ["local"], theirs: ["vps"], a: ["local"], b: ["local"], alone: ["vps"] };
vi.mock("../lib/client/registry", async (original) => ({ ...(await original<object>()), envsOf: (id: string) => envs[id] ?? [] }));
vi.mock("./machines", () => ({ machineName: (env: string) => (env === "local" ? "This Mac" : "devbox") }));

const { useWorkspaces } = await import("./workspaces");
const { placesNow } = await import("./workspacePlaces");

const row = (id: string, name: string, more = {}) => ({ id, name, path: `/w/${id}`, createdAt: 0, ...more });

it("says where a workspace is only when another has its name, by its machine or else by its folder", () => {
  useWorkspaces.setState({ list: [row("home", "Home", { home: true }), row("theirs", "Home"), row("alone", "Notes")] });
  expect(placesNow()).toEqual({ theirs: "devbox" });
  useWorkspaces.setState({ list: [row("a", "Site"), row("b", "Site")] });
  expect(placesNow()).toEqual({ a: "a", b: "b" });
});
