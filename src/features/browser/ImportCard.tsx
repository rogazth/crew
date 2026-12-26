import { useEffect, useRef, useState, type RefObject } from "react";
import { Button } from "../../kit/Button";
import { Checkbox, PickMark } from "../../kit/Checkbox";
import { SearchField } from "../../kit/Field";
import { PopCard } from "../../kit/PopCard";
import { ITEM } from "../../kit/popup";
import { importSaid, sitesOf, sourceName, type CookieSite } from "../../lib/browser/cookies";
import { failureText } from "../../lib/failure";
import { browserHost } from "../../lib/host";
import type { CookieSource } from "../../lib/protocol";
import { controlsOf } from "../../state/browserControls";
import { readSource } from "../../state/browserSources";

type ImportCardProps = { id: string; sources: readonly CookieSource[]; anchor: RefObject<HTMLElement | null>; onDone: () => void };

/** Copies sign-ins from another browser of this computer: which browser, and once it was read, which sites. Nothing of it is read before it is chosen, and only the sites that are chosen are kept. */
export function ImportCard({ id, sources, anchor, onDone }: ImportCardProps) {
  const [source, setSource] = useState(sources[0]!);
  const [sites, setSites] = useState<CookieSite[] | null>(null);
  const [state, setState] = useState<{ busy?: boolean; problem?: string; said?: string }>({});
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => void (closed.current = true);
  }, []);

  const read = async () => {
    setState({ busy: true });
    try {
      const { cookies } = await readSource(source.id);
      if (closed.current) return;
      setSites(sitesOf(cookies));
      setState({});
    } catch (failure) {
      setState({ problem: failureText(failure) });
    }
  };
  const copy = async (picked: ReadonlySet<string>) => {
    setState({ busy: true });
    const chosen = sites!.filter(({ site }) => picked.has(site));
    try {
      const { imported, failed } = await browserHost()!.importCookies(chosen.flatMap(({ cookies }) => cookies));
      setState(imported === 0 ? { problem: "None of them could be copied" } : { said: importSaid(chosen.length, failed) });
      if (imported > 0) controlsOf(id)?.reload();
    } catch (failure) {
      setState({ problem: failureText(failure) });
    }
  };

  return (
    <PopCard label="Import from another browser" align="end" anchor={anchor} className="w-80 gap-3 p-3">
      <strong className="leading-5 font-medium">{sites ? `Sites in ${sourceName(source)}` : "Import from another browser"}</strong>
      {state.said ? (
        <Done said={state.said} onDone={onDone} />
      ) : sites ? (
        <Sites sites={sites} busy={state.busy === true} problem={state.problem} onCopy={(picked) => void copy(picked)} onDone={onDone} />
      ) : (
        <>
          <div role="radiogroup" aria-label="Browser" className="-mx-1.5 flex max-h-56 flex-col overflow-y-auto [scrollbar-width:none]">
            {sources.map((one) => (
              <button key={one.id} type="button" role="radio" aria-checked={one === source} disabled={state.busy} onClick={() => setSource(one)} className={`${ITEM} w-full text-left transition-colors duration-120 hover:bg-hover`}>
                <PickMark on={one === source} only />
                <span className="min-w-0 truncate">{sourceName(one)}</span>
              </button>
            ))}
          </div>
          <p className="text-label text-t2">It copies the cookies that keep you signed in, for the sites you choose next. No passwords. Google accounts stay there: sign in to them here.</p>
          <Foot problem={state.problem} word="Choose sites" busy={state.busy === true} onAct={() => void read()} onDone={onDone} />
        </>
      )}
    </PopCard>
  );
}

type SitesProps = { sites: CookieSite[]; busy: boolean; problem: string | undefined; onCopy: (picked: ReadonlySet<string>) => void; onDone: () => void };

function Sites({ sites, busy, problem, onCopy, onDone }: SitesProps) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const shown = sites.filter(({ site }) => site.includes(query.trim().toLowerCase()));
  const all = shown.length > 0 && shown.every(({ site }) => picked.has(site));
  const turn = (names: readonly string[], on: boolean) => setPicked((held) => (on ? new Set([...held, ...names]) : new Set([...held].filter((name) => !names.includes(name)))));
  if (sites.length === 0) return <Done said="There is nothing to copy" onDone={onDone} />;
  return (
    <>
      <SearchField autoFocus aria-label="Search sites" placeholder="Search sites" value={query} onChange={({ target }) => setQuery(target.value)} />
      <div role="group" aria-label="Sites" className="flex max-h-56 flex-col items-start gap-2.5 overflow-y-auto py-0.5 [scrollbar-width:none]">
        {shown.length > 1 && (
          <Checkbox
            on={all}
            onChange={(on) =>
              turn(
                shown.map(({ site }) => site),
                on,
              )
            }
          >
            All of them
          </Checkbox>
        )}
        {shown.map(({ site }) => (
          <Checkbox key={site} on={picked.has(site)} onChange={(on) => turn([site], on)}>
            {site}
          </Checkbox>
        ))}
        {shown.length === 0 && <span className="text-label text-t3">No site has that name</span>}
      </div>
      <Foot problem={problem} word="Copy" busy={busy} disabled={picked.size === 0} onAct={() => onCopy(picked)} onDone={onDone} />
    </>
  );
}

function Foot({ problem, word, busy, disabled = false, onAct, onDone }: { problem: string | undefined; word: string; busy: boolean; disabled?: boolean; onAct: () => void; onDone: () => void }) {
  return (
    <>
      {problem && (
        <p role="alert" className="text-label text-bad wrap-anywhere">
          {problem}
        </p>
      )}
      <footer className="flex justify-end gap-2">
        <Button small look="quiet" onClick={onDone}>
          Cancel
        </Button>
        <Button small look="main" busy={busy} disabled={disabled} onClick={onAct}>
          {word}
        </Button>
      </footer>
    </>
  );
}

function Done({ said, onDone }: { said: string; onDone: () => void }) {
  return (
    <>
      <p role="status" className="text-label text-t2">
        {said}
      </p>
      <footer className="flex justify-end">
        <Button small look="main" autoFocus onClick={onDone}>
          Done
        </Button>
      </footer>
    </>
  );
}
