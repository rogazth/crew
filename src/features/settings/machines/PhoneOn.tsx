import { useEffect, type ReactNode } from "react";
import phone from "../../../assets/things/phone.svg";
import { AppTile } from "../../../kit/AppRow";
import { Button } from "../../../kit/Button";
import { CopyButton } from "../../../kit/CopyButton";
import { PagePart } from "../../../kit/Page";
import { QrCode } from "../../../kit/QrCode";
import { Spinner } from "../../../kit/Signal";
import { Switch } from "../../../kit/Switch";
import { openUrl } from "../../../lib/host";
import type { PhoneNeed, PhoneStatus } from "../../../lib/protocol";
import { allowPhone, connectPhone, turnPhone, usePhone, watchPhone } from "../../../state/phone";

const DOWNLOAD = "https://tailscale.com/download";

/** The machine on the person's phone: turned on and off, how to open it there, and what stops it with what they can do. */
export function PhoneOn({ envId, name }: { envId: string; name: string }) {
  useEffect(() => watchPhone(envId), [envId]);
  const status = usePhone((state) => state.of[envId]);
  if (!status) return null;
  const { on, ready, busy, needs, problem } = status;
  return (
    <PagePart name="Phone">
      <div className="@container flex flex-col rounded-r3 bg-card p-3 shadow-lift">
        <div className="flex min-w-0 items-center gap-3">
          <AppTile size={36}>
            <img src={phone} width={24} height={24} alt="" draggable={false} className="block" />
          </AppTile>
          <span className="min-w-0 flex-1 font-medium text-t1">Open on your phone</span>
          {busy && <Spinner />}
          <Switch label="Open on your phone" on={on} onChange={(next) => turnPhone(envId, next)} />
        </div>
        {problem && (
          <Stop bad words={problem}>
            {!needs && <Button onClick={() => turnPhone(envId, !on)}>Try again</Button>}
          </Stop>
        )}
        {needs && <Needed needs={needs} envId={envId} name={name} busy={busy} />}
        {ready && <Ready status={status} />}
      </div>
    </PagePart>
  );
}

/** How it is opened there, once: what there is to do, in its order, beside what the camera reads. */
function Ready({ status: { address, account } }: { status: PhoneStatus }) {
  if (!address) return null;
  return (
    <div className="mt-3 flex flex-col items-center gap-x-6 gap-y-4 border-t border-line px-1 pt-4 pb-1 @min-[480px]:flex-row">
      <QrCode text={address} label="Code to scan with your phone" size={148} />
      <ol className="flex w-full min-w-0 flex-1 flex-col gap-3">
        <Todo at={1}>
          Install Tailscale on it and sign in as <span className="font-medium wrap-anywhere text-t1 select-text">{account}</span>
        </Todo>
        <Todo at={2}>
          Scan the code, or open
          <span className="-my-1 flex min-w-0 items-center gap-1">
            <span className="min-w-0 font-medium wrap-anywhere text-t1 select-text">{address}</span>
            <CopyButton text={address} label="Copy address" />
          </span>
        </Todo>
        <Todo at={3}>Tap Share, then Add to Home Screen</Todo>
      </ol>
    </div>
  );
}

const Todo = ({ at, children }: { at: number; children: ReactNode }) => (
  <li className="flex min-w-0 gap-2.5 leading-5 text-t2">
    <span aria-hidden className="grid size-5 flex-none place-items-center rounded-full bg-box text-small font-medium text-t2 tabular-nums">
      {at}
    </span>
    <span className="min-w-0 flex-1">{children}</span>
  </li>
);

/** What it waits for. Given, it goes on by itself. */
function Needed({ needs, envId, name, busy }: { needs: PhoneNeed; envId: string; name: string; busy: boolean }) {
  switch (needs.kind) {
    case "install":
      return (
        <Stop words={`Tailscale isn’t on ${name}`}>
          <Button icon="web" onClick={() => void openUrl(DOWNLOAD)}>
            Get Tailscale
          </Button>
        </Stop>
      );
    case "start":
      return <Stop words={`Tailscale isn’t running. Open it on ${name}.`} />;
    case "signIn": {
      const { url } = needs;
      return (
        <Stop words={`${name} is signed out of Tailscale`}>
          <Button busy={busy} onClick={() => void (url ? openUrl(url) : connectPhone(envId))}>
            Sign in
          </Button>
        </Stop>
      );
    }
    case "connect":
      return (
        <Stop words={`Tailscale is turned off on ${name}`}>
          <Button busy={busy} onClick={() => void connectPhone(envId)}>
            Turn it on
          </Button>
        </Stop>
      );
    case "https": {
      const { url } = needs;
      if (!url) return <Stop words="HTTPS is off in your Tailscale network. One of its admins can turn it on." />;
      return (
        <Stop words="HTTPS is off in your Tailscale network">
          <Button icon="web" onClick={() => void openUrl(url)}>
            Turn it on
          </Button>
        </Stop>
      );
    }
    case "permission":
      if (needs.ask === "terminal")
        return (
          <Stop words={`Only an administrator can change Tailscale on ${name}. Run this there, once:`}>
            <div className="flex w-full items-center gap-1 rounded-r2 bg-box py-1 pr-1 pl-2.5">
              <code className="min-w-0 flex-1 font-mono text-label wrap-anywhere text-t1 select-text">{needs.command}</code>
              <CopyButton text={needs.command} />
            </div>
          </Stop>
        );
      return (
        <Stop words={`Only an administrator can change Tailscale on ${name}`}>
          <Button busy={busy} onClick={() => allowPhone(envId)}>
            Let {needs.user} change it too
          </Button>
        </Stop>
      );
    case "taken":
      return <Stop words={`Tailscale already opens something else at ${name}’s address: ${needs.by}. Take it out of there to go on.`} />;
    case "page":
      return <Stop words={`Its page isn’t running on ${name}`} />;
  }
}

/** What stops it, and what is done about it. */
const Stop = ({ words, bad = false, children }: { words: string; bad?: boolean; children?: ReactNode }) => (
  <div role={bad ? "alert" : "status"} className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-line px-1 pt-3">
    <p className={`min-w-0 leading-5 text-pretty wrap-anywhere select-text ${bad ? "text-bad" : "text-t1"}`}>{words}</p>
    {children}
  </div>
);
