import { Icon } from "../../kit/Icon";
import { useUpdate } from "../../state/update";
import { RestartToUpdate } from "./RestartToUpdate";

/** At the foot of the sidebar, once a new version is here and only a restart is left. */
export function UpdateNotice() {
  const isReady = useUpdate(({ now }) => now?.phase === "ready" || now?.phase === "restarting");
  if (!isReady) return null;
  return (
    <div className="flex h-[30px] min-w-0 items-center gap-2 pl-1.5 text-label text-t2">
      <span className="grid w-4 flex-none place-items-center">
        <Icon name="download" size={15} />
      </span>
      <span role="status" className="min-w-0 flex-1 truncate">
        Update ready
      </span>
      <RestartToUpdate look="quiet" className="px-1.5!">
        Restart
      </RestartToUpdate>
    </div>
  );
}
