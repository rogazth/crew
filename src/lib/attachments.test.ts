import { beforeEach, describe, expect, it, vi } from "vitest";

const asked: string[] = [];
/** What each machine holds at the same path; one that is not listed is out of reach. */
const disks = new Map<string, string>();
vi.mock("./api", () => ({
  readFileBase64: async (path: string, envId?: string) => {
    asked.push(`${envId}:${path}`);
    const data = disks.get(envId ?? "");
    if (data === undefined) throw new Error("out of reach");
    return { mime: "image/png", data };
  },
}));

const { imageSrc } = await import("./attachments");

describe("imageSrc", () => {
  beforeEach(() => {
    asked.length = 0;
    disks.clear();
  });

  it("reads from the machine it is given, and keeps one image per machine", async () => {
    disks.set("local", "TUlORQ==").set("devbox", "VEhFSVJT");
    expect(await imageSrc("/tmp/shot.png", "devbox")).toBe("data:image/png;base64,VEhFSVJT");
    expect(await imageSrc("/tmp/shot.png", "local")).toBe("data:image/png;base64,TUlORQ==");
    expect(await imageSrc("/tmp/shot.png", "devbox")).toBe("data:image/png;base64,VEhFSVJT");
    expect(asked).toEqual(["devbox:/tmp/shot.png", "local:/tmp/shot.png"]);
  });

  it("asks again for one that could not be read", async () => {
    await expect(imageSrc("/tmp/later.png", "devbox")).rejects.toThrow("out of reach");
    disks.set("devbox", "VEhFSVJT");
    expect(await imageSrc("/tmp/later.png", "devbox")).toBe("data:image/png;base64,VEhFSVJT");
  });
});
