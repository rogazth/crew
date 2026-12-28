import { Menu } from "@base-ui/react/menu";
import { Button } from "../../kit/Button";
import { MenuItem, MenuPopup } from "../../kit/Menu";
import type { Scope } from "../../state/workspaceLibrary";
import { nameHere } from "./naming";
import { useChooseFiles } from "./useChooseFiles";

/** What can be put in what is open: files, or a folder, whose name is typed in its place. `look`: `raised` where the main one is over it. */
export function Add({ scope, look = "main" }: { scope: Scope; look?: "main" | "raised" }) {
  const [choose, field] = useChooseFiles(scope);
  return (
    <>
      <Menu.Root modal={false}>
        <Menu.Trigger
          render={
            <Button look={look} icon="plus">
              Add
            </Button>
          }
        />
        <MenuPopup align="end">
          <MenuItem icon="file" onClick={choose}>
            Files
          </MenuItem>
          <MenuItem icon="folder-new" onClick={() => requestAnimationFrame(() => nameHere(scope, "new"))}>
            New folder
          </MenuItem>
        </MenuPopup>
      </Menu.Root>
      {field}
    </>
  );
}
