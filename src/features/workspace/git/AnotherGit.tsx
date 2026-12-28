import { useState, type FormEvent } from "react";
import { Button } from "../../../kit/Button";
import { Field } from "../../../kit/Field";
import { FormField } from "../../../kit/Form";
import { gitOf } from "../../../lib/newWorkspace";
import { addressIn, hostIn, isAddress } from "../../../lib/repoFinder";
import { useGits } from "../../../state/gitAccounts";
import { typeInGithub } from "../pages/github";
import { goToList } from "../pages/inside";
import "./git.css";

/** Connects a git of one's own: where it is, and then a token of it, in the same place. */
export function AnotherGit() {
  const ways = useGits((state) => state.ways);
  const at = useGits(({ joining }) => (joining?.git === "another" ? joining : null));
  const [address, setAddress] = useState("");
  const [wrong, setWrong] = useState(false);
  const known = at !== null && at.stage !== "looking";

  const look = (event: FormEvent) => {
    event.preventDefault();
    const host = hostIn(address);
    setWrong(host === null);
    if (!host || !ways) return;
    const link = addressIn(address);
    // A whole repository is what the list takes already, and the ones that are known have a row of their own.
    if (isAddress(link) && !/^[a-z]+:\/\/[^/]+\/*$/i.test(link)) {
      goToList();
      typeInGithub(link);
    } else if (gitOf(host) === "GitHub" || gitOf(host) === "GitLab") goToList();
    else void ways.look(host);
  };
  return (
    <div className="flex flex-col gap-5">
      <form onSubmit={look} className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <FormField name="Address">
            <Field
              autoFocus
              value={address}
              placeholder="Web address of the server"
              aria-invalid={wrong || undefined}
              onChange={(event) => {
                setWrong(false);
                setAddress(event.target.value);
                // It is asked who they are of the one that is written over it.
                if (at) ways?.leave();
              }}
            />
          </FormField>
        </div>
        {!known && (
          <Button type="submit" look="main" disabled={!address.trim()} busy={at !== null}>
            Continue
          </Button>
        )}
      </form>
      {wrong && (
        <p role="alert" className="-mt-3 text-label text-bad">
          That is not the address of a git
        </p>
      )}
      {known && <Token host={at.host} busy={at.stage === "checking"} />}
    </div>
  );
}

/** Asked for by the host it is for. What is typed stays in its field, and goes from it as it is sent. */
function Token({ host, busy }: { host: string; busy: boolean }) {
  const ways = useGits((state) => state.ways);
  const [some, setSome] = useState(false);
  const signIn = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !some) return;
    event.currentTarget.reset();
    setSome(false);
    void ways?.signIn(host).then((joined) => joined && goToList());
  };
  return (
    <form onSubmit={signIn} className="git-in flex flex-col gap-3">
      <p role="status" className="leading-5 font-medium text-pretty wrap-anywhere text-t1">
        {host} needs to know who you are
      </p>
      <Field autoFocus type="password" aria-label="Access token" placeholder="Access token" readOnly={busy} onChange={(event) => setSome(event.target.value.trim() !== "")} />
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 text-label text-pretty text-t3">The token has to read and write repositories</p>
        <Button type="submit" look="main" busy={busy} disabled={!some && !busy}>
          Connect
        </Button>
      </div>
    </form>
  );
}
