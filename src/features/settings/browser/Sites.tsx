import { Popover } from "@base-ui/react/popover";
import { useEffect } from "react";
import { ButtonGroup, GroupButton } from "../../../kit/ButtonGroup";
import { Card, CardRow } from "../../../kit/Card";
import { PagePart } from "../../../kit/Page";
import { passFocus } from "../../../kit/passFocus";
import { PopCard } from "../../../kit/PopCard";
import { SiteIcon } from "../../../kit/SiteIcon";
import { PERMISSION_LABELS, SITE_PERMISSIONS, type SiteDecision, type SitePermissions } from "../../../lib/browser/permissions";
import { siteName } from "../../../lib/browser/url";
import { useIcon } from "../../../state/browserIcons";
import { forgetSite, startSites, useSitePermissions } from "../../../state/browserSites";
import { Permissions } from "../../browser/Permissions";

/** What was decided of each site, while there is any. */
export function Sites() {
  const sites = useSitePermissions();
  useEffect(startSites, []);
  const origins = Object.keys(sites).sort((a, b) => siteName(a).localeCompare(siteName(b)));
  if (origins.length === 0) return null;
  return (
    <PagePart name="Sites">
      <Card role="list" aria-label="Sites">
        {origins.map((origin) => (
          <Site key={origin} origin={origin} decided={sites[origin]!} />
        ))}
      </Card>
    </PagePart>
  );
}

type Decided = SitePermissions[string];

const named = (decided: Decided, decision: SiteDecision) => SITE_PERMISSIONS.flatMap((kind) => (decided[kind] === decision ? [PERMISSION_LABELS[kind].name] : [])).join(", ");
/** “Camera, Location · Blocked: Microphone” */
function factOf(decided: Decided): string {
  const blocked = named(decided, "block");
  return [named(decided, "allow"), blocked && `Blocked: ${blocked}`].filter(Boolean).join(" · ");
}

function Site({ origin, decided }: { origin: string; decided: Decided }) {
  const icon = useIcon([`${origin}/favicon.ico`], origin);
  const name = siteName(origin);
  return (
    <CardRow role="listitem" lead={{ logo: <SiteIcon icon={icon} /> }} name={name} fact={factOf(decided)}>
      <ButtonGroup>
        <Popover.Root>
          <Popover.Trigger render={<GroupButton icon="edit" label={`Change ${name}`} data-tip="Change" />} />
          <PopCard label={name} align="end" className="w-76">
            <Permissions origin={origin} />
          </PopCard>
        </Popover.Root>
        <GroupButton
          icon="delete"
          label={`Remove ${name}`}
          data-tip="Remove"
          onClick={(event) => {
            passFocus(event.currentTarget);
            void forgetSite(origin);
          }}
        />
      </ButtonGroup>
    </CardRow>
  );
}
