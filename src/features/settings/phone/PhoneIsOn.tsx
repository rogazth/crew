import { AppRow, AppRows } from "../../../kit/AppRow";
import { AskFirst } from "../../../kit/AskFirst";
import { Button } from "../../../kit/Button";
import { CopyButton } from "../../../kit/CopyButton";
import { PageHead, PagePart } from "../../../kit/Page";
import { QrCode } from "../../../kit/QrCode";
import { ON_PHONE } from "../../../lib/phoneHost";
import { PRETENDS } from "../../../lib/pretend";
import type { PhoneStatus } from "../../../lib/protocol";
import { useKeeper, useMachinesSeen, useSaidHere } from "../../../state/machineList";
import { turnPhone, usePhone } from "../../../state/phone";
import { useSettings } from "../../../state/settings";
import { MachineTile } from "../machines/MachineTile";
import { lineIn } from "../machines/words";

/** Once it is on: how it is opened, what it reaches and the way out of it. */
export function PhoneIsOn({ envId, status: { address, account, problem } }: { envId: string; status: PhoneStatus }) {
  const here = useSaidHere();
  const keeper = useKeeper();
  // A release serves it from one machine, and that one is all it reaches yet.
  const machines = useMachinesSeen().filter(({ id }) => PRETENDS || id === keeper);
  return (
    <>
      <PageHead title="Phone">
        {/* Seen on the phone, turned off it would be gone from under the hand. */}
        {!ON_PHONE && (
          <AskFirst icon="stop" label="Turn off" named question="Turn off your phone?" fact="It can’t open your chats or machines until you turn it on again. What they are doing goes on." yes="Turn off" problem={problem ?? undefined} onYes={() => turnPhone(envId, false)} />
        )}
      </PageHead>
      {address && (
        <div className="mt-7 flex flex-col items-center gap-x-6 gap-y-4 rounded-r3 bg-card p-4 shadow-lift @min-[480px]:flex-row">
          <QrCode text={address} label="Code to scan with your phone" size={148} />
          <div className="flex w-full min-w-0 flex-1 flex-col items-start gap-3">
            <dl className="flex w-full min-w-0 flex-col gap-3">
              <div className="flex min-w-0 flex-col">
                <dt className="text-label text-t3">Address</dt>
                <dd className="flex min-w-0 items-center gap-1">
                  <span className="min-w-0 font-medium wrap-anywhere text-t1 select-text">{address}</span>
                  <CopyButton text={address} label="Copy address" />
                </dd>
              </div>
              {account && (
                <div className="flex min-w-0 flex-col">
                  <dt className="text-label text-t3">Tailscale account</dt>
                  <dd className="font-medium wrap-anywhere text-t1 select-text">{account}</dd>
                </div>
              )}
            </dl>
            {!ON_PHONE && (
              <Button icon="plus" onClick={() => usePhone.setState({ setting: envId, another: true })}>
                Add another phone
              </Button>
            )}
          </div>
        </div>
      )}
      <PagePart name="Machines it reaches">
        <AppRows label="Machines it reaches">
          {machines.map((machine) => (
            <AppRow
              key={machine.id}
              logo={<MachineTile local={machine.local} off={machine.standing === "off"} />}
              name={machine.name}
              line={lineIn(machine, here)}
              off={machine.standing === "off"}
              onOpen={() => useSettings.setState({ section: "machines", inside: machine.id, from: null })}
            />
          ))}
        </AppRows>
      </PagePart>
    </>
  );
}
