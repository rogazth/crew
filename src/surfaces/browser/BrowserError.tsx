import { useEffect } from "react";
import { Button } from "../../chrome/kit";
import { certificateHost, errorCodeLabel, isCertificateError } from "../../lib/browser/certificates";
import { describeLoadError, type LoadError } from "../../lib/browser/loadError";
import { trustCertificate, useTrustedCertificates } from "./certificates";

/** Hosts already loaded again once because the list reached main after their refusal. */
const retried = new Set<string>();

type Props =
  | {
      kind: "load";
      error: LoadError;
      onRetry: () => void;
      /** Away from a page whose certificate was refused: back, or to a blank page when there is nothing behind. */
      onBack?: () => void;
      /** A host let past its certificate from here is kept for this run only. */
      incognito?: boolean;
    }
  | { kind: "crash"; onRetry: () => void }
  | { kind: "hung"; onRetry: () => void; onWait: () => void };

const CODE = "font-mono text-[12px] text-text-muted";

/** Covers the guest when the page failed to load, its process died, or it stopped answering. */
export function BrowserError(props: Props) {
  if (props.kind === "load") {
    const host = isCertificateError(props.error.code) ? certificateHost(props.error.url) : null;
    if (host) return <CertificateError {...props} host={host} />;
  }
  const { title, detail } =
    props.kind === "crash"
      ? { title: "This page stopped.", detail: "Its process ended unexpectedly." }
      : props.kind === "hung"
        ? { title: "This page isn't responding.", detail: "Wait, or reload to stop it." }
        : describeLoadError(props.error.code);
  // The code line names it better than "Error -123.".
  const generic = props.kind === "load" && detail === `Error ${props.error.code}.`;
  return (
    <Cover>
      <p className="font-medium text-text">{title}</p>
      {!generic && <p className="max-w-sm text-text-muted">{detail}</p>}
      {props.kind === "load" && (
        <div className="flex max-w-md min-w-0 flex-col items-center gap-0.5">
          <p className={CODE}>{errorCodeLabel(props.error.code, props.error.description)}</p>
          <p className="max-w-full truncate font-mono text-[12px] text-text-muted" title={props.error.url}>
            {props.error.url}
          </p>
        </div>
      )}
      <div className="flex items-center gap-2">
        {props.kind === "hung" && (
          <Button variant="ghost" onClick={props.onWait}>
            Wait
          </Button>
        )}
        <Button variant="secondary" onClick={props.onRetry}>
          {props.kind === "load" ? "Try again" : "Reload"}
        </Button>
      </div>
    </Cover>
  );
}

function Cover({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 overflow-hidden bg-canvas px-6 text-center">
      {children}
    </div>
  );
}

/**
 * A certificate Chromium refused. Getting past it is the person's call alone:
 * the button is Crew's, over the page and never in it, so an agent driving the
 * page has nothing to press. Kept, it lets the host through from then on.
 */
function CertificateError({
  error,
  onRetry,
  onBack,
  incognito = false,
  host,
}: Extract<Props, { kind: "load" }> & { host: string }) {
  const code = errorCodeLabel(error.code, error.description);
  const trusted = useTrustedCertificates()(host) !== null;
  // Refused before the kept list reached main, at launch: once it has, the page loads as the person chose.
  useEffect(() => {
    if (!trusted || retried.has(host)) return;
    retried.add(host);
    onRetry();
  }, [trusted, host, onRetry]);
  return (
    <Cover>
      <p className="font-medium text-text">This site's certificate isn't valid.</p>
      <div className="flex max-w-md min-w-0 flex-col items-center gap-0.5">
        <p className={CODE}>{code}</p>
        <p className="max-w-full truncate font-mono text-[12px] text-text-muted" title={error.url}>
          {host}
        </p>
      </div>
      <div className="flex max-w-full flex-wrap items-center justify-center gap-2">
        <Button
          variant="ghost"
          className="max-w-full min-w-0"
          title={incognito ? "Until Crew quits" : "Crew remembers this site"}
          onClick={() => {
            retried.add(host);
            void trustCertificate(host, code, incognito).then(onRetry);
          }}
        >
          <span className="truncate">Continue to {host}</span>
        </Button>
        {onBack && (
          <Button variant="primary" onClick={onBack}>
            Go back
          </Button>
        )}
      </div>
    </Cover>
  );
}
