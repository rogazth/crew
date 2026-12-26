import { FindBar as Bar } from "../../kit/FindBar";
import { controlsOf } from "../../state/browserControls";
import { endFind, useFinds } from "./finding";

/** ⌘F in a page: Chromium looks, and says how many there are. */
export function FindBar({ id }: { id: string }) {
  const { text, at, count, asked } = useFinds((finds) => finds[id]!);
  const step = (by: 1 | -1) => text && controlsOf(id)?.look(text, { forward: by > 0 });
  const look = (query: string) => {
    useFinds.setState((finds) => ({ [id]: { ...finds[id]!, text: query } }));
    controlsOf(id)?.look(query);
  };
  const close = () => {
    endFind(id);
    controlsOf(id)?.look("");
    controlsOf(id)?.focus();
  };
  return <Bar label="Find in page" query={text} found={{ at, count }} asked={asked} onQuery={look} onStep={step} onClose={close} />;
}
