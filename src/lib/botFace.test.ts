import { EXPRESSIONS, SHAPES } from "@meowsora/bloub-core";
import { MATERIALS } from "@meowsora/bloub-core/player";
import { describe, expect, it } from "vitest";
import { BLOUB_SET, bloubOf } from "./bloubSet";
import { PARTS, parseFaces, readFace, withFace, writeFace, type Face } from "./botFace";

const captain = "6568fafd-0e27-4b82-b2e8-e0f8410ba427";
const made: Face = { shape: "ghost", coat: "matrix", look: "drowsy", view: "side", body: "#123456", eyes: "#fedcba" };
const facesOf = (raw: string | null) => readFace(captain, parseFaces(raw)[captain]);

/** What the window of 0.13.1 writes back when it gives any bot a face (src/lib/botAvatar.ts there). */
function rewrittenBefore(raw: string): string {
  const out: Record<string, object> = {};
  for (const [id, face] of Object.entries(JSON.parse(raw) as Record<string, { style?: string; seed?: string }>)) {
    const style = ["gaze", "pixelbot", "voxel-bot", "moods"].includes(face.style!) ? face.style : undefined;
    if (style || face.seed) out[id] = { ...(style && { style }), ...(face.seed && { seed: face.seed }) };
  }
  return JSON.stringify({ ...out, other: { style: "moods", seed: "38da9818" } });
}

describe("a bot's face", () => {
  it("can be all that the package has by name", () => {
    expect(PARTS.shape).toEqual(SHAPES.map(({ id }) => id));
    expect(PARTS.look).toEqual(EXPRESSIONS.map(({ id }) => id));
    expect(PARTS.coat).toEqual(MATERIALS);
  });

  it("is kept by its parts, and read as it was", () => {
    for (const face of [made, ...BLOUB_SET]) expect(readFace("any", writeFace(face))).toEqual(face);
    expect(facesOf(withFace(null, captain, made))).toEqual(made);
  });

  it("is by its id while it has none, and by the seed it had from before", () => {
    expect(facesOf(null)).toBe(bloubOf(captain));
    expect(facesOf(`{"${captain}":{"seed":"38da9818"}}`)).toBe(bloubOf("38da9818"));
  });

  it("is a Bloub whatever style it was given", () => {
    for (const style of ["gaze", "pixelbot", "voxel-bot", "moods"]) {
      expect(facesOf(`{"${captain}":{"style":"${style}"}}`)).toBe(bloubOf(captain));
      expect(facesOf(`{"${captain}":{"style":"${style}","seed":"38da9818"}}`)).toBe(bloubOf("38da9818"));
    }
  });

  it("is whole after a window of before gives another bot one", () => {
    expect(facesOf(rewrittenBefore(withFace(null, captain, made)))).toEqual(made);
  });

  it("has by its id the parts that can't be read", () => {
    const { shape, eyes, view } = bloubOf(captain);
    expect(readFace(captain, "bloub:look=firm,shape=banana,body=#ABCDEF,eyes=red,coat=flat,hat=top")).toEqual({ shape, eyes, view, look: "firm", body: "#abcdef", coat: "flat" });
  });

  it("is given without touching those of the others, also what is not known of them", () => {
    const others = { a: { seed: "x", style: "one of tomorrow", more: 1 }, b: 3 };
    expect(JSON.parse(withFace(JSON.stringify(others), captain, made))).toEqual({ ...others, [captain]: { seed: writeFace(made) } });
    for (const broken of ["", "{", "[]", "null", '"x"']) expect(facesOf(withFace(broken, captain, made))).toEqual(made);
    expect(parseFaces('{"a":null,"b":3,"c":{"seed":4},"d":{"seed":""}}')).toEqual({});
  });
});
