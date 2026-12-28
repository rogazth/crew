import { useRef, useState, type ReactNode } from "react";

type FolderNamingProps = {
  label: string;
  placeholder?: string;
  name?: string;
  /** Where it stands: on its card, over a page, or in a line, which grows with what is wrong. */
  look: "card" | "title" | "line";
  /** Why it can't be that. */
  wrong: (name: string) => string | null;
  /** Under it while nothing is wrong. */
  under?: ReactNode;
  /** Why it was not done, or null. */
  onSave: (name: string) => Promise<string | null>;
  onLeave: () => void;
};

function takeKeys(input: HTMLInputElement | null) {
  input?.focus({ preventScroll: true });
  input?.select();
}

/** A folder's name while it is typed, where it is read. Enter or leaving it keeps it, and Escape lets go of it. */
export function FolderNaming({ label, placeholder = "Folder name", name = "", look, wrong, under, onSave, onLeave }: FolderNamingProps) {
  const [typed, setTyped] = useState(name);
  const [failed, setFailed] = useState<string | null>(null);
  const busy = useRef(false);
  const next = typed.trim();
  const problem = failed ?? (next ? wrong(next) : null);
  const save = async (leaves: boolean) => {
    if (busy.current) return;
    if (!next || next === name) return onLeave();
    // Left with a name that can't be, it stays as it was.
    if (problem) return leaves ? onLeave() : undefined;
    busy.current = true;
    const why = await onSave(next);
    busy.current = false;
    if (why === null) onLeave();
    else setFailed(why);
  };
  return (
    // Over a page it stays where the title was: what is wrong with it goes under, and does not push it up.
    <span className={`flex min-w-0 flex-col ${look === "title" ? "self-start" : "flex-1"}`}>
      <input
        ref={takeKeys}
        aria-label={label}
        aria-invalid={problem !== null}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        value={typed}
        onChange={(event) => {
          setFailed(null);
          setTyped(event.target.value);
        }}
        onBlur={() => void save(true)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          event.stopPropagation();
          if (event.key === "Enter") void save(false);
          else if (event.key === "Escape") {
            busy.current = true;
            onLeave();
          } else return;
          event.preventDefault();
        }}
        className={`w-full min-w-0 bg-transparent text-t1 outline-none placeholder:text-t3 ${look === "title" ? "h-8 field-sizing-content max-w-full text-title font-medium" : `h-5 leading-5 ${look === "card" ? "font-medium" : ""}`}`}
      />
      {problem ? (
        <span role="alert" title={problem} className={`text-small text-bad ${look === "card" ? "truncate" : "wrap-anywhere"}`}>
          {problem}
        </span>
      ) : (
        under && <span className="truncate text-small text-t3">{under}</span>
      )}
    </span>
  );
}
