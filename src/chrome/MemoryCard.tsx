// A bot's memory, one list in a card: every entry says who wrote it ("From you", or "Learned" with its day),
// can be edited where it reads and removed, and a learned one can be kept as the user's. The entries are
// read and written by useRules, as the workspace's rules are (RulesCard), but this card is the bot's alone.
import { ChevronDownIcon, ChevronRightIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { IconButton, Switch } from "./kit";
import { Kept } from "./SettingsSection";
import { useDream } from "../hooks/useDream";
import type { useRules } from "../hooks/useRules";
import { changeLine, tidyLine } from "../lib/dreaming";
import { entryActions, entryBadge } from "../lib/memory";
import { newRuleRow } from "../lib/rules";

/** The overnight tidy-up's setting for a bot: absent for a bot on a provider that does not do it. */
export type Tidy = { botId: string; on: boolean; onChange: (on: boolean) => void };

export function MemoryCard({ rules: { rows, error, commit, own }, tidy = null }: { rules: ReturnType<typeof useRules>; tidy?: Tidy | null }) {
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
        {tidy && <TidyRow {...tidy} />}
      </div>
      {error && <p className="mt-1.5 text-[12px] text-danger">{error}</p>}
    </>
  );
}

/**
 * The card's last row: the switch for the overnight tidy-up, what its last run did with "Undo" and
 * the list of changes it opens, and "Tidy now". It never changes the user's entries, which it says.
 */
function TidyRow({ botId, on, onChange }: Tidy) {
  const { pass, undone, busy, message, undo, run } = useDream(botId);
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div className="py-2.5">
      <label className="flex cursor-pointer select-none items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[13px]">Tidy memory overnight</span>
          <span className="block text-[12px] text-text-muted">Each night it reads the day's conversation and updates what it learned. It never changes your entries.</span>
        </span>
        <Switch label="Tidy memory overnight" checked={on} onChange={onChange} />
      </label>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1.5 text-[12px] text-text-muted">
        {pass && (
          <>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((was) => !was)}
              className="flex items-center gap-1 rounded-md outline-none hover:text-text focus-visible:ring-2 focus-visible:ring-focus/50"
            >
              <Chevron className="size-3.5" />
              {tidyLine(pass, undone)}
            </button>
            {pass.status === "ok" && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void undo()}
                className="rounded-md outline-none hover:text-text focus-visible:ring-2 focus-visible:ring-focus/50 disabled:opacity-50"
              >
                Undo
              </button>
            )}
          </>
        )}
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void run()}
          className="rounded-md outline-none hover:text-text focus-visible:ring-2 focus-visible:ring-focus/50 disabled:opacity-50"
        >
          {busy === "run" ? "Tidying…" : "Tidy now"}
        </button>
        {message && <span className="text-text-muted">{message}</span>}
      </div>
      {pass && open && (
        <ul className="mt-1.5 space-y-1.5 text-[13px] leading-[18px]">
          {pass.changes.map((change) => {
            const line = changeLine(change);
            return (
              <li key={`${change.op}-${change.id}`} className="flex gap-2">
                <span className="w-[4.5rem] shrink-0 text-[12px] text-text-muted">{line.verb}</span>
                <span className="min-w-0 flex-1">
                  {line.before && <span className="block text-text-muted line-through">{line.before}</span>}
                  <span className={pass.status === "undone" ? "text-text-muted" : ""}>{line.text}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
