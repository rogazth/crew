import { Icon } from "../../kit/Icon";
import { Select, type Option } from "../../kit/Select";
import { isNearPermission, PERMISSION_LABELS, SITE_PERMISSIONS, type SiteDecision } from "../../lib/browser/permissions";
import { decideSite, useSitePermissions } from "../../state/browserSites";
import { PERMISSION_ICON } from "./permissionIcons";

const CHOICES: Option<SiteDecision | "ask">[] = [
  { value: "ask", label: "Ask" },
  { value: "allow", label: "Allow" },
  { value: "block", label: "Block" },
];

/** What a site may use, each to be changed. */
export function Permissions({ origin }: { origin: string }) {
  const decided = useSitePermissions()[origin] ?? {};
  return (
    <div role="group" aria-label="Permissions" className="flex flex-col gap-0.5">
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
