/** Working: a ring that turns, in the colour of a quiet word. */
export function Spinner({ className = "text-t3" }: { className?: string }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      role="img"
      aria-label="Working"
      className={`flex-none animate-[spin_1.1s_linear_infinite] ${className}`}
    >
      <circle cx="7" cy="7" r="5.4" opacity=".22" />
      <path d="M7 1.6A5.4 5.4 0 0 1 12.4 7" />
    </svg>
  );
}

/** The light on a chat, only for what wants the person or is at work. Blue: it waits for you. Red: it stopped. Both are as large as the ring, so one
 *  over another they share a centre. */
export function Signal({ light }: { light: "asks" | "stopped" | "working" }) {
  if (light === "working") return <Spinner />;
  const asks = light === "asks";
  return (
    <span role="img" aria-label={asks ? "Waiting for you" : "Stopped"} className="grid size-[13px] flex-none place-items-center">
      <span className={`size-[7px] rounded-full ${asks ? "bg-info" : "bg-bad"}`} />
    </span>
  );
}
