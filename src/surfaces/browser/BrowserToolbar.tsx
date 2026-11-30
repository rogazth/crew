import { ArrowLeftIcon, ArrowRightIcon, CodeXmlIcon, HatGlassesIcon, RotateCwIcon, SmartphoneIcon, XIcon } from "lucide-react";
import type { ReactNode, Ref } from "react";
import type { DevToolsDock } from "../../lib/browserPrefs";
import { commandKeys, type CommandId } from "../../lib/commands";
import { fileAddress } from "../../lib/browser/files";
import type { PageState } from "../../lib/browser/pageStore";
import { certificateHost, errorCodeLabel, isCertificateError } from "../../lib/browser/certificates";
import { siteSecurity } from "../../lib/browser/url";
import { AddressBar, type AddressBarHandle } from "./AddressBar";
import { BrowserMenu } from "./BrowserMenu";
import { distrustCertificate, useTrustedCertificates } from "./certificates";
import { DownloadsButton } from "./DownloadsButton";
import { LoadingBar } from "./LoadingBar";
import { SiteChip, ZoomChip } from "./SiteInfo";

/** The toolbar's floating panels; one at a time, held by the pane. */
export type ToolbarPanel = "menu" | "downloads" | "site" | "zoom";

type Props = {
  page: PageState;
  addressRef: Ref<AddressBarHandle>;
  searchTemplate: string;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onStop: () => void;
  onDevTools: () => void;
  /** Docked DevTools count as open before the page reports them. */
  devtools: boolean;
  devtoolsDock: DevToolsDock;
  onDevToolsDock: (dock: DevToolsDock) => void;
  onZoom: (direction: -1 | 0 | 1) => void;
  onFind: () => void;
  onHistory: () => void;
  onSettings: () => void;
  onPrint: () => void;
  onImportCookies: () => void;
  canImport: boolean;
  /** The origin whose permissions the menu offers, or null. */
  site: string | null;
  panel: ToolbarPanel | null;
  /** One panel opening or closing; closing one never closes the other. */
  onPanel: (panel: ToolbarPanel, open: boolean) => void;
  /** Says so beside the address, where every navigation starts. */
  incognito: boolean;
  responsive: boolean;
  onResponsive: () => void;
  onNavigate: (url: string) => void;
  onLeaveAddress: () => void;
  /** An agent holds the page: navigating it is using it, so history, reload, the address, zoom and the responsive view wait. */
  locked?: boolean;
};

/**
 * One 40px row under the tab strip: history, the address, and the page's
 * tools, every control 28px. Nothing in it changes the address field's width
 * as the page changes: what comes and goes (the zoom, the incognito mark)
 * lives inside the field.
 */
export function BrowserToolbar({
  page,
  addressRef,
  searchTemplate,
  onBack,
  onForward,
  onReload,
  onStop,
  onDevTools,
  devtools,
  devtoolsDock,
  onDevToolsDock,
  onZoom,
  onFind,
  onHistory,
  onSettings,
  onPrint,
  onImportCookies,
  canImport,
  site,
  panel,
  onPanel,
  incognito,
  responsive,
  onResponsive,
  onNavigate,
  onLeaveAddress,
  locked = false,
}: Props) {
  // The chip speaks for the page on screen, not for one still on its way: a refused one counts as on screen.
  const refused = page.error && isCertificateError(page.error.code) ? page.error : null;
  // A refused page never commits, so its address is the one Chromium turned away: the bar shows it, and the chip with it.
  const address = page.pending ?? refused?.url ?? fileAddress(page.url, page.served) ?? page.url;
  const shown = refused?.url ?? fileAddress(page.url, page.served) ?? page.url;
  const kept = useTrustedCertificates()(certificateHost(shown));
  const certificate = refused
    ? { host: certificateHost(refused.url) ?? "", code: errorCodeLabel(refused.code, refused.description), refused: true }
    : kept && { ...kept, refused: false };
  const security = certificate ? "insecure" : siteSecurity(shown);
  const zoomed = page.zoom !== 1 || panel === "zoom";
  return (
    <div className="relative flex h-10 shrink-0 items-center gap-1 border-b border-border bg-canvas px-2">
      <Tool label="Back" command="browser-back" disabled={locked || !page.canGoBack} onClick={onBack}>
        <ArrowLeftIcon className="size-4" />
      </Tool>
      <Tool label="Forward" command="browser-forward" disabled={locked || !page.canGoForward} onClick={onForward}>
        <ArrowRightIcon className="size-4" />
      </Tool>
      {page.loading ? (
        <Tool label="Stop" disabled={locked} onClick={onStop}>
          <XIcon className="size-4" />
        </Tool>
      ) : (
        <Tool label="Reload" command="browser-reload" disabled={locked} onClick={onReload}>
          <RotateCwIcon className="size-4" />
        </Tool>
      )}
      <div className="mx-1 flex min-w-0 flex-1">
        <AddressBar
          ref={addressRef}
          url={address}
          searchTemplate={searchTemplate}
          onNavigate={onNavigate}
          onLeave={onLeaveAddress}
          disabled={locked}
          leading={
            security !== "none" && (
              <SiteChip
                url={shown}
                security={security}
                site={site}
                certificate={certificate}
                onDistrust={() => {
                  if (!kept) return;
                  onPanel("site", false);
                  void distrustCertificate(kept.host).then(onReload);
                }}
                open={panel === "site"}
                onOpenChange={(open) => onPanel("site", open)}
              />
            )
          }
          trailing={
            (zoomed || incognito) && (
              <div className="flex h-full shrink-0 items-center pr-0.5">
                {zoomed && !locked && <ZoomChip zoom={page.zoom} onZoom={onZoom} open={panel === "zoom"} onOpenChange={(open) => onPanel("zoom", open)} />}
                {incognito && (
                  // Named whatever the width: the word hides in a narrow field, the mark stays.
                  <span
                    role="img"
                    aria-label="Incognito"
                    title="Incognito: no history; sign-ins end when the last incognito tab closes"
                    className="mx-0.5 flex h-[22px] shrink-0 items-center gap-1 rounded-md bg-selected px-1.5 text-[12px] text-text"
                  >
                    <HatGlassesIcon aria-hidden className="size-3.5" />
                    <span className="hidden @[24rem]:inline">Incognito</span>
                  </span>
                )}
              </div>
            )
          }
        />
      </div>
      <Tool label="Responsive view" active={responsive} disabled={locked} onClick={onResponsive}>
        <SmartphoneIcon className="size-4" />
      </Tool>
      <Tool label="Developer tools" command="browser-devtools" active={devtools} onClick={onDevTools}>
        <CodeXmlIcon className="size-4" />
      </Tool>
      <DownloadsButton
        open={panel === "downloads"}
        onOpenChange={(open) => onPanel("downloads", open)}
      />
      <BrowserMenu
        open={panel === "menu"}
        onOpenChange={(open) => onPanel("menu", open)}
        zoom={page.zoom}
        onZoom={onZoom}
        onFind={onFind}
        onDevTools={onDevTools}
        devtoolsDock={devtoolsDock}
        onDevToolsDock={onDevToolsDock}
        onHistory={onHistory}
        onSettings={onSettings}
        onPrint={onPrint}
        onImportCookies={onImportCookies}
        canImport={canImport}
        onSiteInfo={site && security !== "none" ? () => onPanel("site", true) : null}
      />
      <LoadingBar loading={page.loading} url={page.url} />
    </div>
  );
}

function Tool({
  label,
  command,
  disabled = false,
  active = false,
  onClick,
  children,
}: {
  label: string;
  command?: CommandId;
  disabled?: boolean;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const title = command ? `${label} (${commandKeys(command)})` : label;
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active || undefined}
      title={title}
      disabled={disabled}
      // A toolbar click keeps the keyboard where it was: in the page or in the bar.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`flex size-7 shrink-0 items-center justify-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-focus/50 disabled:pointer-events-none disabled:opacity-35 ${
        active ? "bg-selected text-text" : "text-icon hover:bg-hover hover:text-text"
      }`}
    >
      {children}
    </button>
  );
}
