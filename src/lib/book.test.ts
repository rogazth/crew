import { writeOds, writeXlsx } from "hucre";
import { describe, expect, it } from "vitest";
import { bookSource, readBook } from "./book";
import { NotRead } from "./fileProblem";
import { checkOffice } from "./officeZip";

const money = { numFmt: '"$"#,##0.00' };
const made = () =>
  writeXlsx({
    sheets: [
      {
        name: "Budget",
        rows: [["Item", "Cost"], ["Rent", 1250.5], ["Sum", 0.1 + 0.2], ["Paid", new Date(Date.UTC(2026, 0, 5))], ["Id", "007"]],
        cells: new Map([
          ["1,1", { value: 1250.5, style: money }],
          ["5,1", { value: null, formula: "SUM(B2:B3)", formulaResult: 1250.8, style: money }],
        ]),
      },
      { name: "Secret", hidden: true, rows: [["x"]] },
      { name: "Empty", rows: [] },
      { name: "Far", rows: [], cells: new Map([["1048575,16383", { value: 1 }]]) },
    ],
  });
const bufferOf = (bytes: Uint8Array) => bytes.slice().buffer;

describe("readBook", () => {
  it("shows each cell as its format says, with what was typed in it", async () => {
    const [sheet] = await readBook(await made());
    const { shown, written, counts, rows, width } = bookSource(sheet!);
    expect([rows, width]).toEqual([6, 2]);
    expect([shown(1, 1), written(1, 1), counts(1, 1)]).toEqual(["$1,250.50", "1250.5", true]);
    expect([shown(5, 1), written(5, 1)]).toEqual(["$1,250.80", "=SUM(B2:B3)"]);
    expect(shown(2, 1)).toBe("0.3");
    expect([shown(3, 1), written(3, 1)]).toEqual(["2026-01-05", "2026-01-05"]);
    expect([shown(4, 1), counts(4, 1)]).toEqual(["007", false]);
    expect(shown(9, 9)).toBe("");
  });

  it("leaves out the sheets that are hidden, and reads one with a cell at its far end", async () => {
    const sheets = await readBook(await made());
    expect(sheets.map(({ name, rows }) => [name, rows])).toEqual([["Budget", 6], ["Empty", 0], ["Far", 1_048_576]]);
    expect(bookSource(sheets[2]!).shown(1_048_575, 16_383)).toBe("1");
  });

  it("reads an OpenDocument one", async () => {
    const [sheet] = await readBook(await writeOds({ sheets: [{ name: "One", rows: [["Day", 2.5, true], [new Date(Date.UTC(2026, 0, 5)), null, null]] }] }));
    const { shown } = bookSource(sheet!);
    expect([shown(0, 0), shown(0, 1), shown(0, 2), shown(1, 0)]).toEqual(["Day", "2.5", "TRUE", "2026-01-05"]);
  });

  it("says one is damaged", async () => {
    await expect(readBook(new Uint8Array(100))).rejects.toMatchObject({ is: "damaged" });
  });
});

describe("checkOffice", () => {
  const isOf = (bytes: ArrayBuffer) => {
    try {
      checkOffice(bytes);
      return "fine";
    } catch (failure) {
      return failure instanceof NotRead ? failure.is : (failure as Error).message;
    }
  };

  it("tells a whole one from one with a password, a cut one and what is not one", async () => {
    const whole = await made();
    const sealed = new Uint8Array(600);
    sealed.set([0xd0, 0xcf, 0x11, 0xe0]);
    expect(isOf(bufferOf(whole))).toBe("fine");
    expect(isOf(bufferOf(sealed))).toBe("password");
    expect(isOf(bufferOf(whole.slice(0, 900)))).toBe("damaged");
    expect(isOf(new ArrayBuffer(0))).toBe("damaged");
  });

  it("does not open one that says it is far larger than it is", async () => {
    const bytes = await made();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = bytes.byteLength - 22;
    while (view.getUint32(at, true) !== 0x06054b50) at -= 1;
    view.setUint32(view.getUint32(at + 16, true) + 24, 0xf0000000, true);
    expect(isOf(bufferOf(bytes))).toMatch(/too large/i);
  });
});
