import { useNameAmong } from "../../../state/gitConnect";
import { GitMark } from "./GitMark";

/** Whose repositories are listed, once, over them. The account is the machine's own, so it says which where there are several. */
export function GitAccount({ envId, login }: { envId: string; login: string }) {
  const machine = useNameAmong(envId);
  return (
    <p className="flex h-5 flex-none items-center gap-1.5 px-1 text-label text-t3">
      <GitMark of="GitHub" size={14} />
      <span className="truncate">
        @{login}
        {machine && ` on ${machine}`}
      </span>
    </p>
  );
}
