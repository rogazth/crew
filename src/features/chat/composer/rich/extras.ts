import { invertedEffects } from "@codemirror/commands";
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import type { Extra } from "../../../../lib/extras";

/** What goes with the words from here on. */
export const setExtras = StateEffect.define<readonly Extra[]>();

/** The field draws none of it (Attachments.tsx), and holds it for it to be undone with the words. */
export const extras = StateField.define<readonly Extra[]>({
  create: () => [],
  update: (now, { effects }) => effects.findLast((one) => one.is(setExtras))?.value ?? now,
});

export const holdsExtras = (first: readonly Extra[] = []): Extension => [
  extras.init(() => first),
  invertedEffects.of(({ effects, startState }) => (effects.some((one) => one.is(setExtras)) ? [setExtras.of(startState.field(extras))] : [])),
];
