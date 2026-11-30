import { GlobeIcon } from "lucide-react";
import { memo } from "react";
import { Button } from "../../chrome/kit";
import { hostOf, type AccessRequest } from "../../lib/browser/access";
import { answerAccess } from "./useBrowserAccess";

/**
 * The session's own request to use the person's browser, in its chat where
 * the call that asked waits, drawn as an approval is: the answer beside the
 * question. Answered with a click only.
 */
export const AccessCard = memo(function AccessCard({ request }: { request: AccessRequest }) {
  const host = hostOf(request.url);
  return (
    <div role="group" aria-label="Use your browser" className="crew-card my-2" data-approval-card>
      <div className="flex items-center gap-2.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-warning/15 text-warning">
          <GlobeIcon className="size-4" />
        </span>
        {/* Two lines at most. The site is what the person decides on: the page's title gives way first. */}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">Wants to use your browser</span>
          <span className="flex min-w-0 items-baseline gap-1.5 text-[12.5px] leading-[17px] text-text-muted">
            <span className="max-w-full shrink-0 truncate" title={request.url}>
              {request.tab ? host : `To open ${host}`}
            </span>
            {request.tab && request.title ? (
              <span className="min-w-0 truncate text-placeholder" title={request.title}>
                {request.title}
              </span>
            ) : null}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          <Button className="h-7 px-2.5" onClick={() => void answerAccess(request, false)}>
            Deny
          </Button>
          <Button variant="primary" className="h-7 px-2.5" onClick={() => void answerAccess(request, true)}>
            Allow
          </Button>
        </span>
      </div>
    </div>
  );
});
