import { useRef, useState, type ReactNode } from "react";
import { Alert, AlertActions, Button } from "./kit";
import { settle } from "../lib/confirm";

export type Confirm = {
  title: string;
  description: string;
  action: string;
  /** The safe answer's label; "Cancel" unless the question reads better with another. */
  cancel?: string;
  /** "primary" when confirming loses nothing, only changes something; red otherwise. */
  tone?: "danger" | "primary";
  /**
   * Awaited with the action busy; the dialog closes once it resolves. A throw
   * keeps it open with the message, and another Confirm resolved asks that
   * instead, in the same dialog.
   */
  onConfirm: () => void | Promise<void | Confirm>;
};

type Props = {
  confirm: Confirm | null;
  onAsk: (confirm: Confirm) => void;
  onClose: () => void;
  /** What the answer also decides, between the text and the buttons. */
  children?: ReactNode;
};

/** Destructive confirmation: Enter runs the action, Escape cancels. Neither while it runs. */
export function ConfirmDialog({ confirm, onAsk, onClose, children }: Props) {
  const action = useRef<HTMLButtonElement>(null);
  // Held against the prompt it belongs to: the next one starts clean.
  const [run, setRun] = useState<{ of: Confirm; pending: boolean; error: string | null } | null>(null);
  const current = run && run.of === confirm ? run : null;
  const pending = current?.pending ?? false;

  const dismiss = () => {
    if (!pending) onClose();
  };

  const go = () => {
    if (!confirm || pending) return;
    const result = confirm.onConfirm();
    if (!(result instanceof Promise)) return onClose();
    setRun({ of: confirm, pending: true, error: null });
    void settle(result).then((settled) => {
      if (settled.kind === "done") return onClose();
      if (settled.kind === "ask") onAsk(settled.next);
      else setRun({ of: confirm, pending: false, error: settled.error });
      // The busy button let go of focus; Enter answers the prompt again.
      requestAnimationFrame(() => action.current?.focus());
    });
  };

  return (
    <Alert
      open={confirm !== null}
      onDismiss={dismiss}
      title={confirm?.title ?? ""}
      description={confirm?.description}
      error={current?.error}
      // Cancel comes first in the row, but focus starts on the button Enter presses.
      initialFocus={action}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        go();
      }}
    >
      {children}
      <AlertActions>
        <Button variant="ghost" disabled={pending} onClick={dismiss}>
          {confirm?.cancel ?? "Cancel"}
        </Button>
        <Button ref={action} variant={confirm?.tone ?? "danger"} loading={pending} onClick={go}>
          {confirm?.action}
        </Button>
      </AlertActions>
    </Alert>
  );
}
