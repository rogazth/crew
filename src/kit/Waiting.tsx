import { Spinner } from "./Signal";

/** What stands for a page that is on its way: nothing at first, since most come at once. */
export function Waiting() {
  return (
    <div className="grid flex-1 place-items-center pb-[8vh] text-quiet transition-opacity delay-150 duration-150 starting:opacity-0">
      <Spinner className="" />
    </div>
  );
}
