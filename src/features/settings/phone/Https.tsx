import { useEffect, useState } from "react";
import { Button } from "../../../kit/Button";
import { forThisPress, openForPhone, opensItself } from "../../../state/phone";
import { useElsewhere } from "../network/useElsewhere";

/** Where HTTPS is turned on, when the machine can't say the page of its own. */
const CONSOLE = "https://login.tailscale.com/admin/dns";

/** Their Tailscale has HTTPS off, which only its own page turns on. It opens by itself, once for each «Show code», and the code comes up here as soon as
 *  it is on. Who can't turn it on is told so by that page. Under the code's place. */
export function Https({ url, envId }: { url: string | null; envId: string }) {
  const to = url ?? CONSOLE;
  const [itself] = useState(() => opensItself("https"));
  const [again, setAgain] = useState(itself);
  const [awaited, open] = useElsewhere("https", itself);
  useEffect(() => {
    if (forThisPress("https")) openForPhone(envId, to);
  }, [envId, to]);
  const press = () => {
    setAgain(true);
    open(() => openForPhone(envId, to));
  };
  return (
    <>
      <p role="status">Turn it on in {again ? "the page that opened" : "Tailscale"}</p>
      {!awaited && (
        <span data-code="seen" className="mt-1">
          <Button data-first onClick={press}>
            {again ? "Open Tailscale again" : "Open Tailscale"}
          </Button>
        </span>
      )}
    </>
  );
}
