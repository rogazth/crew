// A workspace's rules in its dialog (WorkspaceDialog.tsx), one a row. A press on one opens it to edit, and
// "Add a rule" opens a new one; each open rule has its own Cancel and Save, and nothing is written by leaving its
// field. What is open and typed lives in the dialog (`drafts`), so moving to another section keeps it and a close
// can say it would be lost. The rules themselves are useRules' for a workspace that exists, the draft's for one being
// made (Save keeps it in the draft).
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState, type Dispatch, type KeyboardEvent, type SetStateAction } from "react";
import { Button, IconButton } from "../chrome/kit";
import { newRuleRow, tidyRule, type RuleRow } from "../lib/rules";
import type { RuleDrafts } from "../lib/workspaceDialog";

export type RulesSource = { rows: RuleRow[] | null; error: string | null; commit: (next: RuleRow[]) => Promise<void> };

const PLACEHOLDER = "Never deploy on Fridays";

export function RulesEditor({
  rules: { rows, error, commit },
  drafts,
  onDrafts,
}: {
  rules: RulesSource;
  drafts: RuleDrafts;
  onDrafts: Dispatch<SetStateAction<RuleDrafts>>;
}) {
  const [saving, setSaving] = useState<ReadonlySet<number>>(new Set());
  const busy = (key: number, on: boolean) =>
    setSaving((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const closeEdit = (key: number) =>
    onDrafts((prev) => ({ ...prev, edits: Object.fromEntries(Object.entries(prev.edits).filter(([at]) => Number(at) !== key)) }));
  const closeFresh = (key: number) => onDrafts((prev) => ({ ...prev, fresh: prev.fresh.filter((one) => one.key !== key) }));

  async function save(key: number, next: RuleRow[], close: () => void) {
    busy(key, true);
    try {
      await commit(next);
      close();
    } finally {
      busy(key, false);
    }
  }

  if (rows === null)
    return error ? <p className="text-[12px] text-danger">{error}</p> : <p className="rounded-xl bg-card px-4 py-3 text-[13px] text-text-muted">Reading…</p>;

  return (
    <>
      <ul aria-label="Rules" className="rounded-xl bg-card px-4 [&>*+*]:border-t [&>*+*]:border-hairline">
        {rows.map((row) => {
          const text = drafts.edits[row.key];
          return (
            <li key={row.key} data-rule={row.text}>
              {text === undefined ? (
                <div className="group flex min-h-11 items-center gap-2 py-1">
                  <button
                    type="button"
                    title="Edit"
                    onClick={() => onDrafts((prev) => ({ ...prev, edits: { ...prev.edits, [row.key]: row.text } }))}
                    className="-mx-2 min-w-0 flex-1 rounded-md px-2 py-1.5 text-left text-[13px] leading-[18px] break-words outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus/50"
                  >
                    {row.text}
                  </button>
                  <IconButton
                    icon={Trash2Icon}
                    label="Remove rule"
                    className="size-7 shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={() => void commit(rows.filter((other) => other.key !== row.key))}
                  />
                </div>
              ) : (
                <RuleField
                  label="Rule"
                  text={text}
                  canSave={Boolean(tidyRule(text)) && tidyRule(text) !== tidyRule(row.text)}
                  saving={saving.has(row.key)}
                  onText={(next) => onDrafts((prev) => ({ ...prev, edits: { ...prev.edits, [row.key]: next } }))}
                  onCancel={() => closeEdit(row.key)}
                  onSave={() =>
                    void save(
                      row.key,
                      rows.map((other) => (other.key === row.key ? { ...other, text: tidyRule(text) } : other)),
                      () => closeEdit(row.key),
                    )
                  }
                />
              )}
            </li>
          );
        })}
        {drafts.fresh.map((one) => (
          <li key={one.key}>
            <RuleField
              autoFocus
              label="New rule"
              text={one.text}
              canSave={Boolean(tidyRule(one.text))}
              saving={saving.has(one.key)}
              onText={(next) => onDrafts((prev) => ({ ...prev, fresh: prev.fresh.map((other) => (other.key === one.key ? { ...other, text: next } : other)) }))}
              onCancel={() => closeFresh(one.key)}
              onSave={() => void save(one.key, [...rows, { ...newRuleRow(), text: tidyRule(one.text) }], () => closeFresh(one.key))}
            />
          </li>
        ))}
        <li>
          <button
            type="button"
            onClick={() => onDrafts((prev) => ({ ...prev, fresh: [...prev.fresh, { key: newRuleRow().key, text: "" }] }))}
            className="flex h-11 w-full items-center gap-2 text-[13px] text-text-muted outline-none hover:text-text focus-visible:text-text"
          >
            <PlusIcon className="size-4" /> Add a rule
          </button>
        </li>
      </ul>
      {error && <p className="mt-1.5 text-[12px] text-danger">{error}</p>}
    </>
  );
}

/** One rule open: its words, Cancel and Save. Enter saves, Escape cancels, and neither reaches the dialog. */
function RuleField({
  label,
  text,
  canSave,
  saving,
  autoFocus = false,
  onText,
  onCancel,
  onSave,
}: {
  label: string;
  text: string;
  canSave: boolean;
  saving: boolean;
  autoFocus?: boolean;
  onText: (text: string) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      if (canSave && !saving) onSave();
    }
  };
  return (
    <div className="py-2.5" data-editing={label}>
      <textarea
        rows={1}
        autoFocus={autoFocus}
        aria-label={label}
        value={text}
        placeholder={PLACEHOLDER}
        // A rule is one line, however it is pasted.
        onChange={(event) => onText(event.target.value.replace(/\n/g, " "))}
        onKeyDown={keys}
        className="block w-full resize-none rounded-md bg-canvas px-2.5 py-1.5 text-[13px] leading-[18px] ring ring-border outline-none transition-shadow [field-sizing:content] placeholder:text-placeholder focus:ring-[1.5px] focus:ring-focus/50"
      />
      <div className="mt-2 flex justify-end gap-2">
        <Button size="sm" variant="ghost" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={!canSave} loading={saving} onClick={onSave}>
          Save
        </Button>
      </div>
    </div>
  );
}
