import { CheckIcon, LoaderCircleIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Alert, AlertActions, Button } from "../../chrome/kit";
import { browserCookieSources, browserCookiesRead } from "../../lib/api";
import { cookieSourceLabel, importSummary } from "../../lib/browser/cookies";
import { browserHost } from "../../lib/host";
import type { CookieSource } from "../../lib/protocol";

type Step = { kind: "ask" } | { kind: "busy" } | { kind: "done"; summary: string } | { kind: "failed"; error: string };

type Props = {
  open: boolean;
  onClose: () => void;
  /** Cookies landed: the page can load again, signed in. */
  onImported: () => void;
};

/** The profile imported from last, this run: the next import starts there. */
let lastUsed: string | null = null;

function remember(id: string): void {
  lastUsed = id;
}

/**
 * Picks the browser profile to read, asks before reading its cookies, then
 * says what came over. The profiles are looked up each time it opens, so a
 * browser installed meanwhile shows up. Arrows pick, Enter confirms, Escape
 * cancels; none of them while macOS is asking for the keychain.
 */
export function CookieImportDialog({ open, onClose, onImported }: Props) {
  const action = useRef<HTMLButtonElement>(null);
  // null while the lookup runs.
  const [sources, setSources] = useState<CookieSource[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: "ask" });
  const busy = step.kind === "busy";

  // Each opening starts over: a fresh lookup, back at the question.
  const [shown, setShown] = useState(open);
  if (open !== shown) {
    setShown(open);
    if (open) {
      setSources(null);
      setStep({ kind: "ask" });
    }
  }

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    browserCookieSources()
      .catch(() => [] as CookieSource[])
      .then((found) => {
        if (cancelled) return;
        setSources(found);
        setPicked(found.find((source) => source.id === lastUsed)?.id ?? found[0]?.id ?? null);
        // The button was disabled while the lookup ran, so the dialog's first focus missed it.
        requestAnimationFrame(() => action.current?.focus());
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const source = sources?.find((entry) => entry.id === picked) ?? null;
  const none = sources !== null && sources.length === 0;

  const dismiss = () => {
    if (!busy) onClose();
  };

  const move = (step: 1 | -1) => {
    if (!sources || sources.length < 2) return;
    const at = sources.findIndex((entry) => entry.id === picked);
    const next = sources[Math.max(0, Math.min(sources.length - 1, at + step))];
    if (next) setPicked(next.id);
  };

  const go = async () => {
    const host = browserHost();
    if (step.kind === "done" || none) return onClose();
    if (!source || !host || busy) return;
    remember(source.id);
    setStep({ kind: "busy" });
    try {
      const read = await browserCookiesRead(source.id);
      const written = await host.importCookies(read.cookies);
      const summary = importSummary(written.imported, read.skipped + written.failed, read.google ?? 0);
      setStep({ kind: "done", summary });
      if (written.imported > 0) onImported();
    } catch (error) {
      setStep({ kind: "failed", error: error instanceof Error ? error.message : String(error) });
    }
    // The busy button let go of focus; Enter answers the dialog again.
    requestAnimationFrame(() => action.current?.focus());
  };

  const label = source ? cookieSourceLabel(source) : "";
  const browser = source?.browser ?? "the browser";
  // One profile needs no choosing; the title already names it. Several are listed, the picked one lit.
  const choosing = sources !== null && sources.length > 1 && step.kind !== "done";
  const title =
    sources === null || choosing
      ? "Import cookies"
      : none
        ? "No browser to import from"
        : step.kind === "done"
          ? `Cookies imported from ${label}`
          : `Import cookies from ${label}?`;
  const description =
    sources === null ? (
      <p className="flex items-center gap-2">
        <LoaderCircleIcon aria-hidden className="size-3.5 animate-spin" />
        Looking for browsers on this Mac…
      </p>
    ) : none ? (
      "Crew imports from Chrome and other Chromium browsers, and found none with a profile on this Mac."
    ) : step.kind === "done" ? (
      step.summary
    ) : (
      <div className="flex flex-col gap-2">
        <p>
          Pages open signed in wherever {choosing ? "the chosen profile" : label} is. macOS will ask for {browser}'s keychain entry.
        </p>
        <p>Google accounts don't transfer; sign in here. Some sites may sign you out of {browser}.</p>
      </div>
    );
  return (
    <Alert
      open={open}
      onDismiss={dismiss}
      title={title}
      description={description}
      error={step.kind === "failed" ? step.error : null}
      initialFocus={action}
      onKeyDown={(event) => {
        if (busy) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          move(event.key === "ArrowDown" ? 1 : -1);
          return;
        }
        if (event.key !== "Enter") return;
        event.preventDefault();
        void go();
      }}
    >
      {choosing && <Profiles sources={sources} picked={picked} disabled={busy} onPick={setPicked} />}
      <AlertActions>
        {step.kind !== "done" && !none && (
          <Button variant="ghost" disabled={busy} onClick={dismiss}>
            Cancel
          </Button>
        )}
        <Button
          ref={action}
          variant="primary"
          loading={busy}
          disabled={sources === null}
          onClick={() => void go()}
        >
          {step.kind === "done" ? "Done" : none ? "Close" : "Import"}
        </Button>
      </AlertActions>
    </Alert>
  );
}

/** Every profile found, one picked; long lists scroll inside the dialog. */
function Profiles({
  sources,
  picked,
  disabled,
  onPick,
}: {
  sources: CookieSource[];
  picked: string | null;
  disabled: boolean;
  onPick: (id: string) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  // The picked row stays in view as the arrows walk past the edge.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView({ block: "nearest" });
  }, [picked]);
  return (
    <div
      ref={list}
      role="radiogroup"
      aria-label="Browser profile"
      className="mx-4 mb-3 flex max-h-[min(12rem,35vh)] flex-col overflow-y-auto overscroll-contain rounded-lg bg-card p-1"
    >
      {sources.map((source) => {
        const on = source.id === picked;
        const name = cookieSourceLabel(source);
        return (
          <button
            key={source.id}
            type="button"
            role="radio"
            aria-checked={on}
            // The arrows move the choice from anywhere in the dialog; Tab stays on its buttons.
            tabIndex={-1}
            disabled={disabled}
            title={name}
            onClick={() => onPick(source.id)}
            className={`flex h-8 w-full shrink-0 items-center gap-2 rounded-md px-2 text-left outline-none transition-colors disabled:opacity-50 ${
              on ? "bg-selected text-text" : "text-text-muted hover:bg-hover hover:text-text"
            }`}
          >
            <span className="min-w-0 flex-1 truncate">{name}</span>
            {on && <CheckIcon aria-hidden className="size-3.5 shrink-0" />}
          </button>
        );
      })}
    </div>
  );
}
