import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "./Button";
import { CancelEdit } from "./CancelEdit";
import { EditFoot } from "./EditFoot";
import { Page, PageHead } from "./Page";

type EditPageProps = {
  title: string;
  /** What it is of (lib/left.ts). */
  of?: string | undefined;
  back: { name: string; go: () => void };
  fact?: ReactNode;
  /** What went wrong with what was last done to it, said under its head. */
  problem?: string | undefined;
  /** What went wrong as it was saved, or what that left to do: said at the end of the form, where it was saved. */
  saveProblem: string | undefined;
  saveNotice?: string | null;
  /** There is something to save or let go of: it is a draft, or something was typed over it. */
  editing: boolean;
  /** Whether what is typed can be saved. */
  ready: boolean;
  onSave: () => Promise<unknown>;
  /** What is asked before letting go of what is typed, and whether it is being asked. */
  question: string;
  asking: boolean;
  /** Asks it, when there is something typed. */
  onCancel: () => void;
  onStay: () => void;
  onDiscard: () => void;
  form: ReactNode;
  /** What came of it, under its form. */
  under?: ReactNode;
  /** What is done to it from the head. It stays while something typed is not saved, but then none of it is the page's main button. */
  children?: ReactNode;
};

/** The page of one thing, made or still a draft. Its column is its list's, so its title is where the list's was; what is read and filled in goes from there as wide as is good to read. */
export function EditPage({ title, of, back, fact, problem, saveProblem, saveNotice = null, editing, ready, onSave, question, asking, onCancel, onStay, onDiscard, form, under, children }: EditPageProps) {
  const [saving, setSaving] = useState(false);
  const can = editing && ready;
  const submit = async () => {
    if (!can || saving) return;
    setSaving(true);
    await onSave();
    setSaving(false);
  };
  const press = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (!(event.metaKey || event.ctrlKey || event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    void submit();
  };
  return (
    <Page label={title} of={of} lands={!editing}>
      <PageHead title={title} back={back} fact={fact}>
        {children}
      </PageHead>
      {problem && (
        <p role="alert" className="mt-3 max-w-200 text-label wrap-anywhere text-bad">
          {problem}
        </p>
      )}
      <div className="mt-6 max-w-200">
        <div onKeyDown={press}>{form}</div>
        <EditFoot stays={editing || saveNotice !== null} problem={editing ? saveProblem : undefined} notice={saveNotice} asking={asking}>
          {editing && <CancelEdit question={question} asking={asking} onLeave={onCancel} onStay={onStay} onDiscard={onDiscard} />}
          <Button look={editing ? "main" : "raised"} busy={saving} disabled={!can} onClick={() => void submit()}>
            Save
          </Button>
        </EditFoot>
      </div>
      {under && <div className="flex max-w-200 flex-none flex-col">{under}</div>}
    </Page>
  );
}
