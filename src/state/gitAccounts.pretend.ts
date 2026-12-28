import type { StoreApi } from "zustand";
import type { Git } from "../lib/newWorkspace";
import type { GithubRepo } from "../lib/protocol";
import { ownAddress, type GitAccount, type useGits } from "./gitAccounts";

/**
 * Acts out connecting a git until crewd can (GIT-PROVIDERS.md): each is approved a moment after it is asked, comes with the same few repositories. What
 * is taken from them goes in a workspace by workspaceFolders.pretend.ts. It never hears a token, opens no page and asks no machine for anything. All is kept in this window.
 */
type Gits = ReturnType<typeof useGits.getState>;

const KEPT = "crew:pretend-git";
/** On its own page, saying yes. */
const YES_MS = 2_500;
const LOOK_MS = 700;
const CHECK_MS = 1_100;

const LINES: Record<string, string | null> = {
  "acme/site": "The public site",
  "acme/handbook": "How we work",
  "ana/recipes": "What to cook on Sundays",
  "ana/portfolio": null,
  "acme/billing": "Invoices and receipts",
  "web/site": "The public site",
  "web/docs": null,
  "design/icons": "Every icon, drawn once",
};
const NAMES = { GitHub: ["ana/portfolio", "acme/handbook", "ana/recipes"], GitLab: ["acme/site", "acme/billing", "ana/recipes"], another: ["web/site", "web/docs", "design/icons"] };

const repo = (host: string, fullName: string): GithubRepo => ({ fullName, description: LINES[fullName] ?? null, private: true, pushedAt: null, url: ownAddress(host, fullName) });
const accountOf = (git: Git | null, host: string): GitAccount => ({ id: `${host} ana`, git, host, who: "ana", repos: NAMES[git === "GitHub" || git === "GitLab" ? git : "another"].map((name) => repo(host, name)) });

const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const four = () => Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join("");

export function begin({ getState: get, setState: set, subscribe }: Pick<StoreApi<Gits>, "getState" | "setState" | "subscribe">) {
  try {
    const { accounts = [] } = JSON.parse(localStorage.getItem(KEPT) ?? "{}") as Partial<Gits>;
    set({ accounts });
  } catch {
    // What can't be read is begun again.
  }
  subscribe(({ accounts }, before) => {
    if (accounts !== before.accounts) localStorage.setItem(KEPT, JSON.stringify({ accounts }));
  });

  /** Ends the one under way, with whether it went well. */
  let end: (joined: boolean) => void = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const after = (ms: number, then: () => void) => {
    clearTimeout(timer);
    timer = setTimeout(then, ms);
  };
  const start = (joining: Gits["joining"]) =>
    new Promise<boolean>((resolve) => {
      end(false);
      end = (joined) => {
        clearTimeout(timer);
        end = () => {};
        resolve(joined);
      };
      set({ joining });
    });
  const joined = (git: Git | null, host: string) => () => {
    const account = accountOf(git, host);
    set({ joining: null, accounts: [...get().accounts.filter(({ id }) => id !== account.id), account] });
    end(true);
  };
  set({
    ways: {
      join: (git) => {
        const done = start(git === "GitHub" ? { git, code: `${four()}-${four()}`, opened: false } : { git });
        if (git === "GitLab") after(YES_MS, joined(git, "gitlab.com"));
        return done;
      },
      opened: () => {
        const { joining } = get();
        if (joining?.git !== "GitHub" || joining.opened) return;
        set({ joining: { ...joining, opened: true } });
        after(YES_MS, joined("GitHub", "github.com"));
      },
      look: (host) => {
        const done = start({ git: "another", host, stage: "looking" });
        after(LOOK_MS, () => {
          set({ joining: { git: "another", host, stage: "token" } });
          end(true);
        });
        return done;
      },
      signIn: (host) => {
        const done = start({ git: "another", host, stage: "checking" });
        after(CHECK_MS, joined(null, host));
        return done;
      },
      leave: () => {
        set({ joining: null });
        end(false);
      },
      forget: (id) => set({ accounts: get().accounts.filter((one) => one.id !== id) }),
    },
  });
}
