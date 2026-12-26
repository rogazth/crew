import { useEffect, type ReactNode } from "react";
import { Button } from "../../kit/Button";
import { Icon, type IconName } from "../../kit/Icon";
import { certificateHost, errorCodeLabel, isCertificateError } from "../../lib/browser/certificates";
import { describeLoadError, type LoadError } from "../../lib/browser/loadError";
import { siteName } from "../../lib/browser/url";
import { browserHost } from "../../lib/host";
import { controlsOf } from "../../state/browserControls";
import { liveOf, setLive, useLive, usePages } from "../../state/browserPages";
import { trustHost, useTrusted } from "../../state/browserSites";

/** What stands in a page's place when it does not show: why, in plain words, and what can be done. */
export function PageCover({ id }: { id: string }) {
  const error = useLive((state) => liveOf(state, id).error);
  const crashed = useLive((state) => liveOf(state, id).crashed);
  const hung = useLive((state) => liveOf(state, id).hung);
  const reload = () => controlsOf(id)?.reload();
  if (crashed)
    return (
      <Cover icon="alert" title="This page stopped working">
        <Button onClick={reload}>Reload</Button>
      </Cover>
    );
  if (hung) return <Hung id={id} />;
  if (!error) return null;
  const host = isCertificateError(error.code) ? certificateHost(error.url) : null;
  if (host) return <BadCertificate id={id} error={error} host={host} />;
  const { title, detail } = describeLoadError(error.code, siteName(error.url));
  return (
    <Cover icon="web" title={title} said={detail} code={errorCodeLabel(error.code, error.description)}>
      <Button onClick={reload}>Try again</Button>
    </Cover>
  );
}

type CoverProps = { icon: IconName; title: string; said?: string | undefined; code?: string; children: ReactNode };

function Cover({ icon, title, said, code, children }: CoverProps) {
  return (
    <div role="alert" className="absolute inset-0 z-1 flex flex-col items-center justify-center gap-1 overflow-y-auto bg-card px-6 pb-[8vh] text-center text-t3">
      <span className="mb-2 grid size-11 place-items-center rounded-r3 bg-box text-t2">
        <Icon name={icon} size={20} />
      </span>
      <strong className="font-medium text-balance text-t1">{title}</strong>
      {said && <p className="max-w-80 text-balance">{said}</p>}
      <div className="mt-3 flex max-w-full flex-wrap justify-center gap-2">{children}</div>
      {code && <p className="mt-3 text-small text-quiet select-text">{code}</p>}
    </div>
  );
}

function Hung({ id }: { id: string }) {
  // A process that does not answer takes no order either: it is ended first.
  const end = async () => {
    const { contents, run } = liveOf(useLive.getState(), id);
    if (contents !== null) await browserHost()?.kill(contents).catch(() => {});
    setLive(id, { hung: false, crashed: false, run: run + 1 });
  };
  return (
    <Cover icon="alert" title="This page is not answering">
      <Button onClick={() => setLive(id, { hung: false })}>Wait</Button>
      <Button onClick={() => void end()}>Reload</Button>
    </Cover>
  );
}

/** Hosts that were loaded again because main heard late that the person lets them by. */
const again = new Set<string>();

/** Only the person gets past it, and only here: this is the window's, so nothing in a page nor who drives it can press it. */
function BadCertificate({ id, error, host }: { id: string; error: LoadError; host: string }) {
  const secret = usePages((pages) => pages[id]?.private === true);
  const back = useLive((state) => liveOf(state, id).back);
  const trusted = useTrusted(host);
  useEffect(() => {
    if (!trusted || again.has(host)) return;
    again.add(host);
    controlsOf(id)?.reload();
  }, [trusted, host, id]);
  return (
    <Cover icon="alert" title="This site may not be who it says" said={`The certificate of ${siteName(error.url)} is not valid. Someone could be reading what you send.`} code={errorCodeLabel(error.code, error.description)}>
      {back && (
        <Button look="main" onClick={() => controlsOf(id)?.back()}>
          Go back
        </Button>
      )}
      <Button
        look={back ? "quiet" : "raised"}
        onClick={() => {
          again.add(host);
          trustHost(host, secret);
          controlsOf(id)?.reload();
        }}
      >
        Open it anyway
      </Button>
    </Cover>
  );
}
