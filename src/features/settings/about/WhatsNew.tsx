import { useEffect, useId, useState } from "react";
import { Button } from "../../../kit/Button";
import { Card, CardRow } from "../../../kit/Card";
import { Icon } from "../../../kit/Icon";
import { Note } from "../../../kit/Note";
import { PagePart } from "../../../kit/Page";
import { Spinner } from "../../../kit/Signal";
import { openUrl } from "../../../lib/host";
import { RELEASES_URL } from "../../../lib/releases";
import { dateOf } from "../../../lib/time";
import type { PublishedRelease, ReleaseNote } from "../../../lib/update";
import { readReleases, retryReleases, useReleases } from "../../../state/update";

/** How many are there to look at; the rest are on GitHub. */
const SHOWN = 6;

/** What came with each version, the newest open. */
export function WhatsNew({ version }: { version: string | null }) {
  useEffect(() => void readReleases(), []);
  const read = useReleases((state) => state.read);
  return (
    <PagePart
      name="What’s new"
      actions={
        <Button small look="quiet" icon="external" onClick={() => void openUrl(RELEASES_URL)}>
          All versions
        </Button>
      }
    >
      {read === null ? (
        <div className="grid h-24 place-items-center">
          <Spinner />
        </div>
      ) : read === "failed" ? (
        <Note>
          The versions couldn’t be read.
          <Button small onClick={retryReleases}>
            Try again
          </Button>
        </Note>
      ) : (
        <>
          <Card>
            {read.releases.slice(0, SHOWN).map((release, at) => (
              <Release key={release.version} release={release} installed={release.version === version} first={at === 0} />
            ))}
          </Card>
          {read.stale && <Note>Offline. This is from the last time it was read.</Note>}
        </>
      )}
    </PagePart>
  );
}

function Release({ release: { version, date, url, notes }, installed, first }: { release: PublishedRelease; installed: boolean; first: boolean }) {
  const [open, setOpen] = useState(first);
  const id = useId();
  return (
    <>
      <CardRow name={version} beside={installed ? "installed" : null} press>
        <button type="button" aria-label={version} aria-expanded={open} aria-controls={id} className="absolute inset-0 rounded-r2 outline-none" onClick={() => setOpen(!open)} />
        <span className="flex-none text-label text-t3">{dateOf(new Date(date))}</span>
        <Icon name="chevron-right" size={14} className={`text-t3 transition-transform duration-160 ease-out ${open ? "rotate-90" : ""}`} />
      </CardRow>
      <div id={id} hidden={!open} className="px-2 pt-0.5 pb-3">
        {open && (notes.length > 0 ? <Notes notes={notes} /> : <Bare url={url} />)}
      </div>
    </>
  );
}

/** It was published with nothing said of it. */
function Bare({ url }: { url: string }) {
  return (
    <span className="flex items-center justify-between gap-3 text-label text-t3">
      No notes
      <Button small look="quiet" icon="external" className="-mr-1" onClick={() => void openUrl(url)}>
        See it on GitHub
      </Button>
    </span>
  );
}

const KINDS = [
  ["new", "New"],
  ["improved", "Improved"],
  ["fixed", "Fixed"],
] as const satisfies readonly (readonly [ReleaseNote["kind"], string])[];

/** With more than these it starts cut. */
const FEW = 8;

function Notes({ notes }: { notes: readonly ReleaseNote[] }) {
  const [whole, setWhole] = useState(notes.length <= FEW + 2);
  const inOrder = KINDS.flatMap(([kind]) => notes.filter((note) => note.kind === kind));
  const shown = whole ? inOrder : inOrder.slice(0, FEW);
  return (
    <>
      <dl className="flex flex-col gap-2.5 text-label">
        {KINDS.map(([kind, name]) => {
          const some = shown.filter((note) => note.kind === kind);
          return (
            some.length > 0 && (
              <div key={kind} className="flex flex-col gap-x-4 gap-y-1 @min-[560px]:flex-row">
                <dt className="w-16 flex-none text-t3">{name}</dt>
                <dd className="min-w-0 flex-1">
                  <ul className="flex max-w-[68ch] flex-col gap-1.5">
                    {some.map(({ text }, at) => (
                      <li key={at} className="text-pretty text-t2 wrap-anywhere">
                        {text.replaceAll("`", "")}
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            )
          );
        })}
      </dl>
      {!whole && (
        <Button small look="quiet" className="mt-2 -ml-2.5 @min-[560px]:ml-17.5" onClick={() => setWhole(true)}>
          {`Show ${notes.length - FEW} more`}
        </Button>
      )}
    </>
  );
}
