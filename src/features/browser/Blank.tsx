import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { Card, CardRow } from "../../kit/Card";
import type { IconName } from "../../kit/Icon";
import { siteName } from "../../lib/browser/url";
import type { HistoryEntry } from "../../lib/protocol";
import { isOn, standingOf } from "../../lib/services";
import { goTo } from "../../state/browserControls";
import { suggest } from "../../state/browserHistory";
import { savePage, usePages } from "../../state/browserPages";
import { useServices, watchServices } from "../../state/services";

/** How many of the last visits are read, and how many sites are shown of them. */
const READ = 40;
const SITES = 6;

/** A tab that has gone nowhere yet: what runs in the workspace, and the sites the person was in. */
export function Blank({ id, workspaceId }: { id: string; workspaceId: string }) {
  const secret = usePages((pages) => pages[id]?.private === true);
  return (
    <div data-fade className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none]">
      <div className="mx-auto flex max-w-[592px] flex-col gap-5.5 px-4 pt-5.5 pb-8">
        <Services id={id} workspaceId={workspaceId} />
        {!secret && <Sites id={id} />}
      </div>
    </div>
  );
}

function Services({ id, workspaceId }: { id: string; workspaceId: string }) {
  useEffect(() => watchServices(workspaceId), [workspaceId]);
  // One of each address: what makes it and where, in a string, so the list is drawn again only when it changes.
  const running = useServices(
    useShallow(({ lists, rows }) =>
      (lists[workspaceId] ?? []).flatMap(({ ids }) =>
        ids.flatMap((service) => (rows[service]?.runs ?? []).flatMap((run) => (run.url && isOn(standingOf(run)) ? [`${service} ${run.url}`] : []))),
      ),
    ),
  );
  if (running.length === 0) return null;
  return (
    <Group name="Running">
      {running.map((run) => (
        <Service key={run} id={id} service={run.slice(0, run.indexOf(" "))} url={run.slice(run.indexOf(" ") + 1)} />
      ))}
    </Group>
  );
}

function Service({ id, service, url }: { id: string; service: string; url: string }) {
  const name = useServices(({ rows }) => rows[service]?.name ?? "");
  const envId = useServices(({ rows }) => rows[service]?.envId);
  const open = () => {
    if (envId) savePage(id, { envId });
    goTo(id, url);
  };
  return <Line lead="services" name={name} fact={siteName(url)} onOpen={open} />;
}

/** The last page of each site. */
function lastOfEach(visits: HistoryEntry[]): HistoryEntry[] {
  const sites = new Map<string, HistoryEntry>();
  for (const visit of visits) if (!sites.has(visit.host)) sites.set(visit.host, visit);
  return [...sites.values()].slice(0, SITES);
}

function Sites({ id }: { id: string }) {
  const [sites, setSites] = useState<HistoryEntry[]>([]);
  useEffect(() => {
    let here = true;
    void suggest("", READ).then((visits) => here && setSites(lastOfEach(visits)));
    return () => void (here = false);
  }, []);
  if (sites.length === 0) return null;
  return (
    <Group name="Recent">
      {sites.map(({ urlKey, url, title }) => (
        <Line key={urlKey} lead="web" name={title || siteName(url)} fact={title ? siteName(url) : null} onOpen={() => goTo(id, url)} />
      ))}
    </Group>
  );
}

function Group({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section aria-label={name} className="flex flex-col gap-2">
      <span className="px-1 text-small font-medium text-quiet">{name}</span>
      <Card>{children}</Card>
    </section>
  );
}

function Line({ lead, name, fact, onOpen }: { lead: IconName; name: string; fact: string | null; onOpen: () => void }) {
  const press = (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onOpen();
  };
  return <CardRow press role="button" tabIndex={0} aria-label={name} lead={lead} name={name} fact={fact} onClick={onOpen} onKeyDown={press} />;
}
