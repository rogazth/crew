import { LaptopIcon, ServerIcon } from "lucide-react";
import { LOCAL, type EnvLink } from "../lib/client/registry";
import { statusText } from "../lib/envText";

/** The machine's icon: a laptop for this Mac, a server for anything on the tailnet. */
export const machineIcon = (remote: boolean) => (remote ? ServerIcon : LaptopIcon);

/** By its link or, for a machine this window may have none to, by whether it is another one. */
export function EnvGlyph({ link = null, remote = link !== null && link.id !== LOCAL, className = "size-4" }: { link?: EnvLink | null; remote?: boolean; className?: string }) {
  const props = { "aria-hidden": true, className: `shrink-0 text-icon ${className}` };
  return remote ? <ServerIcon {...props} /> : <LaptopIcon {...props} />;
}

/** The glyph on a small tile, the way a machine heads its row. */
export function EnvTile({ link }: { link: EnvLink | null }) {
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-canvas ring-1 ring-hairline">
      <EnvGlyph link={link} />
    </span>
  );
}

/** Green when up (amber through a relay), amber and pulsing while connecting, red when down. */
export function ConnectionDot({ link, relay = false, className = "size-2" }: { link: EnvLink; relay?: boolean; className?: string }) {
  const color =
    link.mismatch || link.status === "offline"
      ? "bg-danger"
      : link.status === "connecting"
        ? "animate-pulse bg-warning"
        : relay
          ? "bg-warning"
          : "bg-success";
  return <span aria-hidden className={`inline-block shrink-0 rounded-full ${color} ${className}`} />;
}

export function ConnectionLabel({ link, relay = false, className = "" }: { link: EnvLink; relay?: boolean; className?: string }) {
  const text = statusText(link);
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 text-[12px] text-text-muted tabular-nums ${className}`}>
      <ConnectionDot link={link} relay={relay} />
      {relay && link.status === "online" ? `${text} (relay)` : text}
    </span>
  );
}
