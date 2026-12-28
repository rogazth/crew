import { Button } from "../../../kit/Button";
import { Dialog, DialogTitle } from "../../../kit/Dialog";
import { NO_ASKS } from "../../../kit/noAsks";
import { pasteName, type Extra } from "../../../lib/extras";

type PastedTextProps = { extra: Extra; open: boolean; onClose: () => void; /** It goes to the field, letter by letter. */ onSpell: () => void };

/** All of a text that was pasted, to be read before it is sent. */
export default function PastedText({ extra, open, onClose, onSpell }: PastedTextProps) {
  return (
    <Dialog
      open={open}
      label={pasteName(extra)}
      width={640}
      tall={560}
      steady
      head={<DialogTitle>{pasteName(extra)}</DialogTitle>}
      foot={
        <footer className="flex flex-none justify-end px-5 pt-3 pb-4">
          <Button onClick={onSpell}>Turn into text</Button>
        </footer>
      }
      onLeave={onClose}
      asks={NO_ASKS}
      goesOn={() => false}
    >
      <pre data-fade data-first tabIndex={0} aria-label="Text" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-2 font-mono text-small whitespace-pre-wrap wrap-anywhere text-t1 outline-none select-text">
        {extra.text}
      </pre>
    </Dialog>
  );
}
