// Providers: the default agent for new sessions (provider, model, effort) and
// what it may do without asking, then one card per CLI on the machine picked,
// with its version, account and the jobs that install, update and sign it in.
import { CheckIcon, SparklesIcon, ZapIcon, type LucideIcon } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ProviderList } from "./ProviderList";
import { Select } from "../../chrome/kit";
import { ModelPicker } from "../../chrome/ModelPicker";
import { useDefaultAgent } from "../../hooks/useDefaultAgent";
import * as api from "../../lib/api";
import { sessionAccess } from "../../lib/permissions";
import type { Workspace } from "../../lib/types";
import { setSetting } from "../../lib/settingsEngine/store";
import {
  ACCESSES,
  EFFORT_LABELS,
  effortsOf,
  fitChoice,
  listedModelsVersion,
  loadListedModels,
  providerOf,
  subscribeListedModels,
  type Access,
} from "../../lib/providers";
import { ConfirmDialog, Heading, Row, SettingsPage, toast, type ConfirmAsk } from "./ui";

export function ProvidersPage({
  workspaces,
  onOpenTerminal,
}: {
  workspaces: Workspace[];
  onOpenTerminal: (envId: string, input?: string) => Promise<void>;
}) {
  // A job that ended on any machine: the list of CLIs on this Mac may have changed.
  const [settled, setSettled] = useState(0);
  return (
    <SettingsPage title="Providers">
      <DefaultAgent refresh={settled} />
      <Permissions />
      <ProviderList workspaces={workspaces} onOpenTerminal={onOpenTerminal} onSettled={() => setSettled((n) => n + 1)} />
    </SettingsPage>
  );
}

/* ── Default agent ──────────────────────────────────────────────────── */

function DefaultAgent({ refresh }: { refresh: number }) {
  const { preferred, update, lastOf, installed } = useDefaultAgent(refresh);
  // The CLI's own model list replaces Crew's once it is read.
  useSyncExternalStore(subscribeListedModels, listedModelsVersion);
  useEffect(() => {
    loadListedModels(preferred.provider, api.listedModels);
  }, [preferred.provider]);
  // Only what can start a session is a choice; with nothing installed there is nothing to prefer.
  if (installed.length === 0) return null;
  const efforts = effortsOf(preferred.provider, preferred.model);
  return (
    <section className="flex flex-col gap-2" data-setting="default-agent">
      <Heading title="Preferred model" />
      <div className="rounded-xl bg-card px-4" data-setting="default-model">
        <Row label="Model" description="What a new session runs on.">
          <div className="w-56">
            <ModelPicker
              provider={preferred.provider}
              model={preferred.provider === "opencode" ? fitChoice(preferred).model : preferred.model}
              // Another provider's model brings that provider's last effort and tier along.
              onChange={(provider, model) => update(fitChoice({ ...lastOf(provider), provider, model, access: preferred.access }))}
            />
          </div>
        </Row>
        {efforts.length > 0 && (
          <div className="border-t border-hairline">
            <Row label="Effort" description="How hard it thinks.">
              <Select
                label="Default effort"
                value={preferred.effort}
                options={[
                  ...(providerOf(preferred.provider)?.cliEffort ? [{ value: "" as const, label: "CLI default" }] : []),
                  ...efforts.map((e) => ({ value: e, label: EFFORT_LABELS[e] })),
                ]}
                className="w-56"
                onChange={(next) => update(fitChoice({ ...preferred, effort: next }))}
              />
            </Row>
          </div>
        )}
      </div>
    </section>
  );
}

/* ── Permissions ────────────────────────────────────────────────────── */

const ACCESS_ICONS: Record<Access, LucideIcon> = {
  auto: SparklesIcon,
  full: ZapIcon,
};

/** The tiles' own words: short enough for two lines at their narrowest. */
const ACCESS_HINTS: Record<Access, string> = {
  auto: "Asks only when risky.",
  full: "Never asks.",
};

/** What every session and bot may do without asking, whatever runs it: tiles that keep the size they had with four, whichever is picked. */
function Permissions() {
  const { preferred, update, setDraft } = useDefaultAgent();
  const [ask, setAsk] = useState<ConfirmAsk | null>(null);

  const apply = (access: Access) => {
    update({ ...preferred, access });
    // A composer's earlier pick would start the next session on the old access.
    setDraft(null);
    setSetting(sessionAccess, access).catch((error: unknown) =>
      toast(`Could not save: ${error instanceof Error ? error.message : String(error)}`, "danger"),
    );
  };
  const choose = (access: Access) => {
    if (access === preferred.access) return;
    if (access !== "full") return apply(access);
    setAsk({
      title: "Give every session full access?",
      description: "Agents on all your machines edit files and run commands without asking, from their next turn.",
      action: "Give full access",
      onConfirm: () => apply("full"),
    });
  };

  return (
    <section className="flex flex-col gap-2" data-setting="access">
      <Heading title="Permissions" />
      <div role="radiogroup" aria-label="Access for every session" className="grid grid-cols-2 gap-2 @[620px]:grid-cols-4">
        {ACCESSES.map((a) => {
          const on = a.id === preferred.access;
          const Icon = ACCESS_ICONS[a.id];
          return (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => choose(a.id)}
              className={`group flex flex-col gap-2.5 rounded-xl p-3 text-left outline-none transition-[background-color,box-shadow] duration-150 focus-visible:ring-2 focus-visible:ring-focus/50 ${
                on
                  ? "bg-card shadow-[inset_0_0_0_1.5px_var(--color-text)]"
                  : "bg-card shadow-[0_0_0_1px_var(--color-hairline)] hover:bg-hover"
              }`}
            >
              <span className="flex items-center justify-between">
                <Icon className={`size-4 ${on ? "text-text" : "text-icon"}`} />
                <span
                  className={`grid size-4 place-items-center rounded-full transition-colors ${
                    on ? "bg-accent text-inverse" : "ring-1 ring-border-strong"
                  }`}
                >
                  {on && <CheckIcon className="size-2.5" strokeWidth={3} />}
                </span>
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate font-medium">{a.label}</span>
                {/* Tiles in a row stretch to the tallest, so one that wraps keeps them even. */}
                <span className="line-clamp-2 text-[12px] text-text-muted">
                  {ACCESS_HINTS[a.id]}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <ConfirmDialog ask={ask} onClose={() => setAsk(null)} />
    </section>
  );
}
