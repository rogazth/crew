import bot from "../assets/things/bot.svg";
import browser from "../assets/things/browser.svg";
import chat from "../assets/things/chat.svg";
import laptop from "../assets/things/laptop.svg";
import library from "../assets/things/library.svg";
import routine from "../assets/things/routine.svg";
import server from "../assets/things/server.svg";
import service from "../assets/things/service.svg";
import terminal from "../assets/things/terminal.svg";
import usage from "../assets/things/usage.svg";
import workspace from "../assets/things/workspace.svg";
import { FolderArt } from "./FolderArt";

/** The places by the names they have as places (state/tabs.ts). */
const PICTURES = { bot, browser, chats: chat, laptop, library, routines: routine, server, services: service, terminal, usage, workspace };

export type ThingName = keyof typeof PICTURES | "files";

/** The picture of what the app has, in its colour, each in one box. Files are the folder. */
export function Thing({ name, size }: { name: ThingName; size: number }) {
  if (name !== "files") return <img src={PICTURES[name]} width={size} height={size} alt="" draggable={false} className="block flex-none" />;
  return (
    <span className="grid flex-none place-items-center" style={{ width: size, height: size }}>
      <FolderArt size={size} />
    </span>
  );
}
