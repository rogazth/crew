// A bot's memory, one list in a card: every entry says who wrote it ("From you", or "Learned" with its day),
// can be edited where it reads and removed, and a learned one can be kept as the user's. The entries are
// read and written by useRules, as the workspace's rules are (RulesCard), but this card is the bot's alone.
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { IconButton } from "./kit";
import { Kept } from "./SettingsSection";
import * as api from "../lib/api";
import type { useRules } from "../hooks/useRules";
import { entryActions, entryBadge } from "../lib/memory";
import { newRuleRow } from "../lib/rules";

export function MemoryCard({
  rules: { rows, error, commit, own },
  tidyBotId = null,
}: {
  rules: ReturnType<typeof useRules>;
  // TODO: remove before release, temporary for testing the overnight tidy.
  tidyBotId?: string | null;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="rounded-xl bg-card px-4 [&>*+*]:border-t [&>*+*]:border-hairline">
        {rows === null && !error && <p className="py-3 text-[13px] text-text-muted">Reading…</p>}
        {rows?.map((row) => {
          const badge = entryBadge(row);
          const actions = entryActions(row);
          return (
            <div key={row.key} className="group py-2">
              <div className="flex items-start gap-3">
                <Kept
                  single
                  label="Memory entry"
                  value={row.text}
                  onKeep={(text) => void commit(rows.map((other) => (other.key === row.key ? { ...other, text } : other)))}
                  onEmpty={() => void commit(rows.filter((other) => other.key !== row.key))}
                  className="min-w-0 flex-1 py-1 text-[13px] leading-[18px]"
                />
                <IconButton
                  icon={Trash2Icon}
                  label="Remove from memory"
                  className="size-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  onClick={() => void commit(rows.filter((other) => other.key !== row.key))}
                />
              </div>
              <div className="flex items-center gap-2 pb-0.5 text-[12px] text-text-muted">
                <span className={badge.learned ? "" : "rounded-full bg-hover px-1.5 text-text"}>{badge.label}</span>
                {actions.keepAsMine && row.id && (
                  <button
                    type="button"
                    onClick={() => void own(row.id!)}
                    className="rounded-md outline-none hover:text-text focus-visible:ring-2 focus-visible:ring-focus/50"
                  >
                    Keep as mine
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {rows &&
          (adding ? (
            <div className="py-2">
              <Kept
                autoFocus
                single
                label="New memory entry"
                value=""
                placeholder="Spike is yours: create or delete it without asking"
                onKeep={(text) => {
                  setAdding(false);
                  void commit([...rows, { ...newRuleRow(), text }]);
                }}
                onEmpty={() => setAdding(false)}
                onDiscard={() => setAdding(false)}
                className="w-full py-1 text-[13px] leading-[18px]"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="flex h-11 w-full items-center gap-2 text-[13px] text-text-muted hover:text-text"
            >
              <PlusIcon className="size-4" /> Add to memory
            </button>
          ))}
        {tidyBotId && <TidyNow botId={tidyBotId} />}
      </div>
      {error && <p className="mt-1.5 text-[12px] text-danger">{error}</p>}
    </>
  );
}

// TODO: remove before release, temporary for testing the overnight tidy.
function TidyNow({ botId }: { botId: string }) {
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const run = async () => {
    setRunning(true);
    setFailure(null);
    try {
      await api.botDreamRun(botId);
    } catch (error) {
      setFailure(error instanceof Error && error.message ? error.message : "The tidy-up could not run.");
    } finally {
      setRunning(false);
    }
  };
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13px] text-text-muted">
      <button
        type="button"
        disabled={running}
        onClick={() => void run()}
        className="rounded-md outline-none hover:text-text focus-visible:ring-2 focus-visible:ring-focus/50 disabled:opacity-50"
      >
        {running ? "Tidying…" : "Tidy now"}
      </button>
      {failure && <span className="text-[12px]">{failure}</span>}
    </div>
  );
}
