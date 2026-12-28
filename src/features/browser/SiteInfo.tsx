import { Popover } from "@base-ui/react/popover";
import { useState } from "react";
import { Button } from "../../kit/Button";
import { Icon, type IconName } from "../../kit/Icon";
import { PopCard } from "../../kit/PopCard";
import { Select, type Option } from "../../kit/Select";
import { certificateHost, isCertificateError } from "../../lib/browser/certificates";
import { aliasOfHost } from "../../lib/browser/machines";
import { isNearPermission, originOf, PERMISSION_LABELS, SITE_PERMISSIONS, type SiteDecision } from "../../lib/browser/permissions";
import { siteName, siteSecurity, type SiteSecurity } from "../../lib/browser/url";
import { browserHost } from "../../lib/host";
import { controlsOf, useAddress } from "../../state/browserControls";
import { liveOf, useLive, usePages } from "../../state/browserPages";
import { decideSite, distrustHost, useSitePermissions, useTrusted } from "../../state/browserSites";
import { PERMISSION_ICON } from "./permissionIcons";

const LOOKS: Partial<Record<SiteSecurity, IconName>> = { secure: "lock", insecure: "alert", local: "laptop" };

/** What leads the address: how the page is reached. It opens what is known of its site. */
export function SiteInfo({ id, typing }: { id: string; typing: boolean }) {
  const address = useAddress(id);
  const secret = usePages((pages) => pages[id]?.private === true);
  const refused = useLive((state) => isCertificateError(liveOf(state, id).error?.code ?? 0));
  const trusted = useTrusted(certificateHost(address));
  const security = refused || trusted ? "insecure" : siteSecurity(address);
  const look = LOOKS[security];
  const there = aliasOf(address) !== null;
  if (typing || !look)
    return (
      <span className="grid w-8 flex-none place-items-center text-t3">
        <Icon name={secret ? "private" : !typing && security === "file" ? "file" : "search"} size={15} />
      </span>
    );
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label="About this site"
        data-tip="About this site"
        className="mx-1 grid size-6 flex-none place-items-center rounded-[5px] text-t3 transition-colors duration-120 hover:bg-on hover:text-t1 aria-expanded:bg-on aria-expanded:text-t1"
      >
        <Icon name={secret ? "private" : there ? "server" : look} size={14} />
      </Popover.Trigger>
      <PopCard label="About this site" className="w-76">
        <About id={id} address={address} security={security} refused={refused} trusted={trusted} />
      </PopCard>
    </Popover.Root>
  );
}

const aliasOf = (address: string) => (URL.canParse(address) ? aliasOfHost(new URL(address).hostname) : null);

function connection(security: SiteSecurity, address: string, refused: boolean, trusted: boolean): string {
  if (refused) return "Its certificate is not valid";
  if (trusted) return "You opened it although its certificate is not valid";
  if (security === "secure") return "What you send is private";
  if (security === "insecure") return "What you send can be read on the way";
  const machine = aliasOf(address);
  return machine ? `Runs on ${machine}` : "Runs on this computer";
}

function About({ id, address, security, refused, trusted }: { id: string; address: string; security: SiteSecurity; refused: boolean; trusted: boolean }) {
  const secret = usePages((pages) => pages[id]?.private === true);
  const origin = originOf(address);
  const bad = refused || trusted || security === "insecure";
  return (
    <>
      <header className="flex flex-col px-2.5 pt-1.5 pb-2">
        <strong className="truncate leading-5 font-medium" title={siteName(address)}>
          {siteName(address)}
        </strong>
        <span className={`text-label ${bad ? "text-bad" : "text-t3"}`}>{connection(security, address, refused, trusted)}</span>
      </header>
      {trusted && (
        <Button
          small
          className="mx-2.5 mb-2"
          onClick={() => {
            const host = certificateHost(address);
            if (host) distrustHost(host);
            controlsOf(id)?.reload();
          }}
        >
          Do not open it again
        </Button>
      )}
      {/* What a private page may use is kept by main, until it closes. */}
      {origin && !refused && !secret && <Permissions origin={origin} />}
      {origin && !refused && <ClearSite id={id} origin={origin} secret={secret} />}
    </>
  );
}

const CHOICES: Option<SiteDecision | "ask">[] = [
  { value: "ask", label: "Ask" },
  { value: "allow", label: "Allow" },
  { value: "block", label: "Block" },
];

function Permissions({ origin }: { origin: string }) {
  const decided = useSitePermissions()[origin] ?? {};
  return (
    <div role="group" aria-label="Permissions" className="flex flex-col gap-0.5 border-t border-line pt-1">
      {SITE_PERMISSIONS.filter((kind) => !isNearPermission(kind) || decided[kind]).map((kind) => {
        const { name } = PERMISSION_LABELS[kind];
        return (
          <div key={kind} className="flex h-9 items-center gap-2.5 pr-1 pl-2.5">
            <Icon name={PERMISSION_ICON[kind]} size={15} className="text-t3" />
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <Select label={name} options={CHOICES} value={decided[kind] ?? "ask"} className="h-7! w-23" onChange={(next) => void decideSite(origin, [kind], next)} />
          </div>
        );
      })}
    </div>
  );
}

function ClearSite({ id, origin, secret }: { id: string; origin: string; secret: boolean }) {
  const [step, setStep] = useState<"line" | "ask" | "busy">("line");
  const clear = async () => {
    setStep("busy");
    await browserHost()?.clearSite?.(origin, secret).catch(() => {});
    setStep("line");
    controlsOf(id)?.reload();
  };
  return (
    <div className="mt-1 flex flex-col border-t border-line pt-1">
      {step === "line" ? (
        <Button small look="quiet" className="justify-start! px-2.5" onClick={() => setStep("ask")}>
          Clear this site’s data
        </Button>
      ) : (
        <span className="flex h-7 items-center gap-1.5 pl-2.5">
          <span className="min-w-0 flex-1 truncate">It signs you out of it</span>
          <Button small look="quiet" onClick={() => setStep("line")}>
            Cancel
          </Button>
          <Button small autoFocus busy={step === "busy"} onClick={() => void clear()}>
            <span className="text-bad">Clear</span>
          </Button>
        </span>
      )}
    </div>
  );
}
