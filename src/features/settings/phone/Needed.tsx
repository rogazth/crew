import { useState, type ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { CopyButton } from "../../../kit/CopyButton";
import { Spinner } from "../../../kit/Signal";
import type { PhoneNeed } from "../../../lib/protocol";
import { fixOf } from "./fix";

/** What there is to do now, `on` the machine that serves it. Done, wherever that is, it goes on by itself. */
export function Needed({ needs, envId, on, busy }: { needs: PhoneNeed; envId: string; on: string; busy: boolean }) {
  const fix = fixOf(needs, envId);
  switch (needs.kind) {
    case "install":
      return <Away words={`Install Tailscale on ${on} and sign in`} fix={fix!} busy={busy} />;
    case "start":
      return <Waits words={`Open Tailscale on ${on}`} />;
    case "signIn":
      return <Away words={`Tailscale is signed out on ${on}`} fix={fix!} busy={busy} />;
    case "connect":
      return <Here words={`Tailscale is turned off on ${on}`} fix={fix!} busy={busy} />;
    case "https":
      return <Away words={needs.url ? "A phone only opens a private address over HTTPS. It is turned on once, in Tailscale." : "An admin of your Tailscale network has to turn it on: in DNS, press Enable HTTPS."} fix={fix!} busy={busy} />;
    case "permission":
      return needs.ask === "terminal" ? (
        <Waits words={`Only an administrator can change Tailscale on ${on}. Run this there, once:`}>
          <div className="flex w-full items-center gap-1 rounded-r2 bg-box py-1 pr-1 pl-2.5 text-left">
            <code className="min-w-0 flex-1 font-mono text-label wrap-anywhere text-t1 select-text">{needs.command}</code>
            <CopyButton text={needs.command} />
          </div>
        </Waits>
      ) : (
        <Here words={`Only an administrator can change Tailscale on ${on}`} fix={fix!} busy={busy} />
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

type FixProps = { words: string; fix: { does: string; go: () => void }; busy: boolean };

/** Something done with one press. */
const Here = ({ words, fix: { does, go }, busy }: FixProps) => (
  <Words words={words}>
    <Button look="main" busy={busy} onClick={go}>
      {does}
    </Button>
  </Words>
);

/** Something done in a page that opens from here: from then on it is waited for. */
function Away({ words, fix: { does, go }, busy }: FixProps) {
  const [opened, setOpened] = useState(false);
  return (
    <Words words={words}>
      <Button
        look={opened ? "raised" : "main"}
        busy={busy && !opened}
        onClick={() => {
          setOpened(true);
          go();
        }}
      >
        {does}
      </Button>
      {opened && <Waiting />}
    </Words>
  );
}
