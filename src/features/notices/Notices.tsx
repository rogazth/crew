import { Toast } from "@base-ui/react/toast";
import { useEffect, type ComponentProps } from "react";
import { startNews } from "../../state/news";
import { holdToasts, useToasts } from "../../state/toasts";
import { feed, stack, type Held } from "./feed";
import { Notice } from "./Notice";
import "./notices.css";

/** How many of them show at once: the newest, and what peeks behind it. */
const SHOWN = 3;

/** What the window says by itself, at the foot of the middle. It is there before anything is said, so a screen reader hears it. */
export default function Notices() {
  useEffect(() => {
    startNews();
    return feed();
  }, []);
  return (
    // Their time is counted outside (state/toasts.ts): here it would stop as soon as the focus goes into a page of the browser.
    <Toast.Provider toastManager={stack} timeout={0} limit={SHOWN}>
      <div className="win-notices">
        <Toast.Viewport className="notices" render={(props, { expanded }) => <Region {...props} expanded={expanded} />}>
          <All />
        </Toast.Viewport>
      </div>
    </Toast.Provider>
  );
}

/** `expanded`: the pointer is over them, or the focus in them. */
function Region({ expanded, ...rest }: ComponentProps<"div"> & { expanded: boolean }) {
  const apart = useToasts((state) => state.apart);
  useEffect(() => holdToasts(expanded), [expanded]);
  return <div {...rest} data-apart={apart || undefined} />;
}

function All() {
  const { toasts } = Toast.useToastManager<Held>();
  return toasts.map((toast) => <Notice key={toast.id} toast={toast} />);
}
