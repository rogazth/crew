import { useState, type ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { CopyButton } from "../../../kit/CopyButton";
import { Spinner } from "../../../kit/Signal";
import type { PhoneNeed } from "../../../lib/protocol";
import { DOWNLOAD } from "../network/tailscale";
import { allowPhone, connectPhone, openForPhone } from "../../../state/phone";

/** Where an admin turns HTTPS on, when the machine can't say the page of its own. */
const CONSOLE = "https://login.tailscale.com/admin/dns";

/** What there is to do now, `on` the machine that serves it. Done, wherever that is, it goes on by itself. */
export function Needed({ needs, envId, on, busy }: { needs: PhoneNeed; envId: string; on: string; busy: boolean }) {
  switch (needs.kind) {
    case "install":
      return <Away words={`Install Tailscale on ${on} and sign in`} does="Get Tailscale" busy={busy} onOpen={() => openForPhone(envId, DOWNLOAD)} />;
    case "start":
      return <Waits words={`Open Tailscale on ${on}`} />;
    case "signIn": {
      const { url } = needs;
      return <Away words={`Tailscale is signed out on ${on}`} does="Sign in" busy={busy} onOpen={() => (url ? openForPhone(envId, url) : void connectPhone(envId))} />;
    }
    case "connect":
      return (
        <Words words={`Tailscale is turned off on ${on}`}>
          <Button look="main" busy={busy} onClick={() => void connectPhone(envId)}>
            Turn it on
          </Button>
        </Words>
      );
    case "https": {
      const { url } = needs;
      return url ? (
        <Away words="A phone only opens a private address over HTTPS. It is turned on once, in Tailscale." does="Turn on HTTPS" busy={busy} onOpen={() => openForPhone(envId, url)} />
      ) : (
        <Away words="An admin of your Tailscale network has to turn it on: in DNS, press Enable HTTPS." does="Open DNS in Tailscale" busy={busy} onOpen={() => openForPhone(envId, CONSOLE)} />
      );
    }
    case "permission":
      return needs.ask === "terminal" ? (
        <Waits words={`Only an administrator can change Tailscale on ${on}. Run this there, once:`}>
          <div className="flex w-full items-center gap-1 rounded-r2 bg-box py-1 pr-1 pl-2.5">
            <code className="min-w-0 flex-1 font-mono text-label wrap-anywhere text-t1 select-text">{needs.command}</code>
            <CopyButton text={needs.command} />
          </div>
        </Waits>
      ) : (
        <Words words={`Only an administrator can change Tailscale on ${on}`}>
          <Button look="main" busy={busy} onClick={() => void allowPhone(envId)}>
            Let {needs.user} change it too
          </Button>
        </Words>
      );
    case "taken":
      return <Waits words={`Tailscale already opens something else at this address: ${needs.by}. Take it out of there, on ${on}.`} />;
    case "page":
      return <Waits words={`The page your phone opens isn’t running on ${on}`} />;
  }
}

const Words = ({ words, children }: { words: string; children?: ReactNode }) => (
  <>
    <p role="status" className="leading-5 text-pretty wrap-anywhere text-t2 select-text">
      {words}
    </p>
    {children}
  </>
);

const Waiting = () => (
  <span className="flex h-8 items-center gap-2 text-label text-t3">
    <Spinner />
    Waiting for Tailscale
  </span>
);

/** Something done elsewhere, with nothing to press here. */
const Waits = ({ words, children }: { words: string; children?: ReactNode }) => (
  <Words words={words}>
    {children}
    <Waiting />
  </Words>
);

/** Something done in a page that opens from here: from then on it is waited for. */
function Away({ words, does, busy, onOpen }: { words: string; does: string; busy: boolean; onOpen: () => void }) {
  const [opened, setOpened] = useState(false);
  return (
    <Words words={words}>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          look={opened ? "raised" : "main"}
          busy={busy && !opened}
          onClick={() => {
            setOpened(true);
            onOpen();
          }}
        >
          {does}
        </Button>
        {opened && <Waiting />}
      </span>
    </Words>
  );
}
