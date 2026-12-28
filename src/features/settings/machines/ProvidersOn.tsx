import { useEffect } from "react";
import { Button } from "../../../kit/Button";
import { PagePart } from "../../../kit/Page";
import { sayCut } from "../../../kit/sayCut";
import { PROVIDERS } from "../../../lib/models";
import type { ProviderStatus } from "../../../lib/protocol";
import { updateKey, updateProvider, useProviderVersions, watchProviderVersions } from "../../../state/providerVersions";
import { ProviderTile } from "../providers/ProviderTile";

/** The provider CLIs installed on a machine, each with its version. Nothing, until it says one. */
export function ProvidersOn({ envId }: { envId: string }) {
  useEffect(() => watchProviderVersions(envId), [envId]);
  const found = useProviderVersions((state) => state.of[envId]);
  const installed = PROVIDERS.flatMap(({ id, name }) => {
    const status = found?.find((one) => one.id === id && one.installed);
    return status ? [{ name, status }] : [];
  });
  if (installed.length === 0) return null;
  return (
    <PagePart name="Providers">
      <div role="list" aria-label="Providers" className="grid grid-cols-[minmax(0,1fr)] gap-3 @min-[620px]:grid-cols-2">
        {installed.map(({ name, status }) => (
          <ProviderRow key={status.id} envId={envId} name={name} status={status} />
        ))}
      </div>
    </PagePart>
  );
}

function ProviderRow({ envId, name, status: { id, version, latest, updateAvailable, methods } }: { envId: string; name: string; status: ProviderStatus }) {
  const job = useProviderVersions((state) => state.updates[updateKey(envId, id)]);
  const updating = job?.phase === "running";
  const newer = updateAvailable ? latest : undefined;
  const problem = newer && job?.phase === "failed" ? (job.error ?? "It couldn’t be updated.") : null;
  return (
    <div role="listitem" aria-label={name} className="flex min-w-0 items-center gap-3 rounded-r3 bg-card p-3 shadow-lift">
      <ProviderTile id={id} size={36} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium text-t1">{name}</span>
        {version && <span className="truncate text-label text-t3 tabular-nums">{version}</span>}
        {newer && !problem && <span className="text-label text-t2 tabular-nums">{newer} is ready</span>}
        {problem && (
          <span role="alert" onPointerEnter={(event) => sayCut(event.currentTarget)} className="truncate text-label text-bad">
            {problem}
          </span>
        )}
      </span>
      {newer && methods.length > 0 && (
        <Button small busy={updating} aria-label={`Update ${name}`} onClick={() => void updateProvider(envId, id)}>
          Update
        </Button>
      )}
    </div>
  );
}
