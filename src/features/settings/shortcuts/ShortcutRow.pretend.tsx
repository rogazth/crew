import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "../../../kit/Button";
import { CardRow } from "../../../kit/Card";
import { IconButton } from "../../../kit/IconButton";
import { Keys } from "../../../kit/Keys";
import { capsOf, fixedBy, heldCaps, isAsked, pressedChord } from "../../../lib/chords";
import { WORKSPACE_KEYS, type CommandId } from "../../../lib/commandKeys";
import { MODIFIER_KEYS, sameChord, type ChordInput, type ChordSpec } from "../../../lib/keymap";
import { IS_MAC } from "../../../lib/platform";
import { giveKeys, keysOf, ownerOf, putKeysBack, useKeyChoices } from "../../../state/keyChoices.pretend";
import { nameOf } from "./commands";

const PRESS = "Press the keys";
const ADD = IS_MAC ? "Add ⌘ or ⌃" : "Add Ctrl";
const OTHERS = "Try other keys";

/** Keys that are another's. `keeps`: nothing can take them from it. */
type Clash = { chord: ChordSpec; owner: string; keeps: boolean };
type At = { hears: true; held: readonly string[]; says: string } | { hears: false; clash: Clash };

function clashOf(chord: ChordSpec, id: CommandId): Clash | null {
  const nth = WORKSPACE_KEYS.findIndex((keys) => sameChord(keys, chord, IS_MAC));
  const fixed = fixedBy(chord, IS_MAC) ?? (nth < 0 ? null : `Go to workspace ${nth + 1}`);
  if (fixed) return { chord, owner: fixed, keeps: true };
  const owner = ownerOf(useKeyChoices.getState().choices, chord, id);
  return owner && { chord, owner: nameOf(owner), keeps: false };
}

/** What one thing is done with. Pressed, it hears the keys that come next, and they are its own. */
export function ShortcutRow({ id }: { id: CommandId }) {
  const choices = useKeyChoices((state) => state.choices);
  const [at, setAt] = useState<At | null>(null);
  const row = useRef<HTMLButtonElement>(null);
  const name = nameOf(id);
  // The last two of the zoom are the same key on other keyboards.
  const keys = id === "zoom-in" && !choices[id] ? keysOf(choices, id).slice(0, 1) : keysOf(choices, id);

  const end = () => {
    // Before what has the keys goes.
    row.current?.focus({ preventScroll: true });
    setAt(null);
  };
  const take = (chord: ChordSpec) => {
    giveKeys(id, chord);
    end();
  };
  const hear = (input: ChordInput) => {
    const held = heldCaps(input, IS_MAC);
    if (MODIFIER_KEYS.has(input.key)) return setAt({ hears: true, held, says: PRESS });
    if (!isAsked(input, IS_MAC)) return setAt({ hears: true, held: [], says: ADD });
    const chord = pressedChord(input, IS_MAC);
    if (!chord) return setAt({ hears: true, held: [], says: OTHERS });
    const clash = clashOf(chord, id);
    if (clash) setAt({ hears: false, clash });
    else take(chord);
  };

  return (
    <CardRow
      role="listitem"
      name={name}
      press={!at}
      lit={at !== null}
      // Where there is little room, the question takes the place of the name.
      className={at && !at.hears ? "@max-[560px]:[&>span>span:first-child]:hidden" : ""}
      onBlur={({ currentTarget, relatedTarget }) => !currentTarget.contains(relatedTarget) && setAt(null)}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !at) return;
        // Out of the question, and not of the settings.
        event.preventDefault();
        event.stopPropagation();
        end();
      }}
    >
      <button ref={row} type="button" aria-label={`Change ${name}`} aria-pressed={at?.hears ?? false} className="absolute inset-0 rounded-r2 outline-none" onClick={() => setAt(at ? null : { hears: true, held: [], says: PRESS })} />
      {at?.hears && <Hears onKey={hear} onCancel={end} />}
      {at === null && (
        <>
          {choices[id] && (
            <IconButton
              icon="undo"
              label={`Reset ${name}`}
              tip="Reset"
              className="relative -mr-1.5"
              onClick={() => {
                row.current?.focus({ preventScroll: true });
                putKeysBack(id);
              }}
            />
          )}
          <KeysOf keys={keys} />
        </>
      )}
      {at?.hears && (
        <span role="status" className="flex flex-none items-center gap-2 text-label text-t3">
          {at.held.length > 0 ? <Keys caps={at.held} /> : at.says}
        </span>
      )}
      {at && !at.hears && (
        <span className="relative flex min-w-0 items-center gap-3 @max-[560px]:flex-1">
          <Keys caps={capsOf(at.clash.chord, IS_MAC)} />
          <span role="alert" className="min-w-0 flex-1 truncate text-label text-t2">
            Used by {at.clash.owner}
          </span>
          <span className="flex flex-none gap-1.5">
            <Button small look="quiet" autoFocus={at.clash.keeps} onClick={end}>
              Cancel
            </Button>
            {!at.clash.keeps && (
              <Button small autoFocus onClick={() => take(at.clash.chord)}>
                Use here
              </Button>
            )}
          </span>
        </span>
      )}
    </CardRow>
  );
}

/** Several do the same, and any of them does. */
export function KeysOf({ keys, joined = "or" }: { keys: readonly ChordSpec[]; joined?: string }) {
  if (keys.length === 0) return <span className="text-label text-t3">None</span>;
  return (
    <span className="flex flex-none items-center gap-1.5 text-label text-t3">
      {keys.map((one, at) => {
        const caps = capsOf(one, IS_MAC);
        return (
          <span key={caps.join(" ")} className="flex items-center gap-1.5">
            {at > 0 && joined}
            <Keys caps={caps} />
          </span>
        );
      })}
    </span>
  );
}

/** The keys that are pressed are for this and nothing else in the window. */
function Hears({ onKey, onCancel }: { onKey: (input: ChordInput) => void; onCancel: () => void }) {
  const hear = useEffectEvent((event: KeyboardEvent) => {
    const { key, code, metaKey: meta, ctrlKey: ctrl, altKey: alt, shiftKey: shift } = event;
    const bare = !meta && !ctrl && !alt;
    // On to the next, as from anything else.
    if (key === "Tab" && bare) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (event.type === "keyup") {
      if (MODIFIER_KEYS.has(key)) onKey({ key, code, meta, ctrl, alt, shift });
    } else if (key === "Escape" && bare && !shift) onCancel();
    else onKey({ key, code, meta, ctrl, alt, shift });
  });
  useEffect(() => {
    const press = (event: KeyboardEvent) => hear(event);
    addEventListener("keydown", press, true);
    addEventListener("keyup", press, true);
    return () => {
      removeEventListener("keydown", press, true);
      removeEventListener("keyup", press, true);
    };
  }, []);
  return null;
}
