import { useState, type KeyboardEvent } from "react";
import { Button } from "../../../kit/Button";
import { CancelEdit } from "../../../kit/CancelEdit";
import { Card, CardRow } from "../../../kit/Card";
import { TextField } from "../../../kit/Field";
import { IconButton } from "../../../kit/IconButton";
import { Note } from "../../../kit/Note";
import { Page, PageHead } from "../../../kit/Page";
import { passFocus } from "../../../kit/passFocus";
import { Waiting } from "../../../kit/Waiting";
import { failureText } from "../../../lib/failure";
import { readProfile, saveProfile, tidyRule, useWatchedProfile } from "../../../state/workspaceProfile";
import { discard, leaving, stay, type, useEdit } from "./edit";

/** What everyone who works in a workspace is told. One is written in its own place, and is a rule once it is saved. */
export function Rules({ workspaceId }: { workspaceId: string }) {
  const profile = useWatchedProfile(workspaceId);
  const typed = useEdit((state) => (state.typed?.of === "rule" ? state.typed : null));
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (change: Parameters<typeof saveProfile>[1]) => {
    setProblem(null);
    setSaving(true);
    const done = await saveProfile(workspaceId, change).then(
      () => true,
      (failure: unknown) => {
        setProblem(failureText(failure));
        return false;
      },
    );
    setSaving(false);
    return done;
  };
  const write = (id: string | null, body = "") => void leaving(() => type({ of: "rule", id, was: body, now: body }));
  const keep = async () => {
    const body = typed && tidyRule(typed.now);
    if (!typed || !body || saving) return;
    if (await save(typed.id === null ? { add: [body] } : { edit: [{ id: typed.id, body }] })) type(null);
  };
  const form = typed && <RuleForm problem={problem} saving={saving} onSave={() => void keep()} />;

  return (
    <Page label="Rules" lands={typed === null}>
      <PageHead title="Rules">
        <Button icon="plus" disabled={typeof profile !== "object" || typed?.id === null} onClick={() => write(null)}>
          Add rule
        </Button>
      </PageHead>
      {profile === undefined && <Waiting />}
      {profile === "failed" && (
        <div className="mt-5">
          <Note>
            Could not load the rules
            <Button small onClick={() => void readProfile(workspaceId)}>
              Try again
            </Button>
          </Note>
        </div>
      )}
      {typeof profile === "object" && (
        <div className="mt-5 flex flex-col gap-4">
          {problem && !typed && (
            <p role="alert" className="text-label text-bad wrap-anywhere">
              {problem}
            </p>
          )}
          {typed?.id === null && form}
          {profile.rules.length === 0 && !typed && <Note>No rules yet</Note>}
          <Card role="list" aria-label="Rules">
            {profile.rules.map(({ id, body }) =>
              typed?.id === id ? (
                <div key={id} role="listitem" className="-mx-0.5 py-1.5">
                  {form}
                </div>
              ) : (
                <CardRow key={id} role="listitem" name={body} press className="[&_[data-write]]:absolute">
                  {/* All of it opens it, but its way out. */}
                  <button type="button" data-write aria-label={`Edit rule: ${body}`} className="inset-0 rounded-r2" onClick={() => write(id, body)} />
                  <IconButton
                    icon="x"
                    label={`Remove rule: ${body}`}
                    className="relative -mr-1"
                    disabled={saving}
                    onClick={(event) => {
                      passFocus(event.currentTarget);
                      void save({ remove: [id] });
                    }}
                  />
                </CardRow>
              ),
            )}
          </Card>
        </div>
      )}
    </Page>
  );
}

function RuleForm({ problem, saving, onSave }: { problem: string | null; saving: boolean; onSave: () => void }) {
  const typed = useEdit((state) => (state.typed?.of === "rule" ? state.typed : null));
  const asking = useEdit((state) => state.asking !== null);
  if (!typed) return null;
  const able = tidyRule(typed.now) !== "" && tidyRule(typed.now) !== tidyRule(typed.was);
  const leave = () => void leaving(() => type(null));
  const press = (event: KeyboardEvent) => {
    // Out of the rule, and not of the settings.
    if (event.key === "Escape" && !event.defaultPrevented && event.target instanceof HTMLTextAreaElement) {
      event.preventDefault();
      // Or the question it asks would hear the same press, and close.
      event.stopPropagation();
      return leave();
    }
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || !(event.target instanceof HTMLTextAreaElement)) return;
    event.preventDefault();
    if (able) onSave();
  };
  return (
    <div onKeyDown={press} className="flex flex-col gap-2">
      <TextField
        autoFocus
        aria-label={typed.id === null ? "New rule" : "Rule"}
        placeholder="Reply to me in Spanish."
        value={typed.now}
        onFocus={({ currentTarget: field }) => field.setSelectionRange(field.value.length, field.value.length)}
        onChange={(event) => type({ ...typed, now: event.target.value })}
      />
      <div className="flex items-center justify-end gap-2">
        {problem && (
          <p role="alert" className="mr-auto text-label text-bad wrap-anywhere">
            {problem}
          </p>
        )}
        <span className="flex gap-2">
          <CancelEdit question="Discard this rule?" asking={asking} onLeave={leave} onStay={stay} onDiscard={discard} />
          <Button look="main" busy={saving} disabled={!able} onClick={onSave}>
            Save
          </Button>
        </span>
      </div>
    </div>
  );
}
