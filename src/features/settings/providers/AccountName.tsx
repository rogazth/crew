import { sayCut } from "../../../kit/sayCut";

/** Whose an account is and what they pay for, "ana@acme.com (Max)". What is cut is the first. */
export const AccountName = ({ who, plan }: { who: string; plan: string | null | undefined }) => (
  <span className="flex min-w-0 whitespace-pre">
    <span onPointerEnter={(event) => sayCut(event.currentTarget)} className="truncate">
      {who}
    </span>
    {plan && who !== plan && <span className="flex-none"> ({plan})</span>}
  </span>
);
