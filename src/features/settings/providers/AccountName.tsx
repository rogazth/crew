import { sayCut } from "../../../kit/sayCut";

type AccountNameProps = { who: string; plan: string | null | undefined; /** Agents use it, of several. */ isDefault: boolean };

/** Whose an account is, what they pay for and whether it is the one agents use, "ana@acme.com (Max, default)". What is cut is the first; in a narrow
 * page nothing is, and it takes the lines it needs. */
export function AccountName({ who, plan, isDefault }: AccountNameProps) {
  const more = [plan !== who && plan, isDefault && "default"].filter(Boolean).join(", ");
  return (
    <span className="flex min-w-0 flex-wrap gap-x-[0.25em] @min-[520px]:flex-nowrap">
      <span onPointerEnter={(event) => sayCut(event.currentTarget)} className="min-w-0 wrap-anywhere @min-[520px]:truncate">
        {who}
      </span>
      {more && (
        <>
          {" "}
          <span className="flex-none">({more})</span>
        </>
      )}
    </span>
  );
}
