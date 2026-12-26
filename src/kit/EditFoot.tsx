import { useEffect, useRef, type ReactNode } from "react";

type EditFootProps = {
  /** While the form goes on below the window, it stays at the window's end. */
  stays: boolean;
  /** Why it could not be saved, or what saving it left to do. */
  problem: string | undefined;
  notice: string | null;
  /** Something is being asked from here: it has to be in sight. */
  asking: boolean;
  children: ReactNode;
};

/** The end of a form, where it is saved. While it stays at the window's end it is over the fields, and a little past their sides, for the
 *  light around one. */
export function EditFoot({ stays, problem, notice, asking, children }: EditFootProps) {
  const foot = useRef<HTMLDivElement>(null);
  const said = problem ?? notice;
  // Below the window it is never; the person may have gone past it, down to what is under the form.
  useEffect(() => {
    const at = foot.current!;
    const view = at.closest("[role=region]");
    if ((asking || problem) && view && at.getBoundingClientRect().top < view.getBoundingClientRect().top) at.scrollIntoView({ block: "center" });
  }, [asking, problem]);
  return (
    <div
      ref={foot}
      data-foot={stays ? "" : undefined}
      className="pointer-events-none -mx-1.5 px-1.5 pt-4 data-foot:sticky data-foot:bottom-0 data-foot:z-1 data-foot:-mb-4 data-foot:bg-linear-to-b data-foot:from-transparent data-foot:to-(--surface) data-foot:to-[20px] data-foot:pb-4"
    >
      {/* What is said is beside the buttons, or under them where there is little room: they stay where they were pressed. */}
      <div className="pointer-events-auto flex flex-wrap-reverse items-end justify-end gap-x-4">
        {said && (
          <p role={problem ? "alert" : "status"} className={`min-w-0 flex-[1_1_220px] py-2 text-label wrap-anywhere select-text ${problem ? "text-bad" : "text-t2"}`}>
            {said}
          </p>
        )}
        <div className="flex flex-none gap-2">{children}</div>
      </div>
    </div>
  );
}
