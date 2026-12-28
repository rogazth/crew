import { useEffect } from "react";
import { AskFirst } from "../../../kit/AskFirst";
import { Button } from "../../../kit/Button";
import { CopyButton } from "../../../kit/CopyButton";
import { Page, PageHead } from "../../../kit/Page";
import { QrCode } from "../../../kit/QrCode";
import { ON_PHONE } from "../../../lib/phoneHost";
import { phoneTrouble, removalOf, systemOf, type Phone } from "../../../lib/phones";
import type { PhoneStatus } from "../../../lib/protocol";
import { turnPhone } from "../../../state/phone";
import { usePhones } from "../../../state/phones";
import { goInSettings } from "../../../state/settings";
import { Facts } from "../connectors/Facts";
import { NEW_PHONE } from "../machines/newOnes";
import { PhoneTile } from "../machines/MachineTile";
import { Needed } from "./Needed";
import { useWhere } from "./where";

const back = { name: "Devices", go: () => goInSettings(null) };

/** The page of a phone: how it is, how it is opened there, and the way out of it. */
export function PhonePage({ id }: { id: string }) {
  const { phones, known, door, status } = usePhones();
  const phone = phones.find((one) => one.id === id);
  const gone = known && !phone;
  // Taken out from here, or from somewhere else.
  useEffect(() => {
    if (gone) goInSettings(null);
  }, [gone]);
  return phone && door && status ? <Shown phone={phone} phones={phones} door={door} status={status} /> : null;
}

function Shown({ phone, phones, door, status }: { phone: Phone; phones: readonly Phone[]; door: string; status: PhoneStatus }) {
  const { name, kind, ip, on } = phone;
  const { address, account, needs, busy, problem } = status;
  const trouble = phoneTrouble(status);
  const system = systemOf(kind);
  const where = useWhere(door);
  const facts = [["Status", trouble ?? (on ? "On" : "Off")], ...(system ? [["System", system] as const] : []), ...(ip ? [["Tailscale address", ip] as const] : []), ...(account ? [["Tailscale account", account] as const] : [])] as const;
  return (
    <Page label={name} lands>
      <PageHead title={name} lead={<PhoneTile off={!on} />} back={back}>
        {/* Seen on the phone, taken out it would be gone from under the hand. */}
        {!ON_PHONE && <AskFirst icon="delete" label="Remove" named {...removalOf(phones, phone)} yes={phones.length > 1 ? "Remove all" : "Remove"} problem={problem ?? undefined} onYes={() => turnPhone(door, false)} />}
      </PageHead>
      {trouble ? (
        <div className="mt-7 flex flex-col items-start gap-3 rounded-r3 bg-card p-4 shadow-lift">
          {needs ? (
            <Needed key={needs.kind} needs={needs} envId={door} on={where} busy={busy} />
          ) : (
            <>
              <p role="alert" className="leading-5 wrap-anywhere text-bad select-text">
                {problem}
              </p>
              <Button onClick={() => void turnPhone(door, true)}>Try again</Button>
            </>
          )}
        </div>
      ) : (
        address && (
          <div className="mt-7 flex flex-col items-center gap-x-6 gap-y-4 rounded-r3 bg-card p-4 shadow-lift @min-[480px]:flex-row">
            <QrCode text={address} label="Code to scan with your phone" size={148} />
            <div className="flex w-full min-w-0 flex-1 flex-col items-start gap-3">
              <dl className="flex min-w-0 flex-col">
                <dt className="text-label text-t3">Address</dt>
                <dd className="flex min-w-0 items-center gap-1">
                  <span className="min-w-0 font-medium wrap-anywhere text-t1 select-text">{address}</span>
                  <CopyButton text={address} label="Copy address" />
                </dd>
              </dl>
              {!ON_PHONE && (
                <Button icon="plus" onClick={() => goInSettings(NEW_PHONE)}>
                  Add another phone
                </Button>
              )}
            </div>
          </div>
        )
      )}
      <Facts facts={facts} />
    </Page>
  );
}
