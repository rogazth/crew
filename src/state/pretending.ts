import { actOut } from "../lib/client/acting";
import { PRETENDS } from "../lib/pretend";

const PHONE = ["phone_status", "phone_on", "phone_connect", "phone_allow"];
const TAILSCALE = ["tailscale_install", "tailscale_connect", "tailscale_allow", "tailscale_cancel"];
const FILES = ["path_move", "path_trash", "path_restore", "list_folder", "path_is_file", "read_text_file", "write_text_file", "read_file_range"];
const LIBRARY = ["library_workspace", "library_folder_create", "library_folder_move", "library_folder_delete", "library_move", "library_delete", "library_keep", "library_undo"];

/** What crewd can't do yet, or that of an older machine, is answered here while the window is developed. */
export function startPretending() {
  if (!PRETENDS) return;
  actOut(PHONE, () => import("./phone.pretend").then(({ act }) => act));
  actOut(TAILSCALE, () => import("./tailscaleSetup.pretend").then(({ act }) => act));
  actOut(FILES, () => import("./pretendFiles.pretend").then(({ act }) => act));
  // It knows of files that only the window has, which the other one reads.
  void import("./pretendLibrary.pretend");
  actOut(LIBRARY, () => import("./pretendLibrary.pretend").then(({ act }) => act));
}
