import { lazy, Suspense, useState } from "react";
import { Icon } from "../../../kit/Icon";
import { SentFile } from "../../../kit/SentFile";
import { pasteName, type Extra } from "../../../lib/extras";
import type { Hold } from "./field";

const PastedText = lazy(() => import("./PastedText"));

type ExtraProps = { extra: Extra; extras: readonly Extra[]; onHold: Hold };

function Remove({ label, extra, extras, onHold }: ExtraProps & { label: string }) {
  return (
    <button type="button" className="write-remove" aria-label={`Remove ${label}`} data-tip="Remove" onClick={() => onHold(extras.filter(({ id }) => id !== extra.id))}>
      <Icon name="x" size={14} />
    </button>
  );
}

/** What is asked about, as it was said. */
export function Quote(props: ExtraProps) {
  return (
    <div role="listitem" className="write-quote">
      <p>{props.extra.text}</p>
      <Remove {...props} label="quote" />
    </div>
  );
}

/** A long text that was pasted, as one more thing that goes with the words. */
export function Pasted(props: ExtraProps) {
  const { extra, extras, onHold } = props;
  // It is not looked for until it is opened once, and stays for as long as it closes.
  const [open, setOpen] = useState<boolean | null>(null);
  const [name, long] = pasteName(extra).split(", ");
  return (
    <div role="listitem" className="write-file">
      <SentFile name={name!} says={long} onOpen={() => setOpen(true)}>
        <Remove {...props} label={pasteName(extra)} />
      </SentFile>
      {open !== null && (
        <Suspense>
          <PastedText extra={extra} open={open} onClose={() => setOpen(false)} onSpell={() => onHold(extras.filter(({ id }) => id !== extra.id), extra.text)} />
        </Suspense>
      )}
    </div>
  );
}
