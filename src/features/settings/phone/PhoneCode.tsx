import type { ReactNode } from "react";
import { CopyButton } from "../../../kit/CopyButton";
import { QrCode } from "../../../kit/QrCode";
import { WaitLine } from "../../../kit/WaitLine";
import type { PhoneStatus } from "../../../lib/protocol";
import { Drawing } from "../drawings/Drawing";
import { usePlace, type Place } from "./usePlace";
import "./code.css";

type PhoneCodeProps = { status: PhoneStatus | undefined; /** What is awaited while there is no code. */ waits: string; /** What there is to do for it, where it takes the person. */ children?: ReactNode };

/** What the phone's camera reads, its address and its account. While it is on its way there is the phone's drawing in its place, and what is said of the
 *  wait is where the address will be. */
export function PhoneCode({ status, waits, children }: PhoneCodeProps) {
  const address = status?.ready === true ? status.address : null;
  const place = usePlace(address !== null, children !== undefined);
  const seen = place === "soon" ? "seen" : undefined;
  return (
    <>
      <Pictured place={place} address={address} />
      <div className="mt-3 grid w-full flex-none grid-cols-1 *:[grid-area:1/1]">
        {(place === "still" || place === "waits" || place === "comes") && (
          <div className="flex flex-col items-center gap-2 leading-5 text-pretty text-t2">
            {/* Its height is there before it is, and with nothing under it only its words count. */}
            <span className="flex h-8 max-w-full flex-none items-center last:-mb-1.5">
              {place !== "still" && (
                <span data-code="line" data-gone={place === "comes" ? "" : undefined} aria-hidden={place === "comes" || undefined} className="min-w-0">
                  <WaitLine text={waits} />
                </span>
              )}
            </span>
            {children}
          </div>
        )}
        {address !== null && place !== "still" && place !== "waits" && (
          <div data-code={seen} className="flex min-w-0 flex-col items-center">
            <span data-code={seen ? undefined : "address"} className="flex min-h-8 max-w-full min-w-0 items-center gap-1 pl-8">
              <span className="min-w-0 font-medium wrap-anywhere text-t1 select-text">{address}</span>
              <CopyButton text={address} label="Copy address" />
            </span>
            <Under status={status} seen={seen !== undefined} />
          </div>
        )}
      </div>
    </>
  );
}

/** The phone, and then the code: the page that comes up on the one is what becomes the other. */
function Pictured({ place, address }: { place: Place; address: string | null }) {
  const comes = place === "comes";
  return (
    <span className="relative block size-52 flex-none">
      {(place === "waits" || comes) && (
        <span data-gone={comes ? "" : undefined} className="code-phone">
          <Drawing of="phone" />
        </span>
      )}
      {address !== null && place !== "still" && place !== "waits" && (
        <span data-code={comes ? "page" : place === "soon" ? "seen" : undefined} className="relative block">
          <QrCode text={address} label="Code to scan with your phone" size={208} />
        </span>
      )}
    </span>
  );
}

const Under = ({ status, seen }: { status: PhoneStatus | undefined; seen: boolean }) =>
  status?.problem ? (
    <p role="alert" className="mt-2 line-clamp-2 leading-5 text-balance wrap-anywhere text-bad select-text">
      {status.problem}
    </p>
  ) : (
    <p data-code={seen ? undefined : "account"} className="mt-2 leading-5 text-pretty text-t2">
      Your phone needs Tailscale, signed in {status?.account ? "as" : "to"}
      <b className="block font-medium wrap-anywhere text-t1">{status?.account ?? "the same account"}</b>
    </p>
  );
