import { sayCut } from "../../../kit/sayCut";

/** Whose an account is and what they pay for, "ana@acme.com (Max)". What is cut is the first; in a narrow page nothing is, and it takes
 * the lines it needs. */
export const AccountName = ({ who, plan }: { who: string; plan: string | null | undefined }) => (
  <span className="flex min-w-0 flex-wrap gap-x-[0.25em] @min-[520px]:flex-nowrap">
    <span onPointerEnter={(event) => sayCut(event.currentTarget)} className="min-w-0 wrap-anywhere @min-[520px]:truncate">
      {who}
    </span>
    {plan && who !== plan && (
      <>
        {" "}
        <span className="flex-none">({plan})</span>
      </>
    )}
  </span>
);
