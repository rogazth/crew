import { Icon } from "../../kit/Icon";

/** The folder one that was found is in. */
export const InFolder = ({ path }: { path: string }) => (
  <>
    <Icon name="folder" size={13} className="flex-none text-quiet" />
    <span title={path.replaceAll("/", " / ")} className="truncate">
      {path.slice(path.lastIndexOf("/") + 1)}
    </span>
  </>
);
