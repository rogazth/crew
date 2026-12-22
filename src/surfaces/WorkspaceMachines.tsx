// The machines with a folder for a workspace, in its settings, and whether
// each is on. Shown once there is more than this Mac to speak of.
import { EnvGlyph } from "../chrome/EnvBits";
import { Section } from "../chrome/SettingsSection";
import { useEnvStates, useWorkspacePlaces } from "../hooks/useEnvLinks";
import { useNow } from "../hooks/useNow";
import { LOCAL, sharedList } from "../lib/client/registry";
import { machineState } from "../lib/envText";

export function WorkspaceMachines({ workspaceId }: { workspaceId: string }) {
  const links = useEnvStates();
  const places = useWorkspacePlaces(workspaceId);
  const now = useNow(60_000);
  if (links.length < 2 && (sharedList()?.machines.length ?? 0) < 2) return null;
  return (
    <Section title="Machines">
      {places.length === 0 ? (
        <p data-empty className="rounded-xl bg-card px-4 py-3.5 text-[13px] text-text-muted">
          On no machine yet. Each one gets it with its first session there.
        </p>
      ) : (
        <ul aria-label="Machines" className="rounded-xl bg-card px-4 [&>*+*]:border-t [&>*+*]:border-hairline">
          {places.map(({ key, name, path, link }) => (
            <li key={key} data-workspace-machine={name} title={path} className="flex h-11 items-center gap-3">
              <EnvGlyph remote={link?.id !== LOCAL} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{name}</span>
              {link && <span className="shrink-0 text-[12px] text-text-muted tabular-nums">{link.id === LOCAL ? "On" : machineState(link, now)}</span>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
