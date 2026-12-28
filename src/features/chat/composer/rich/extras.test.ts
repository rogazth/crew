import { history, isolateHistory, redo, undo } from "@codemirror/commands";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { expect, it } from "vitest";
import type { Extra } from "../../../../lib/extras";
import { extras, holdsExtras, setExtras } from "./extras";

const paste: Extra = { id: "1", kind: "paste", text: "long" };

it("undoes and does again what goes with the words, each in its turn", () => {
  let state = EditorState.create({ extensions: [history(), holdsExtras()] });
  const say = (spec: TransactionSpec) => (state = state.update(spec).state);
  const go = (command: typeof undo) => command({ state, dispatch: (tr) => (state = tr.state) });
  const now = () => [state.doc.toString(), state.field(extras).length];
  say({ changes: { from: 0, insert: "look " }, userEvent: "input.type" });
  say({ effects: setExtras.of([paste]), annotations: isolateHistory.of("full") });
  say({ changes: { from: 5, insert: "long" }, effects: setExtras.of([]), annotations: isolateHistory.of("full") });
  expect(now()).toEqual(["look long", 0]);
  go(undo);
  expect(now()).toEqual(["look ", 1]);
  go(undo);
  expect(now()).toEqual(["look ", 0]);
  go(redo);
  expect(now()).toEqual(["look ", 1]);
  go(redo);
  expect(now()).toEqual(["look long", 0]);
});
