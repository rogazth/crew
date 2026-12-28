import { LOCAL } from "../lib/client/registry";
import { useCentralMove, type Move } from "./centralMove";
import { useLooks } from "./looks";
import { movePhone } from "./phone.pretend";

/** Acted out: Central goes from a machine to another. No account and no list leaves where it is, and no machine hears of it. */
const PART_MS = 1400;
let turn = 0;
let parts = 3;

const put = (change: Partial<Move>) => useCentralMove.setState(({ move }) => ({ move: move && { ...move, ...change } }));

function goOn(name: string) {
  const mine = ++turn;
  put({ state: "going" });
  const next = () => {
    if (mine !== turn) return;
    const { move } = useCentralMove.getState();
    if (!move) return;
    if (move.over + 1 < parts) {
      put({ over: move.over + 1 });
      return void setTimeout(next, PART_MS);
    }
    put({ over: parts, state: "done", phone: movePhone(name) });
    useCentralMove.setState({ now: move.to });
  };
  setTimeout(next, PART_MS);
}

export function begins() {
  let toName = "";
  useCentralMove.setState({
    acts: {
      begin(from, to, on) {
        toName = to.name;
        parts = on ? 3 : 2;
        useCentralMove.setState({ move: { from, to: to.id, state: "going", over: 0, phone: null } });
        goOn(to.name);
      },
      again: () => goOn(toName),
      end: () => useCentralMove.setState(({ move }) => ({ move: move?.state === "done" ? null : move })),
    },
  });
  useLooks.subscribe(({ look, seen }, before) => {
    if (look === before.look) return;
    turn++;
    const to = look === "unfinished" ? seen?.others[0] : undefined;
    toName = to?.name ?? "";
    parts = 3;
    useCentralMove.setState({ now: null, move: to ? { from: LOCAL, to: to.id, state: "stuck", over: 1, phone: null } : null });
  });
}
