import { Select as BaseSelect } from "@base-ui/react/select";
import {
  BellIcon,
  BellOffIcon,
  CameraIcon,
  CameraOffIcon,
  CheckIcon,
  ChevronDownIcon,
  ClipboardIcon,
  ClipboardXIcon,
  MapPinIcon,
  MapPinOffIcon,
  MicIcon,
  MicOffIcon,
  type LucideIcon,
} from "lucide-react";
import { PANEL, ROW, Select, type Option } from "../../chrome/kit";
import { useBrowserPrefs } from "../../hooks/useBrowserPrefs";
import { changeSitePermissions, useSitePermissions } from "../../hooks/useSitePermissions";
import { SEARCH_ENGINES } from "../../lib/browserPrefs";
import { decide, forget, PERMISSION_LABELS, SITE_PERMISSIONS, type SiteDecision, type SitePermission } from "../../lib/browser/permissions";
import type { UserAccess } from "../../lib/browser/access";
import { ACCESS_CHOICES, ACCESS_DESCRIPTION, ACCESS_LABEL, useUserAccess } from "../browser/useBrowserAccess";
import { SiteIcon } from "../chat/SiteIcon";
import type { MenuAction } from "../../lib/menu";
import { RowMenu } from "./integrations/bits";
import { Group, Row } from "./ui";

export function BrowserSettings() {
  const { prefs, update } = useBrowserPrefs();
  return (
    <>
      <Group>
        <Row id="search-engine" label="Search engine" description="For address bar searches.">
          <Select
            label="Search engine"
            className="w-40"
            value={prefs.searchTemplate}
            onChange={(searchTemplate) => update({ ...prefs, searchTemplate })}
            options={SEARCH_ENGINES.map((engine): Option<string> => ({ value: engine.template, label: engine.label }))}
          />
        </Row>
      </Group>
      <AgentAccessSettings />
      <SitePermissionsSettings />
    </>
  );
}

/** Whether agents may use the person's own browser. */
function AgentAccessSettings() {
  const [mode, setMode] = useUserAccess();
  return (
    <Group id="agent-access" title="Agents">
      <Row id="user-access" label={ACCESS_LABEL} description={ACCESS_DESCRIPTION}>
        <Select<UserAccess> label={ACCESS_LABEL} className="w-40" value={mode} options={ACCESS_CHOICES} onChange={setMode} />
      </Row>
    </Group>
  );
}

/** Every site with a decision kept: its name, a chip for each decision, and a way to forget it. */
function SitePermissionsSettings() {
  const decisions = useSitePermissions();
  const sites = Object.keys(decisions)
    .map((site) => ({ site, name: siteName(site) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Group id="site-permissions" title="Site permissions">
      {sites.length === 0 ? (
        <p className="flex min-h-11 items-center text-text-muted">Sites you allow or block show up here.</p>
      ) : (
        sites.map(({ site, name }) => <SiteRow key={site} site={site} name={name} decided={decisions[site] ?? {}} />)
      )}
    </Group>
  );
}

const FORGET: Omit<MenuAction, "hotkey">[] = [{ id: "forget", label: "Forget site", icon: "delete" }];

/** The host alone for https, the whole origin for anything less, so an http site never passes for its https twin. */
function siteName(site: string): string {
  return site.replace(/^https:\/\//, "");
}

function SiteRow({ site, name, decided }: { site: string; name: string; decided: Partial<Record<SitePermission, SiteDecision>> }) {
  const kinds = SITE_PERMISSIONS.filter((kind) => decided[kind]);
  return (
    <div className="flex items-center gap-2.5 py-2.5">
      <span className="grid size-4 shrink-0 place-items-center [&_.crew-site-icon]:size-4">
        <SiteIcon url={site} globe />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="truncate" title={site} data-selectable>
          {name}
        </span>
        <div className="flex flex-wrap gap-1.5">
          {kinds.map((kind) => (
            <PermissionChip key={kind} site={site} name={name} kind={kind} decision={decided[kind] ?? "block"} />
          ))}
        </div>
      </div>
      <RowMenu label={`More for ${name}`} actions={FORGET} onPick={() => void changeSitePermissions((current) => forget(current, site))} />
    </div>
  );
}

/** Each kind's glyph, and the same one struck through for a block. */
const GLYPHS: Record<SitePermission, [LucideIcon, LucideIcon]> = {
  camera: [CameraIcon, CameraOffIcon],
  microphone: [MicIcon, MicOffIcon],
  notifications: [BellIcon, BellOffIcon],
  geolocation: [MapPinIcon, MapPinOffIcon],
  "clipboard-read": [ClipboardIcon, ClipboardXIcon],
};

/** "Ask" forgets that one decision, as the site's card in the address bar does. */
const CHOICES: { value: "ask" | SiteDecision; label: string }[] = [
  { value: "ask", label: "Ask" },
  { value: "allow", label: "Allow" },
  { value: "block", label: "Block" },
];

/**
 * One decision, changed from its own list. A block reads three ways at once, so no one of them has to carry it:
 * the glyph struck through, an outline in place of the fill, and the word itself on hover and to a screen reader.
 */
function PermissionChip({ site, name, kind, decision }: { site: string; name: string; kind: SitePermission; decision: SiteDecision }) {
  const label = PERMISSION_LABELS[kind].name;
  const allowed = decision === "allow";
  const Glyph = GLYPHS[kind][allowed ? 0 : 1];
  const state = allowed ? "allowed" : "blocked";
  return (
    <BaseSelect.Root
      value={decision as "ask" | SiteDecision}
      onValueChange={(next) =>
        next !== null &&
        void changeSitePermissions((current) => (next === "ask" ? forget(current, site, kind) : decide(current, site, [kind], next)))
      }
    >
      <BaseSelect.Trigger
        aria-label={`${label} on ${name}, ${state}`}
        title={`${label} ${state}`}
        className={`inline-flex h-6 max-w-full items-center gap-1.5 rounded-full pr-1.5 pl-2 text-[12px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-focus/50 ${
          allowed
            ? "bg-fill text-text hover:bg-selected data-popup-open:bg-selected"
            : "text-text-muted ring-1 ring-border ring-inset hover:bg-hover hover:text-text data-popup-open:bg-hover data-popup-open:text-text"
        }`}
      >
        <Glyph aria-hidden className={`size-3.5 shrink-0 ${allowed ? "text-icon" : "text-danger"}`} />
        <span className="truncate">{label}</span>
        <ChevronDownIcon aria-hidden className="size-3 shrink-0 text-icon" />
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner sideOffset={4} alignItemWithTrigger={false} align="start" className="z-50">
          <BaseSelect.Popup className={`${PANEL} min-w-40`}>
            {CHOICES.map((choice) => (
              <BaseSelect.Item key={choice.value} value={choice.value} className={ROW}>
                <BaseSelect.ItemText className="min-w-0 flex-1 truncate">{choice.label}</BaseSelect.ItemText>
                <BaseSelect.ItemIndicator>
                  <CheckIcon className="size-4 shrink-0" />
                </BaseSelect.ItemIndicator>
              </BaseSelect.Item>
            ))}
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
