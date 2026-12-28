import { sectionOf } from "../features/settings/sections";
import { openPalette } from "../features/palette/open";
import { UsageButton } from "../features/usage/UsageButton";
import { openWorkspaceSettings } from "../features/workspace/settings/edit";
import { Icon } from "../kit/Icon";
import { IconButton } from "../kit/IconButton";
import { Row } from "../kit/Row";
import { Thing } from "../kit/Thing";
import * as things from "../kit/things.pretend";
import { endPeek } from "../state/frame";
import { usePlacesIn } from "../state/machineCan";
import { matches, PHONE } from "../lib/media";
import { PRETENDS } from "../lib/pretend";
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

/** The workspace, its places, and who works in it. */
export function Sidebar({ workspaceId }: { workspaceId: string | null }) {
  return (
    <>
      <div className="win-head" />
      <div className="flex flex-none flex-col gap-3 pb-3">
        <div className="win-first flex h-7 items-center justify-between gap-1.5">
          <WorkspaceMenu />
          <IconButton icon="workspace-settings" label="Workspace settings" disabled={!workspaceId} onClick={openWorkspaceSettings} />
        </div>
        <div className="flex gap-1.5">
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
      {workspaceId && (
        <>
          <Places workspaceId={workspaceId} />
          <SessionList key={workspaceId} workspaceId={workspaceId} />
        </>
      )}
      <div className="mt-auto flex flex-none flex-col pt-1.5 pb-(--side-r)">
        <BrowserMark />
        <div className="flex flex-wrap items-end justify-end py-px">
          {workspaceId && <UsageButton workspaceId={workspaceId} />}
          <div className="flex h-8 flex-none items-center">
            <AppearancePopover />
            <IconButton icon="settings" label="Settings" onPointerEnter={getSettings} onClick={() => openSettings()} />
          </div>
        </div>
      </div>
    </>
  );
}

const useDrawn: () => boolean = PRETENDS ? things.useInSidebar : () => true;

function Places({ workspaceId }: { workspaceId: string }) {
  const places = usePlacesIn(workspaceId);
  const drawn = useDrawn();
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
    <nav aria-label="Places" className="flex-none">
      {places.map((place) => (
        <Row key={place} lead={drawn ? <Thing name={place} size={16} /> : <Icon name={PLACE[place].icon} />} name={PLACE[place].name} current={place === open} onClick={() => go(place)} />
      ))}
    </nav>
  );
}
