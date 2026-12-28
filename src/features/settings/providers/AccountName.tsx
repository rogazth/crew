import { Icon } from "../../../kit/Icon";
import { sayCut } from "../../../kit/sayCut";

type AccountNameProps = { who: string; plan: string | null | undefined; /** Agents use it, of several. */ isDefault: boolean };

/** Whose an account is, whether it is the one agents use (a star) and what they pay for, "ana@acme.com ★ (Max)". What is cut is the first; in a narrow
 * page nothing is, and it takes the lines it needs. */
export function AccountName({ who, plan, isDefault }: AccountNameProps) {
  return (
    <span className="flex min-w-0 flex-wrap gap-x-[0.25em] @min-[520px]:flex-nowrap">
      <span onPointerEnter={(event) => sayCut(event.currentTarget)} className="min-w-0 wrap-anywhere @min-[520px]:truncate">
        {who}
      </span>
      {isDefault && (
        <span role="img" aria-label="Default" data-tip="Default" className="flex-none self-center text-t2">
          <Icon name="star-full" size={12} />
        </span>
      )}
      {plan && plan !== who && (
        <>
          {" "}
          <span className="flex-none">({plan})</span>
        </>
      )}
    </span>
  );
}
