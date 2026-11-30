import { Popover } from "@base-ui/react/popover";
import {
  AppWindowIcon,
  FileIcon,
  LaptopMinimalIcon,
  MinusIcon,
  PlusIcon,
  ServerIcon,
  SlidersHorizontalIcon,
  TriangleAlertIcon,
  type LucideIcon as Icon,
} from "lucide-react";
import { useRef } from "react";
import { Button, IconButton, POPOVER, Select, type Option } from "../../chrome/kit";
import { changeSitePermissions, useSitePermissions } from "../../hooks/useSitePermissions";
import { aliasOfHost } from "../../lib/browser/machines";
import { decide, forget, PERMISSION_LABELS, SITE_PERMISSIONS, type SiteDecision } from "../../lib/browser/permissions";
import { addressParts, hostLabel, type SiteSecurity } from "../../lib/browser/url";
import { zoomLabel, ZOOM_STEPS } from "../../lib/browser/zoom";
import { commandKeys } from "../../lib/commands";

type Chip = { icon: Icon; label: string | null };

/** What the chip shows: a glyph always, a word only where the page needs a second look or isn't a site. */
const CHIPS: Record<Exclude<SiteSecurity, "none">, Chip> = {
  secure: { icon: SlidersHorizontalIcon, label: null },
  insecure: { icon: TriangleAlertIcon, label: "Not secure" },
  local: { icon: LaptopMinimalIcon, label: null },
  file: { icon: FileIcon, label: "File" },
  crew: { icon: AppWindowIcon, label: "Crew" },
};

/**
 * The connection in one sentence. Https elsewhere than a local address
 * means a valid certificate: Chromium refuses the rest before the page loads.
 */
function connection(security: Exclude<SiteSecurity, "none">, url: string): string {
  switch (security) {
    case "secure":
      return "Connection is secure: this site's certificate is valid.";
    case "insecure":
      return "Connection is not secure: don't enter passwords or card numbers here.";
    case "local": {
      const machine = machineOf(url);
      return machine ? `Local address: a server on ${machine}, reached through Crew.` : "Local address: a server on this Mac, not on the internet.";
    }
    case "file":
      return "A file on this Mac, shown by Crew.";
    case "crew":
      return "A page Crew serves itself.";
  }
}

function machineOf(url: string): string | null {
  try {
    return aliasOfHost(new URL(url).hostname);
  } catch {
    return null;
  }
}

/** "example.com", "localhost:3000", or the file's name: the page's own name at the top of the card. */
function heading(url: string): string {
  const parts = addressParts(url);
  if (parts?.kind === "file") return parts.name || parts.folder;
  try {
    return hostLabel(new URL(url));
  } catch {
    return url;
  }
}

const CHOICES: Option<"ask" | SiteDecision>[] = [
  { value: "ask", label: "Ask" },
  { value: "allow", label: "Allow" },
  { value: "block", label: "Block" },
];

/** A control inside the address field: the field's full height to hit, a smaller pill to see. */
const IN_FIELD = "group flex h-full shrink-0 items-center outline-none";
const PILL =
  "flex h-[22px] items-center gap-1 rounded-md px-1.5 text-[12px] text-icon transition-colors group-hover:bg-hover group-hover:text-text group-focus-visible:ring-2 group-focus-visible:ring-focus/50 group-data-popup-open:bg-selected group-data-popup-open:text-text";

type SiteChipProps = {
  url: string;
  security: Exclude<SiteSecurity, "none">;
  /** The origin whose permissions the card lists; null on an incognito page or one that is not a site. */
  site: string | null;
  /**
   * An invalid certificate: `refused`, Chromium turned the page away and the
   * card says so; otherwise the person let the host past it, and the card
   * says why and takes it back.
   */
  certificate: { host: string; code: string | null; refused: boolean } | null;
  onDistrust: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** The start of the address field: how the page is reached, and what it may use, one click away. */
export function SiteChip({ url, security, site, certificate, onDistrust, open, onOpenChange }: SiteChipProps) {
  const { icon: Glyph, label } = chipFor(security, url);
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <Popover.Trigger
        aria-label="Site information"
        title="Site information"
        // A toolbar click keeps the keyboard where it was: in the page or in the bar.
        onMouseDown={(event) => event.preventDefault()}
        className={`${IN_FIELD} pr-0.5 pl-1`}
      >
        <span className={PILL}>
          <Glyph aria-hidden className="size-3.5 shrink-0" />
          {/* The word goes first when the field is narrow; the glyph and the card still say it. */}
          {label && <span className="hidden whitespace-nowrap @[24rem]:inline">{label}</span>}
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={2} collisionPadding={8} className="z-50">
          {/* A click into the page never reaches the window's DOM: the card holds the focus and lets go once the page has it. */}
          <Popover.Popup
            ref={popup}
            initialFocus={popup}
            onBlur={() =>
              setTimeout(() => {
                if (document.activeElement?.tagName === "WEBVIEW") onOpenChange(false);
              })
            }
            className={`${POPOVER} flex w-76 max-w-[calc(100vw-16px)] flex-col p-1`}
          >
            <div className="flex items-start gap-2.5 px-2 pt-2 pb-2.5">
              <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-card text-icon">
                <Glyph aria-hidden className="size-4" />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <Popover.Title className="truncate font-medium" title={url}>
                  {heading(url)}
                </Popover.Title>
                <Popover.Description className="text-[12px] text-text-muted">
                  {certificate?.refused
                    ? "Connection is not secure: this site's certificate isn't valid."
                    : certificate
                      ? "Connection is not secure: you chose to continue past an invalid certificate."
                      : connection(security, url)}
                </Popover.Description>
                {certificate?.code && <p className="font-mono text-[12px] text-text-muted">{certificate.code}</p>}
              </div>
            </div>
            {certificate && !certificate.refused && (
              <div className="px-1 pb-1">
                <Button size="sm" variant="secondary" className="w-full" onClick={onDistrust}>
                  Stop trusting this site's certificate
                </Button>
              </div>
            )}
            {/* A page that never loaded has used nothing and asks for nothing. */}
            {site && !certificate?.refused && <Permissions site={site} />}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** What this site may use: asked about by default, or allowed or blocked for good. */
function Permissions({ site }: { site: string }) {
  const decided = useSitePermissions()[site] ?? {};
  const any = Object.keys(decided).length > 0;
  const name = heading(site);
  return (
    <div className="flex flex-col border-t border-hairline pt-1">
      <div className="px-2 pt-1.5 pb-1 text-[12px] text-text-muted">Permissions</div>
      {SITE_PERMISSIONS.map((kind) => (
        <div key={kind} className="flex h-8 items-center justify-between gap-3 pl-2">
          <span className="min-w-0 truncate">{PERMISSION_LABELS[kind].name}</span>
          <Select<"ask" | SiteDecision>
            variant="row"
            label={`${PERMISSION_LABELS[kind].name} on ${name}`}
            value={decided[kind] ?? "ask"}
            options={CHOICES}
            onChange={(next) =>
              void changeSitePermissions((current) =>
                next === "ask" ? forget(current, site, kind) : decide(current, site, [kind], next),
              )
            }
          />
        </div>
      ))}
      <div className="flex justify-end px-1 pt-1 pb-1">
        <Button
          size="sm"
          variant="ghost"
          disabled={!any}
          onClick={() => void changeSitePermissions((current) => forget(current, site))}
        >
          Reset permissions
        </Button>
      </div>
    </div>
  );
}

const ZOOM_MIN = ZOOM_STEPS[0];
const ZOOM_MAX = ZOOM_STEPS[ZOOM_STEPS.length - 1] ?? ZOOM_MIN;

type ZoomChipProps = {
  zoom: number;
  onZoom: (direction: -1 | 0 | 1) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** The end of the address field while the page isn't at its actual size: the size, and a card to change it. */
export function ZoomChip({ zoom, onZoom, open, onOpenChange }: ZoomChipProps) {
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <Popover.Trigger
        aria-label={`Zoom: ${zoomLabel(zoom)}`}
        title={`Zoomed to ${zoomLabel(zoom)}`}
        onMouseDown={(event) => event.preventDefault()}
        className={`${IN_FIELD} px-0.5`}
      >
        <span className={`${PILL} tabular-nums`}>{zoomLabel(zoom)}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={2} collisionPadding={8} className="z-50">
          <Popover.Popup
            ref={popup}
            initialFocus={popup}
            aria-label="Zoom"
            onBlur={() =>
              setTimeout(() => {
                if (document.activeElement?.tagName === "WEBVIEW") onOpenChange(false);
              })
            }
            className={`${POPOVER} flex items-center gap-1 p-1`}
          >
            <IconButton
              icon={MinusIcon}
              label="Zoom out"
              title={`Zoom out (${commandKeys("zoom-out")})`}
              disabled={zoom <= ZOOM_MIN}
              onClick={() => onZoom(-1)}
            />
            <span className="w-12 text-center tabular-nums" aria-live="polite">
              {zoomLabel(zoom)}
            </span>
            <IconButton
              icon={PlusIcon}
              label="Zoom in"
              title={`Zoom in (${commandKeys("zoom-in")})`}
              disabled={zoom >= ZOOM_MAX}
              onClick={() => onZoom(1)}
            />
            <span aria-hidden className="mx-1 h-5 w-px bg-hairline" />
            <Button variant="ghost" size="sm" title={`Actual size (${commandKeys("zoom-reset")})`} disabled={zoom === 1} onClick={() => onZoom(0)}>
              Reset
            </Button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A remote workspace's local page shows a server, not this Mac. */
function chipFor(security: Exclude<SiteSecurity, "none">, url: string): Chip {
  return security === "local" && machineOf(url) ? { icon: ServerIcon, label: null } : CHIPS[security];
}
