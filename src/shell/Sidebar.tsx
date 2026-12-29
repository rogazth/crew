import type { CSSProperties } from "react";
import { sectionOf } from "../features/settings/sections";
import { openPalette } from "../features/palette/open";
import { UpdateNotice } from "../features/update/UpdateNotice";
import { UsageButton } from "../features/usage/UsageButton";
import { openWorkspaceSettings } from "../features/workspace/settings/edit";
import { Icon } from "../kit/Icon";
import { IconButton } from "../kit/IconButton";
import { Row } from "../kit/Row";
import { Thing } from "../kit/Thing";
import { useMedia } from "../kit/useMedia";
import { endPeek } from "../state/frame";
import { usePlacesIn } from "../state/machineCan";
import { matches, PHONE } from "../lib/media";
import { DESIGNS } from "../lib/pretend";
import { openSettings } from "../state/settings";
import { goBack, showInside, subviewOf, useSubviews } from "../state/subviews";
import { activeTab, openPlace, stripOf, useTabs, type Place } from "../state/tabs";
import { AddMenu } from "./AddMenu";
import { AppearancePopover } from "./AppearancePopover";
import { BrowserMark } from "./BrowserMark";
import { PLACE } from "./places";
import { SessionList } from "./SessionList";
import { WorkspaceMenu } from "./WorkspaceMenu";

/** Its page is on its way before the press ends. */
const getSettings = () => void sectionOf(null).page.get().catch(() => {});

/** The workspace, its places, and who works in it. On a phone all of it is one list: nothing of it stays as it scrolls but the use of the plans, over it. */
export function Sidebar({ workspaceId }: { workspaceId: string | null }) {
  const phone = useMedia(PHONE);
  const top = <Top workspaceId={workspaceId} />;
  const foot = <Foot workspaceId={workspaceId} />;
  return (
    <>
      <div className="win-head" />
      {!phone && top}
      {workspaceId ? (
        // On a phone the menu another workspace is picked from is in it.
        <SessionList key={phone ? "" : workspaceId} workspaceId={workspaceId} {...(phone && { top, foot, over: <UsageButton workspaceId={workspaceId} look="pill" /> })} />
      ) : (
        phone && (
          <div className="win-hold relative flex min-h-0 flex-1 flex-col">
            <div className="win-list">
              {top}
              {foot}
            </div>
          </div>
        )
      )}
      {!phone && foot}
    </>
  );
}

function Top({ workspaceId }: { workspaceId: string | null }) {
  const phone = useMedia(PHONE);
  return (
    <>
      <div className="flex flex-none flex-col gap-3 pb-3">
        <div className="win-first flex h-7 items-center justify-between gap-1.5">
          <WorkspaceMenu />
          <div className="win-tools flex flex-none items-center">
            <IconButton icon="workspace-settings" label="Workspace settings" disabled={!workspaceId} onClick={openWorkspaceSettings} />
            {phone && <OfApp />}
          </div>
        </div>
        <div className="win-seek flex gap-1.5">
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => {
              openPalette();
              // Closed with nothing picked, a phone is still at its list.
              if (!matches(PHONE)) endPeek();
            }}
            className="flex h-[30px] min-w-0 flex-1 items-center gap-2 rounded-r2 bg-card px-2 text-left text-quiet shadow-lift transition-colors duration-120 hover:text-t1"
          >
            <Icon name="search" size={15} className="text-faint" />
            Search
          </button>
          <AddMenu />
        </div>
      </div>
      {workspaceId && <Places workspaceId={workspaceId} />}
    </>
  );
}

function Foot({ workspaceId }: { workspaceId: string | null }) {
  const phone = useMedia(PHONE);
  return (
    <div className="mt-auto flex flex-none flex-col pt-1.5 pb-(--side-r)">
      <BrowserMark />
      <UpdateNotice />
      {!phone && (
        <div className="flex items-center justify-end">
          {workspaceId && <UsageButton workspaceId={workspaceId} look="rings" />}
          <OfApp />
        </div>
      )}
    </div>
  );
}

/** What is of the app itself. On a phone it is at the list's start: its end may be a long way down. */
function OfApp() {
  return (
    <>
      {/* Where Settings have a page for it, it is there. */}
      {!DESIGNS && <AppearancePopover />}
      <IconButton icon="settings" label="Settings" onPointerEnter={getSettings} onClick={() => openSettings()} />
    </>
  );
}

function Places({ workspaceId }: { workspaceId: string }) {
  const phone = useMedia(PHONE);
  const places = usePlacesIn(workspaceId);
  const open = useTabs((state) => {
    const tab = activeTab(stripOf(state, workspaceId));
    return tab.kind === "place" ? tab.place : null;
  });
  const go = (place: Place) => {
    // Already there, it goes back to where the place starts. On a phone it always starts there.
    if (matches(PHONE)) {
      if (!subviewOf(useSubviews.getState(), workspaceId, place).edit) showInside(workspaceId, place, null);
    } else if (place === open) goBack(workspaceId, place);
    openPlace(workspaceId, place);
    endPeek();
  };
  return (
    <nav aria-label="Places" className="flex-none" style={phone ? ({ "--lead": "28px" } as CSSProperties) : undefined}>
      {places.map((place) => (
        <Row key={place} lead={<Thing name={place} size={phone ? 28 : 16} />} name={PLACE[place].name} current={!phone && place === open} onClick={() => go(place)} />
      ))}
    </nav>
  );
}
