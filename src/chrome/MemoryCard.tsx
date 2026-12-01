// A bot's memory, one list in a card: every entry says who wrote it ("From you", or "Learned" with its day),
// can be edited where it reads and removed, and a learned one can be kept as the user's. The entries are
// read and written by useRules, as the workspace's rules are (RulesCard), but this card is the bot's alone.
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { IconButton } from "./kit";
import { Kept } from "./SettingsSection";
import type { useRules } from "../hooks/useRules";
import { entryActions, entryBadge } from "../lib/memory";
import { newRuleRow } from "../lib/rules";

export function MemoryCard({ rules: { rows, error, commit, own } }: { rules: ReturnType<typeof useRules> }) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="rounded-xl bg-card px-4 [&>*+*]:border-t [&>*+*]:border-hairline">
        {rows === null && !error && <p className="py-3 text-[13px] text-text-muted">Reading…</p>}
        {rows?.length === 0 && !adding && <p className="py-3 text-[13px] text-text-muted">Nothing yet. What you tell it to remember, and what it learns, will be here.</p>}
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
      </div>
      {error && <p className="mt-1.5 text-[12px] text-danger">{error}</p>}
    </>
  );
}
