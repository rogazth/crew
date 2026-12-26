import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { trace } from "../lib/trace";
import { Button } from "./Button";
import { Empty } from "./Empty";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";

/** A part's code that did not come. The document keeps that failure for the same file, so only a window loaded again can ask for it again. */
const UNLOADED = /dynamically imported module|Unable to preload CSS|Importing a module script failed/i;

type Props = {
  /** What failed, for the trace. */
  what: string;
  /** When it changes, what is drawn here is something else, and is tried. */
  of?: unknown;
  fallback: (retry: () => void) => ReactNode;
  children: ReactNode;
};
type State = { of: unknown; error: unknown };

/** Keeps a part that cannot be drawn, or whose code does not come, from taking the rest of the window with it. */
export class Boundary extends Component<Props, State> {
  state: State = { of: this.props.of, error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? "nothing" };
  }

  static getDerivedStateFromProps({ of }: Props, state: State) {
    return Object.is(of, state.of) ? null : { of, error: null };
  }

  componentDidCatch(error: unknown) {
    // Where it was, and never what it says: a message may quote what the person wrote.
    const { name, message, stack } = error instanceof Error ? error : { name: typeof error, message: "", stack: undefined };
    trace.error("window.part_failed", { part: this.props.what, kind: UNLOADED.test(message) ? "load" : "draw", name, stack });
  }

  retry = () => {
    const { error } = this.state;
    if (error instanceof Error && UNLOADED.test(error.message)) location.reload();
    else this.setState({ error: null });
  };

  render() {
    return this.state.error === null ? this.props.children : this.props.fallback(this.retry);
  }
}

/** Where a page would be. */
export function FailedPlace({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <Empty lead={<Icon name="alert" size={20} />} title={title}>
      <Button className="mt-3" onClick={onRetry}>
        Try again
      </Button>
    </Empty>
  );
}

/**
 * In a corner, for what stands over the window. `asked`: the person opened it, so the keys come here, and go back as it closes.
 */
export function FailedCard({ title, asked = false, onRetry, onClose }: { title: string; asked?: boolean | undefined; onRetry: () => void; onClose?: (() => void) | undefined }) {
  const card = useRef<HTMLDivElement>(null);
  const back = useRef<Element | null>(null);
  const [shut, setShut] = useState(false);
  useEffect(() => {
    if (!asked) return;
    back.current = document.activeElement;
    card.current?.querySelector("button")?.focus();
  }, [asked]);
  if (shut) return null;
  const close = () => {
    if (back.current instanceof HTMLElement && back.current.isConnected) back.current.focus();
    setShut(!onClose);
    onClose?.();
  };
  return (
    <div
      ref={card}
      role="alert"
      className="no-drag fixed right-4 bottom-4 z-50 flex items-center gap-3 rounded-r3 bg-pop py-2.5 pr-2.5 pl-3.5 shadow-float"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        close();
      }}
    >
      <span className="text-label font-medium text-t1">{title}</span>
      <Button small onClick={onRetry}>
        Try again
      </Button>
      <IconButton icon="x" label="Dismiss" onClick={close} />
    </div>
  );
}
