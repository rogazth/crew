import { LOCAL } from "../lib/client/registry";
import { useCentralAsk, useCentralMove, type Move } from "./centralMove";
import { useLooks, type Look } from "./looks";
import { movePhone } from "./phone.pretend";

/** Acted out: Central goes from a machine to another. No account and no list leaves where it is, and no machine hears of it. */
const TAKES = { on: [2400, 4800, 2200], off: [4600, 4200] };
/** How long it is asked for again and again, before it is said that it does not answer. */
const LOST_MS = 6500;

type Going = { look: Look; from: string; to: string; name: string; on: boolean; over: number };
let going: Going | null = null;
let fails = false;
let turn = 0;

/** What was left half way is taken up as the app opens again. Only in a look, whose machines are there again too. */
const KEPT = "crew:pretend-move";
const forget = () => localStorage.removeItem(KEPT);
const keep = () => going && going.look !== "real" && localStorage.setItem(KEPT, JSON.stringify(going));

const put = (change: Partial<Move>) => useCentralMove.setState(({ move }) => ({ move: move && { ...move, ...change } }));

function goOn() {
  const mine = ++turn;
  const now = going;
  if (!now) return;
  const takes = now.on ? TAKES.on : TAKES.off;
  const wait = (ms: number, then: () => void) => setTimeout(() => mine === turn && then(), ms);
  const next = () => {
    keep();
    if (fails && now.over === 1) {
      fails = false;
      return void wait(LOST_MS, () => put({ state: "stuck" }));
    }
    wait(takes[now.over]!, () => {
      now.over++;
      if (now.over < takes.length) {
        put({ over: now.over });
        return next();
      }
      forget();
      going = null;
      put({ over: now.over, state: "done", phone: movePhone(now.name) });
      useCentralMove.setState({ now: now.to });
    });
  };
  put({ state: "going" });
  next();
}

function start(what: Going, state: Move["state"] = "going") {
  going = what;
  useCentralMove.setState({ move: { from: what.from, to: what.to, state, over: what.over, phone: null } });
}

/** The looks that start with one half way: one that stays so, to be looked at, and one that stopped. */
const HALF: Partial<Record<Look, Move["state"]>> = { moving: "going", unfinished: "stuck" };

function follow() {
  useLooks.subscribe(({ look, seen }, before) => {
    if (look === before.look) return;
    // One that was being chosen is chosen still.
    const asks = useCentralAsk.getState().open && useCentralMove.getState().move === null;
    turn++;
    going = null;
    fails = false;
    forget();
    useCentralMove.setState({ now: null, move: null });
    const state = HALF[look];
    const to = seen?.others[0];
    useCentralAsk.setState({ open: asks || state !== undefined, to: null });
    if (state && to) start({ look, from: LOCAL, to: to.id, name: to.name, on: true, over: 1 }, state);
  });
}

function takeUp() {
  const kept = localStorage.getItem(KEPT);
  if (!kept) return;
  const what = JSON.parse(kept) as Going;
  const go = () => {
    const { acts } = useLooks.getState();
    if (!acts) return false;
    acts.show(what.look);
    start(what);
    goOn();
    return true;
  };
  if (go()) return;
  const stop = useLooks.subscribe(({ acts }) => {
    if (!acts) return;
    stop();
    go();
  });
}

export function begins() {
  useCentralMove.setState({
    acts: {
      begin(from, { id: to, name }, on) {
        const { look } = useLooks.getState();
        fails = look === "moveFails";
        start({ look, from, to, name, on, over: 0 });
        goOn();
      },
      again: goOn,
      end: () => useCentralMove.setState(({ move }) => ({ move: move?.state === "done" ? null : move })),
    },
  });
  follow();
  takeUp();
}
