import { useEffect, useState } from "react";
import { useShallow } from "zustand/shallow";
import { Glide } from "../../../kit/Glide";
import { Icon } from "../../../kit/Icon";
import { Lead } from "../../../kit/Menu";
import { ITEM } from "../../../kit/popup";
import { PRESS } from "../../../kit/press";
import { Spinner } from "../../../kit/Signal";
import { Unfold } from "../../../kit/Unfold";
import { siteName } from "../../../lib/browser/url";
import { sayProblem } from "../../../state/composer";
import { useOwnPages, type OwnPage } from "../../../state/ownPages";
import { closeOwnPage, lookAtOwnPage, openOwnPage } from "../../../state/ownPagesLive";
import { TrayMenu } from "./TrayMenu";

/** Where it is, on its site too: an agent often has several pages of one. */
const placeOf = (url: string) => siteName(url) + (URL.canParse(url) ? new URL(url).pathname.replace(/\/$/, "") : "");
const nameOf = ({ title, url }: OwnPage) => title.trim() || siteName(url) || "New page";

const LABEL = "Pages it has open";

/** The pages this chat's agent has open in its own browser, and those of whoever works for it. */
export default function OwnPagesChip({ sessionId }: { sessionId: string }) {
  const tabs = useOwnPages(
    useShallow((pages) =>
      Object.values(pages)
        .filter(({ chats }) => chats.includes(sessionId))
        .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
        .map(({ tab }) => tab),
    ),
  );
  // The one it used last, first: with more, how many more come apart from its name, which is what gives way.
  const name = useOwnPages((pages) => (pages[tabs[0]!] ? nameOf(pages[tabs[0]!]!) : "New page"));
  const more = tabs.length - 1;
  const [picked, setPicked] = useState<string | null>(null);
  if (tabs.length === 0) return null;
  return (
    <TrayMenu
      label={LABEL}
      picture={<Icon name="web" size={14} />}
      said={
        <span className="flex min-w-0 items-baseline gap-1 @max-[420px]/chat:hidden">
          <span className="max-w-40 min-w-0 truncate">{name}</span>
          {more > 0 && <span className="flex-none text-t3">+{more}</span>}
        </span>
      }
      onOpen={() => setPicked(null)}
    >
      <div className="relative flex max-h-100 w-76 flex-col gap-px overflow-y-auto [scrollbar-width:none]">
        <Glide rows />
        {tabs.map((tab) => (
          <PageLine key={tab} tab={tab} sessionId={sessionId} open={picked === tab} onPick={() => setPicked(picked === tab ? null : tab)} />
        ))}
      </div>
    </TrayMenu>
  );
}

function PageLine({ tab, sessionId, open, onPick }: { tab: string; sessionId: string; open: boolean; onPick: () => void }) {
  const page = useOwnPages((pages) => pages[tab]);
  if (!page) return null;
  const act = (done: Promise<unknown>) => void done.catch((failure: unknown) => sayProblem(sessionId, failure));
  return (
    <div className="flex flex-none flex-col">
      <button type="button" data-row aria-expanded={open} title={page.url} onClick={onPick} className={`${ITEM} w-full`}>
        <Lead>{page.loading ? <Spinner /> : <Icon name="web" size={15} />}</Lead>
        <span className="max-w-[65%] min-w-0 flex-none truncate">{nameOf(page)}</span>
        <span className="min-w-0 flex-1 truncate text-t3">{page.title.trim() && placeOf(page.url)}</span>
        <Icon name="chevron-right" size={13} className={`text-t3 transition-transform duration-120 ${open ? "rotate-90" : ""}`} />
      </button>
      <Unfold open={open}>
        <div className="px-2.5 pt-1 pb-2">
          <Picture page={page} onClose={() => act(closeOwnPage(page))} onOpenHere={() => act(openOwnPage(page))} />
        </div>
      </Unfold>
    </div>
  );
}

/** How often a picture that is looked at is taken again. */
const AGAIN_MS = 1500;
type Look = Awaited<ReturnType<typeof lookAtOwnPage>>;

/** What the page looks like now. It is asked for while it is on screen and the person is at the window, and never else. */
function Picture({ page, onClose, onOpenHere }: { page: OwnPage; onClose: () => void; onOpenHere: () => void }) {
  const [look, setLook] = useState<Look | null>(null);
  const [failed, setFailed] = useState(false);
  const { tab, envId } = page;
  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup -- it is: `over` ends the turn on its way and the timer is cleared
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    const take = async () => {
      const got = document.hidden ? null : await lookAtOwnPage({ tab, envId }).catch(() => "none" as const);
      if (over) return;
      setFailed(got === "none");
      if (got && got !== "none") setLook(got);
      timer = setTimeout(() => void take(), AGAIN_MS);
    };
    void take();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [tab, envId]);
  return (
    <div className="group relative flex h-41 items-center justify-center overflow-hidden rounded-r2 bg-box text-t3 outline-1 -outline-offset-1 outline-[var(--imgline)]">
      {look ? (
        <img src={look.src} alt={`${nameOf(page)}, now`} draggable={false} className="w-full self-start" />
      ) : failed ? (
        "No picture of it now"
      ) : (
        <Spinner />
      )}
      {/* On the picture, where it is looked at: with the pointer over it or the keys in it, and where there is no pointer, always. They are dark, as they must be read on any page. */}
      <span className="absolute right-2 bottom-2 flex gap-1.5 opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 no-mouse:opacity-100 motion-reduce:transition-none">
        <OnPicture onClick={onClose}>Close</OnPicture>
        <OnPicture onClick={onOpenHere}>Open in my browser</OnPicture>
      </span>
    </div>
  );
}

function OnPicture({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`no-drag flex h-7 flex-none items-center rounded-r2 bg-[rgb(0_0_0/0.65)] px-2.5 font-medium whitespace-nowrap text-[#fff] shadow-[0_0_0_1px_rgb(255_255_255/0.18)] backdrop-blur-sm hover:bg-[rgb(0_0_0/0.8)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#fff] ${PRESS}`}
    >
      {children}
    </button>
  );
}
