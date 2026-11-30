import { describe, expect, it } from "vitest";
import { opensAsProgram } from "./browser/files";
import { parseTable, previewKind, separatorOf, textOf } from "./filePreview";
import { extensionFor } from "./upload";

const bytes = (...values: number[]) => new Uint8Array(values);

describe("previewKind", () => {
  it("draws PDFs, Word documents, tables and notes, and reads the rest as text", () => {
    expect(previewKind("Informe.PDF")).toBe("pdf");
    expect(previewKind("Tema 2.docx")).toBe("docx");
    expect(previewKind("ventas.csv")).toBe("table");
    expect(previewKind("datos.tsv")).toBe("table");
    expect(previewKind("notas.md")).toBe("markdown");
    expect(previewKind("config.yaml")).toBe("text");
    expect(previewKind("Makefile")).toBe("text");
  });

  it("leaves formats it can't draw to the fallback without reading them", () => {
    for (const name of ["datos.xlsx", "deck.pptx", "viejo.doc", "fotos.zip", "video.mp4"]) expect(previewKind(name)).toBe("none");
  });
});

describe("textOf", () => {
  it("reads UTF-8", () => {
    expect(textOf(new TextEncoder().encode("educación"))).toBe("educación");
  });

  it("reads what Windows saves (Windows-1252) when it isn't UTF-8", () => {
    // "Año;Región" as Excel writes it in Spanish.
    expect(textOf(bytes(0x41, 0xf1, 0x6f, 0x3b, 0x52, 0x65, 0x67, 0x69, 0xf3, 0x6e))).toBe("Año;Región");
  });

  it("is null for binary bytes", () => {
    expect(textOf(bytes(0x50, 0x4b, 0x03, 0x04, 0x00, 0x01))).toBeNull();
    expect(textOf(bytes(0xff, 0x01, 0x02, 0x03, 0x04, 0x05))).toBeNull();
  });
});

describe("separatorOf", () => {
  it("takes whatever the first line has most of", () => {
    expect(separatorOf("Mes,Región,Ventas\n1,2,3", "a.csv")).toBe(",");
    expect(separatorOf("Mes;Región;Ventas\n1,5;2;3", "a.csv")).toBe(";");
    expect(separatorOf("Mes\tVentas", "a.csv")).toBe("\t");
  });

  it("ignores separators inside quotes, and a TSV is always tabs", () => {
    expect(separatorOf('"a;b;c",d,e', "a.csv")).toBe(",");
    expect(separatorOf("a,b,c", "a.tsv")).toBe("\t");
  });
});

describe("parseTable", () => {
  it("keeps quoted separators, newlines and doubled quotes in their cell", () => {
    expect(parseTable('a,"b, c","say ""hi"""\r\n1,"two\nlines",3', ",", 10)).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["1", "two\nlines", "3"],
    ]);
  });

  it("stops at the limit", () => {
    expect(parseTable("1\n2\n3\n4\n", ",", 2)).toEqual([["1"], ["2"]]);
  });
});

describe("opensAsProgram", () => {
  it("is true for apps, scripts and installers, on every system", () => {
    for (const path of ["/x/Run.command", "/x/Tool.app/", "/x/setup.exe", "/x/a.sh", "/x/b.ps1", "/x/c.pkg", "/x/d.AppImage"]) {
      expect(opensAsProgram(path)).toBe(true);
    }
  });

  it("is false for documents", () => {
    for (const path of ["/x/a.docx", "/x/b.pdf", "/x/c.xlsx", "/x/d.txt"]) expect(opensAsProgram(path)).toBe(false);
  });
});

describe("extensionFor", () => {
  it("keeps the file's own extension over its media type", () => {
    expect(extensionFor("Tema 2.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe("docx");
    expect(extensionFor("notes.TXT", "text/plain")).toBe("txt");
  });

  it("takes the media type's for a file with none", () => {
    expect(extensionFor("image", "image/png")).toBe("png");
    expect(extensionFor("blob")).toBe("bin");
  });
});
