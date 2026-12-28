import { useEffect, useState } from "react";
import { Button } from "../../../kit/Button";
import { forThisPress, openForPhone, opensItself } from "../../../state/phone";
import { useElsewhere } from "../network/useElsewhere";

/** Where an admin turns HTTPS on, when the machine can't say the page of its own. */
const CONSOLE = "https://login.tailscale.com/admin/dns";

/** Their Tailscale has HTTPS off, which only its own page turns on. It opens by itself, once for each «Show code», and the code comes up here as soon as
 *  it is on. An admin of it has to, where the person is not one: then nothing opens, and there is the link to send. Under the code's place. */
export function Https({ url, admin, envId }: { url: string | null; admin: boolean; envId: string }) {
  return admin ? <Sent link={url ?? CONSOLE} /> : <TurnOn url={url ?? CONSOLE} envId={envId} />;
}

function TurnOn({ url, envId }: { url: string; envId: string }) {
  const [itself] = useState(() => opensItself("https"));
  const [again, setAgain] = useState(itself);
  const [awaited, open] = useElsewhere("https", itself);
  useEffect(() => {
    if (forThisPress("https")) openForPhone(envId, url);
  }, [envId, url]);
  const press = () => {
    setAgain(true);
    open(() => openForPhone(envId, url));
  };
  return (
    <>
      <p role="status">
        Turn on HTTPS in {again ? "the page that opened" : "Tailscale"}.<span className="block">Your code comes up here.</span>
      </p>
      {/* Its room is there from the start. */}
      <span className="flex h-8 items-center">{!awaited && <Button data-first onClick={press}>{again ? "Open Tailscale again" : "Open Tailscale"}</Button>}</span>
    </>
  );
}

function Sent({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };
  return (
    <>
      <p role="status">
        Only a Tailscale admin can turn on HTTPS.<span className="block">Send them the link. Your code comes up here.</span>
      </p>
      <Button data-first onClick={() => void copy()}>
        {copied ? "Copied" : "Copy link"}
      </Button>
    </>
  );
}
