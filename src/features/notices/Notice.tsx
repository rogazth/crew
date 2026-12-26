import { Toast } from "@base-ui/react/toast";
import { useRef, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import service from "../../assets/things/service.svg";
import { Button } from "../../kit/Button";
import { Icon } from "../../kit/Icon";
import { Mark } from "../../kit/Mark";
import { PictureLight } from "../../kit/PictureLight";
import { sayCut } from "../../kit/sayCut";
import { BotFace } from "../../state/BotFace";
import { closeToast, type ToastLead } from "../../state/toasts";
import type { Held } from "./feed";

/** A press that moved more than this was a swipe that did not get there. */
const STILL = 4;

/** One of them. All of it opens what it is about, but its buttons. */
export function Notice({ toast }: { toast: Toast.Root.ToastObject<Held> }) {
  const { id, title, text, lead, failed, open, action } = toast.data!.said;
  const from = useRef({ x: 0, y: 0 });
  const go = () => {
    closeToast(id);
    open?.();
  };
  const press = (event: MouseEvent) => {
    const { x, y } = from.current;
    if (open && !(event.target as Element).closest("button") && Math.hypot(event.clientX - x, event.clientY - y) <= STILL) go();
  };
  const key = (event: KeyboardEvent) => {
    // It is this one's, and not of the page under it.
    if (event.key === "Escape") event.preventDefault();
    if (open && event.key === "Enter" && event.target === event.currentTarget) go();
  };
  return (
    <Toast.Root
      toast={toast}
      swipeDirection={["left", "right"]}
      className={`notice no-drag rounded-r3 bg-pop text-label shadow-float ${open ? "notice-opens" : ""}`}
      onPointerDown={({ clientX: x, clientY: y }: PointerEvent) => void (from.current = { x, y })}
      onClick={press}
      onKeyDown={key}
    >
      <Toast.Content className="notice-in flex items-center gap-2.5 p-3 [--card:var(--raised)]">
        {lead && (
          // As wide for a face as for a mark, so the words of those over one another line up.
          <span className="grid w-7 flex-none place-items-center">
            <PictureLight light={failed ? "stopped" : null}>
              <Lead lead={lead} />
            </PictureLight>
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Toast.Title render={<span />} className="truncate text-body font-medium text-t1" onPointerEnter={(event) => sayCut(event.currentTarget)}>
            {title}
          </Toast.Title>
          {text && (
            <Toast.Description render={<span />} className="truncate text-t3" onPointerEnter={(event) => sayCut(event.currentTarget)}>
              {text}
            </Toast.Description>
          )}
        </span>
        {action && (
          <Button
            small
            onClick={() => {
              closeToast(id);
              action.run();
            }}
          >
            {action.label}
          </Button>
        )}
      </Toast.Content>
      <Toast.Close aria-label="Dismiss" className="notice-x grid place-items-center rounded-full bg-pop text-t3 shadow-float hover:text-t1">
        <Icon name="x" size={11} />
      </Toast.Close>
    </Toast.Root>
  );
}

function Lead({ lead }: { lead: ToastLead }) {
  if (lead === "service") return <img src={service} width={20} height={20} alt="" draggable={false} />;
  if ("bot" in lead) return <BotFace sessionId={lead.bot} size={28} />;
  return (
    <span className="grid size-5 place-items-center">
      <Mark provider={lead.provider} vivid />
    </span>
  );
}
