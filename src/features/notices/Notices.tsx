import { Toast } from "@base-ui/react/toast";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { startNews } from "../../state/news";
import { holdToasts, useToasts } from "../../state/toasts";
import { keepClear, SHOWN } from "./clear";
import { feed, stack, type Held } from "./feed";
import { Notice } from "./Notice";
import "./notices.css";

/** What the window says by itself, at the foot of the middle. It is there before anything is said, so a screen reader hears it. */
export default function Notices() {
  const layer = useRef<HTMLDivElement>(null);
  const [parts, setParts] = useState(true);
  useEffect(() => keepClear(layer.current!, setParts), []);
  useEffect(() => {
    startNews();
    return feed();
  }, []);
  return (
    // Their time is counted outside (state/toasts.ts): here it would stop as soon as the focus goes into a page of the browser.
    <Toast.Provider toastManager={stack} timeout={0} limit={SHOWN}>
      <div ref={layer} className="win-notices">
        <Toast.Viewport className="notices" render={(props, { expanded }) => <Region {...props} expanded={expanded} parts={parts} />}>
          <All />
        </Toast.Viewport>
      </div>
    </Toast.Provider>
  );
}

/** `expanded`: the pointer is over them, or the focus in them. `parts`: there is room for them to stand apart. */
function Region({ expanded, parts, ...rest }: ComponentProps<"div"> & { expanded: boolean; parts: boolean }) {
  const apart = useToasts((state) => state.apart);
  useEffect(() => holdToasts(expanded), [expanded]);
  return <div {...rest} data-apart={(apart && parts) || undefined} />;
}

function All() {
  const { toasts } = Toast.useToastManager<Held>();
  return toasts.map((toast) => <Notice key={toast.id} toast={toast} />);
}
