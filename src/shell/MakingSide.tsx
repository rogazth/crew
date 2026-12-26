import { ConnectorLogo } from "../features/workspace/ConnectorLogo";
import { nameOf, pictureOf, sourceEnv, useDraft } from "../features/workspace/new/draft";
import { Heading } from "../kit/Heading";
import { Icon } from "../kit/Icon";
import { initials } from "../kit/initials";
import { Row } from "../kit/Row";
import { Tile } from "../kit/Tile";
import { givenByDefault, type Account } from "../lib/connectors";
import { isGithub, titleOf } from "../lib/newWorkspace";
import { keeperOf, useConnectors } from "../state/connectors";
import { useMachineChoices } from "../state/machines";
import { PLACES } from "../state/tabs";
import { PLACE } from "./places";

const NONE: Account[] = [];

/** The sidebar of a workspace that is being made, as each answer leaves it: line on line where the real one is, which takes its place. Only to be looked at. */
export function MakingSide() {
  const name = useDraft(nameOf).trim();
  const picture = useDraft(pictureOf);
  const drafts = useDraft((state) => state.drafts);
  const turned = useDraft((state) => state.accounts);
  const choices = useMachineChoices();
  const envId = useDraft((state) => sourceEnv(state, choices));
  const accounts = useConnectors((state) => state[keeperOf(envId)]?.list) ?? NONE;
  const used = accounts.filter((account) => turned[account.id] ?? givenByDefault(account));
  return (
    <>
      <div className="win-head" />
      <div className="flex flex-none flex-col gap-3 pb-3">
        <div className="flex h-7 items-center gap-1.5 px-1.5 text-head font-medium">
          <Tile key={picture} size={18} fill image={picture}>
            {name ? initials(name) : null}
          </Tile>
          <span className={`min-w-0 truncate ${name ? "text-t1" : "text-t3"}`}>{name || "New workspace"}</span>
        </div>
        {/* What every workspace has, and nothing to press yet. */}
        <div className="making-later flex h-[30px] items-center gap-2 rounded-r2 bg-card px-2 text-quiet shadow-lift">
          <Icon name="search" size={15} className="text-faint" />
          Search
        </div>
      </div>
      <div className="making-later">
        {PLACES.map((place) => (
          <Row key={place} tabIndex={-1} lead={<Icon name={PLACE[place].icon} />} name={PLACE[place].name} />
        ))}
      </div>
      {name && drafts.length > 0 && (
        <section className="making-part">
          <Heading>Folders</Heading>
          {drafts.map((draft) => (
            <span key={draft.source.url ?? draft.source.path} className="making-part flex h-[30px] items-center gap-2 px-1.5 text-t1">
              <span className="grid w-4 flex-none place-items-center text-t2">
                <Icon name={isGithub(draft.source.url ?? "") ? "github" : "folder"} />
              </span>
              <span className="min-w-0 truncate">{titleOf(draft)}</span>
            </span>
          ))}
        </section>
      )}
      {name && used.length > 0 && (
        <section className="making-part">
          <Heading>Connectors</Heading>
          <div className="flex flex-wrap gap-1.5 px-1.5 pt-1">
            {used.map((account) => (
              <span key={account.id} title={account.connector} className="making-part grid size-7 place-items-center rounded-r2 bg-card shadow-lift">
                <ConnectorLogo name={account.connector} logo={account.logo} size={16} />
              </span>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
