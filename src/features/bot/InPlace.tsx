import { useId, useState, type KeyboardEvent } from "react";
import { failureText } from "../../lib/failure";

type InPlaceProps = {
  label: string;
  value: string;
  placeholder?: string;
  /** Of a few lines, where Enter starts another. */
  long?: boolean;
  locked: boolean;
  className?: string;
  /** Why it can't be that. */
  wrong?: (typed: string) => string | null;
  /** Left empty, it stays as it was. */
  needed?: boolean;
  onSave: (typed: string) => Promise<void>;
};

const LOOK = "block w-full rounded-r2 px-2 py-1 text-t1 outline-none transition-[background-color,box-shadow] duration-120 placeholder:text-t3 not-read-only:not-focus:hover:bg-hover focus:bg-card focus:shadow-field";

/** Words of the page that are changed where they are read. They are kept as one leaves them, and Escape puts them back. */
export function InPlace({ label, value, placeholder, long = false, locked, className = "", wrong, needed = false, onSave }: InPlaceProps) {
  const [typed, setTyped] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const id = useId();
  const problem = (typed !== null && wrong?.(typed.trim())) || failed;

  const leave = () => {
    const next = typed?.trim();
    if (next === undefined || problem) return;
    setTyped(null);
    if (next === value || (needed && !next)) return;
    onSave(next).catch((failure: unknown) => {
      setTyped(next);
      setFailed(failureText(failure));
    });
  };
  const press = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && typed !== null) {
      event.preventDefault();
      setTyped(null);
      setFailed(null);
    } else if (event.key === "Enter" && (!long || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.currentTarget.blur();
    }
  };
  const field = {
    "aria-label": label,
    "aria-invalid": Boolean(problem),
    "aria-describedby": problem ? id : undefined,
    placeholder,
    spellCheck: false,
    readOnly: locked,
    value: typed ?? value,
    onChange: (event: { target: { value: string } }) => {
      setTyped(event.target.value);
      setFailed(null);
    },
    onBlur: leave,
    onKeyDown: press,
    className: `${LOOK} ${className}`,
  };
  return (
    // The words start where the page does.
    <div className="-mx-2">
      {long ? <textarea rows={1} {...field} className={`${field.className} resize-none field-sizing-content`} /> : <input autoComplete="off" maxLength={80} {...field} />}
      {problem && (
        <p id={id} role="alert" className="px-2 pt-1 text-small wrap-anywhere text-bad">
          {problem}
        </p>
      )}
    </div>
  );
}
