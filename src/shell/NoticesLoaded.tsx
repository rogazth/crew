import { useEffect } from "react";
import { goToNotices } from "../features/notices/goToNotices";
import Notices from "../features/notices/Notices";
import { useToasts } from "../state/toasts";
import { addCommands, answer } from "./shortcuts";

const GO = "go-to-notices";
const some = () => useToasts.getState().list.length > 0;
addCommands([{ id: GO, keys: "F8", repeat: false, settings: "window", when: some, run: goToNotices }]);

/** The notices, and the key that goes to them. While there is one it is theirs also in a terminal, which takes every key it gets. */
export default function NoticesLoaded() {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key !== "F8" || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !some()) return;
      event.preventDefault();
      event.stopPropagation();
      answer({ id: GO, run: true });
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  }, []);
  return <Notices />;
}
