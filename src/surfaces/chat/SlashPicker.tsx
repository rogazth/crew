import { BrainIcon, ChevronRightIcon, CpuIcon, GaugeIcon, LockIcon, RotateCwIcon, TerminalIcon, ZapIcon, type LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import type { CommandEntry } from "../../lib/protocol";
import type { SlashRow } from "../../lib/slashCommands";
import { providerName } from "../../lib/usageData";
import { pickerStyle } from "./usePickerAnchor";

type Props = {
  results: SlashRow[];
  active: number;
  onHover: (index: number) => void;
  onPick: (row: SlashRow) => void;
  /** Crew actions that cannot run now, each with why. */
  unavailable?: Readonly<Record<string, string>> | undefined;
  /** Whose skills the closed row holds. */
  provider?: string | undefined;
  /** Where its trigger sits, from the well's left edge. */
  left?: number | null;
};

/** Crew's actions wear the icon of the control they open. */
const ACTION_ICONS: Record<string, LucideIcon> = { model: CpuIcon, effort: BrainIcon, access: LockIcon, fast: GaugeIcon, reload: RotateCwIcon };

/**
 * What kind of entry a row is, quietly: a skill wears the bolt its chip wears
 * in the draft, a provider's command a prompt, and Crew's actions the icon of
 * their control, all in the muted ink of the row's description.
 */
function KindIcon({ entry }: { entry: CommandEntry }) {
  const Glyph = entry.kind === "skill" ? ZapIcon : entry.kind === "command" ? TerminalIcon : ACTION_ICONS[entry.name];
  if (!Glyph) return <span className="size-3.5 shrink-0" />;
  return <Glyph aria-label={entry.kind === "skill" ? "Skill" : undefined} className="size-3.5 shrink-0 text-text-muted" strokeWidth={1.75} />;
}

/** Sits above the well while a `/` is being typed. The keyboard lives in the composer. */
export function SlashPicker({ results, active, onHover, onPick, unavailable, provider, left }: Props) {
  const list = useRef<HTMLDivElement>(null);

  // The arrows walk a list longer than the popover shows.
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const from = provider ? providerName(provider) : null;
  return (
    <div role="listbox" aria-label="Commands" className="crew-popover crew-picker crew-picker-wide" style={pickerStyle(left)}>
      <div ref={list} className="max-h-72 overflow-x-hidden overflow-y-auto">
        {results.map((row, index) => {
          const why = row.kind === "entry" && row.entry.kind === "crew" ? unavailable?.[row.entry.name] : undefined;
          return (
            <button
              key={row.kind === "entry" ? `${row.entry.kind}:${row.entry.name}` : "more"}
              type="button"
              role="option"
              data-index={index}
              aria-selected={index === active}
              aria-disabled={why ? true : undefined}
              onMouseEnter={() => onHover(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPick(row)}
              className={`flex h-8 w-full min-w-0 items-center gap-2 px-2 text-left text-[13px] ${index === active ? "bg-hover" : ""} ${why ? "cursor-default" : ""}`}
            >
              {row.kind === "more" ? (
                <>
                  <span className="size-3.5 shrink-0" />
                  <span className="shrink-0">{from ? `More from ${from}` : "More"}</span>
                  <span className="min-w-0 flex-1 truncate text-text-muted">
                    {from ? `What came with ${from} and its plugins` : "What came with the CLI and its plugins"}
                  </span>
                  <span className="shrink-0 text-[11px] text-text-muted tabular-nums">{row.count}</span>
                  <ChevronRightIcon className="size-3.5 shrink-0 text-text-muted" />
                </>
              ) : (
                <>
                  <KindIcon entry={row.entry} />
                  {/* A long name gives way before the description does, but keeps most of the row. */}
                  <span className={`min-w-0 max-w-[65%] shrink truncate ${why ? "text-text-muted" : ""}`}>/{row.entry.name}</span>
                  {row.entry.argumentHint && <span className="min-w-0 max-w-[30%] shrink truncate text-text-muted">{row.entry.argumentHint}</span>}
                  <span className="min-w-0 flex-1 truncate text-text-muted">{why ?? row.entry.description}</span>
                </>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
