import { Text } from "@codemirror/state";
import { useEffect, useState } from "react";
import { createStore, useStore } from "zustand";
import { Calc } from "../../lib/calc";
import { textSource, type SheetSource } from "../../lib/sheetSource";
import { separatorOf, SheetText } from "../../lib/sheetText";
import { ReadSheet } from "../sheet/ReadSheet";

/** The letters of its columns, the line over it, and what its scroll bar takes. */
const AROUND = 88;
const ROW = 28;

/** The words of a file of rows and cells, only to read. No higher than what it has. */
export default function Table({ name, words }: { name: string; words: string }) {
  const [{ calc, state }] = useState(() => reading(name, words));
  const source = useStore(state);
  useEffect(() => () => calc.end(), [calc]);
  return (
    <div style={{ height: `min(${source.rows * ROW + AROUND}px, 70vh)` }} className="flex flex-col overflow-hidden rounded-r3 border border-line">
      <ReadSheet label={name} source={source} />
    </div>
  );
}

function reading(name: string, words: string) {
  const doc = Text.of(words.replace(/^\uFEFF/, "").split(/\r\n?|\n/));
  const sheet = new SheetText(doc, separatorOf(name, doc));
  const calc: Calc = new Calc(sheet, () => state.setState(textSource(sheet, calc), true));
  const state = createStore<SheetSource>()(() => textSource(sheet, calc));
  return { calc, state };
}
