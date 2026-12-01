import { describe, expect, it } from "vitest";
import { couldBecomeNoReply, isNoReply } from "./noReply";

describe("isNoReply", () => {
  // The same table as `no_reply_is_told_in_every_way_a_model_writes_it` in crew-core's blocks.rs.
  it("tells the marker in every way a model writes it", () => {
    for (const text of ["NO_REPLY", " NO_REPLY\n", "**NO_REPLY**", "`NO_REPLY`", "NO_REPLY.", "no_reply", '"NO_REPLY"', "**NO_REPLY.**", "_NO_REPLY_", "“NO_REPLY”"]) {
      expect(isNoReply(text), JSON.stringify(text)).toBe(true);
    }
  });

  it("leaves a reply that holds the marker with anything else alone", () => {
    for (const text of ["NO_REPLY, nothing changed", "Nothing new. NO_REPLY", "Done.\n---\nNO_REPLY", "NO REPLY", "NO_REPLY NO_REPLY", "", "   ", "NO", "NO_REPL", "**"]) {
      expect(isNoReply(text), JSON.stringify(text)).toBe(false);
    }
  });
});

describe("couldBecomeNoReply", () => {
  it("holds a non-empty start of the marker, wrapped or not", () => {
    for (const text of ["N", "NO", "NO_", "NO_RE", "**NO_RE", "`NO_REPLY", "NO_REPLY", " NO_REPLY\n"]) {
      expect(couldBecomeNoReply(text), JSON.stringify(text)).toBe(true);
    }
  });

  it("lets everything else through", () => {
    for (const text of ["No", "NOT", "Nothing new", "", "  ", "**", "Hola", "NO_REPLY, nothing"]) {
      expect(couldBecomeNoReply(text), JSON.stringify(text)).toBe(false);
    }
  });
});
