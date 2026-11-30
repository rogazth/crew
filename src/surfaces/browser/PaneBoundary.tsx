import { Component, type ReactNode } from "react";
import { Button } from "../../chrome/kit";

type Props = { children: ReactNode };
type State = { error: Error | null; attempt: number };

/**
 * One browser pane that throws takes only itself down: without this, an error
 * in any pane's render or effects unmounts the whole window. The pane is
 * mounted afresh on Try again; its guest is rebuilt, as after a crash.
 */
export class PaneBoundary extends Component<Props, State> {
  override state: State = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  override componentDidCatch(error: Error): void {
    console.error("A browser pane failed:", error);
  }

  override render(): ReactNode {
    const { error, attempt } = this.state;
    if (!error) return <PaneKey key={attempt}>{this.props.children}</PaneKey>;
    return (
      <div
        role="alert"
        className="flex h-full flex-col items-center justify-center gap-3 bg-canvas p-6 text-center text-text"
      >
        <p className="font-medium">This tab ran into a problem.</p>
        <p className="max-w-96 text-[12px] text-text-muted">{error.message}</p>
        <Button size="sm" onClick={() => this.setState((current) => ({ error: null, attempt: current.attempt + 1 }))}>
          Try again
        </Button>
      </div>
    );
  }
}

/** Remounts what it holds whenever its key changes. */
function PaneKey({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
