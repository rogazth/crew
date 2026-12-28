import { Page, PageHead } from "../../../kit/Page";
import type { Provider } from "../../../lib/models";
import { goInSettings } from "../../../state/settings";
import { OnMachines } from "./OnMachines";
import { ProviderTile } from "./ProviderTile";

const back = { name: "Providers", go: () => goInSettings(null) };

/** The machines of the person's where a provider's agents can run. */
export function ProviderPage({ provider: { id, name, binary } }: { provider: Provider }) {
  return (
    <Page label={name} lands>
      <PageHead title={name} lead={<ProviderTile id={id} />} back={back} />
      <OnMachines provider={id} binary={binary} />
    </Page>
  );
}
