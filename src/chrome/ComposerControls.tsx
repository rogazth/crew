import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Menu } from "@base-ui/react/menu";
import { BrainIcon, CheckIcon, ChevronDownIcon, GaugeIcon, LockOpenIcon, SparklesIcon, ZapIcon, type LucideIcon as Icon } from "lucide-react";
import { PANEL, ROW } from "./kit";
import { ModelPicker, ROW_TRIGGER, type Opener, type RowLabel } from "./ModelPicker";
import { pickerKeyDown } from "./promptKeys";
import { useListedModels } from "../hooks/useListedModels";
import { claudeFastShown, claudeFastTitle, useClaudeFastMode } from "../lib/fastMode";
import {
  ACCESSES,
  EFFORT_LABELS,
  autoNoteOf,
  effortsOf,
  fastChoice,
  findModel,
  fitChoice,
  listedModelsVersion,
  selectedEffort,
  setFast,
  tiersOf,
  type Access,
  type AgentChoice,
  type Effort,
  type ProviderId,
} from "../lib/providers";

const ACCESS_ICONS: Record<Access, Icon> = { auto: SparklesIcon, full: LockOpenIcon };

const FIELD =
  "flex h-8 w-full items-center gap-2 rounded-lg bg-canvas px-2.5 text-text ring ring-border outline-none transition-[box-shadow] hover:ring-border-strong focus-visible:ring-[1.5px] focus-visible:ring-focus/50 data-popup-open:ring-[1.5px] data-popup-open:ring-focus/50";

const CHIP =
  "flex h-7 min-w-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] leading-4 text-text ring-1 ring-hairline outline-none transition-colors duration-100 hover:bg-hover focus-visible:ring-focus/50 data-popup-open:bg-hover";

type Props = {
  value: AgentChoice;
  onChange: (next: AgentChoice) => void;
  /** A running session keeps its CLI: only its models are offered. */
  lockProvider?: boolean;
  /** Where the chips' menus can be opened from, for the composer's `/model` and `/effort`. */
  openers?: { model?: Ref<Opener>; effort?: Ref<Opener> };
  /** ⇧Tab in the prompt steps the effort: its chip says so on hover. */
  effortKey?: boolean;
};

/** The composer's model, effort, speed and access chips, the same in Home and in a chat. A chip opens its menu itself: no chevron. */
export function ModelControls({ value, onChange, lockProvider = false, openers, effortKey = false }: Props) {
  useListedModels(value.provider);
  const listedAt = listedModelsVersion();
  const fitted = fitChoice(value);
  const efforts = effortsOf(value.provider, value.model);
  const effort = selectedEffort(value.provider, value.model, fitted.effort);
  const speed = fastChoice(value.provider, value.model);
  // OpenCode drops models. Once its list is in, a chip still naming one that
  // left switches to the catalogue's default instead of keeping a dead id.
  const snapped = useRef("");
  useEffect(() => {
    if (value.provider !== "opencode" || !value.model || fitted.model === value.model) return;
    if (snapped.current === fitted.model) return;
    snapped.current = fitted.model;
    onChange(fitted);
  }, [fitted, listedAt, onChange, value.model, value.provider]);
  return (
    <>
      <ModelPicker
        {...(openers?.model ? { ref: openers.model } : {})}
        trigger="chip"
        compact
        provider={value.provider}
        model={value.provider === "opencode" ? fitted.model : value.model}
        lockProvider={lockProvider}
        onChange={(provider: ProviderId, model) => {
          const next = fitChoice({ ...value, provider, model });
          const same = provider === value.provider && findModel(provider, model)?.id === findModel(value.provider, value.model)?.id;
          onChange(same ? fitChoice({ ...next, model: setFast(provider, next.model, speed.on) }) : next);
        }}
      />
      {efforts.length > 0 && (
        <EffortPicker
          {...(openers?.effort ? { ref: openers.effort } : {})}
          value={effort}
          efforts={efforts}
          stepKey={effortKey && efforts.length > 1}
          onChange={(effort) => onChange(fitChoice({ ...value, effort }))}
        />
      )}
      <SpeedControl value={fitted} onChange={onChange} />
    </>
  );
}

/**
 * Speed control: a one-click toggle when it is on/off (a `-fast` model
 * variant, Claude's fast mode), a menu only when there are several tiers to
 * pick from (Codex). Nothing when the model has neither.
 */
function SpeedControl({ value, onChange }: { value: AgentChoice; onChange: (next: AgentChoice) => void }) {
  const claude = useClaudeFastMode();
  const [open, setOpen] = useState(false);
  const fast = fastChoice(value.provider, value.model);
  const tiers = tiersOf(value.provider, value.model);

  if (value.provider === "claude") {
    if (!claudeFastShown(claude)) return null;
    const on = value.serviceTier === "fast";
    return (
      <FastToggle
        on={on}
        title={claudeFastTitle(claude, on)}
        onClick={() => onChange(fitChoice({ ...value, serviceTier: on ? "" : "fast" }))}
      />
    );
  }

  if (fast.available) {
    return (
      <FastToggle
        on={fast.on}
        title={fast.on ? "Fast on, click for standard" : "Faster variant of this model"}
        onClick={() => onChange(fitChoice({ ...value, model: setFast(value.provider, value.model, !fast.on) }))}
      />
    );
  }

  if (tiers.length > 0) {
    const current = value.serviceTier || "default";
    const label = current === "default" ? "Standard" : (tiers.find((tier) => tier.id === current)?.label ?? "Standard");
    return (
      <Menu.Root modal={false} open={open} onOpenChange={setOpen}>
        <Menu.Trigger aria-label="Speed" title="How quickly this model is served" className={CHIP}>
          <GaugeIcon className="size-3.5 shrink-0 text-icon" />
          <span className="truncate">{label}</span>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner side="top" align="start" sideOffset={4} className="z-50">
            <Menu.Popup className={PANEL} onKeyDown={(event) => pickerKeyDown(event, null, () => setOpen(false))}>
              <div className="px-2 pt-1 pb-1.5 text-[11px] text-text-muted">Speed</div>
              <Menu.RadioGroup value={current} onValueChange={(serviceTier) => onChange(fitChoice({ ...value, serviceTier }))}>
                <Menu.RadioItem value="default" closeOnClick className={ROW}>
                  <span className="min-w-0 flex-1 truncate">Standard</span>
                  <Menu.RadioItemIndicator>
                    <CheckIcon className="size-4 shrink-0" />
                  </Menu.RadioItemIndicator>
                </Menu.RadioItem>
                {tiers.map((tier) => (
                  <Menu.RadioItem key={tier.id} value={tier.id} closeOnClick className={ROW}>
                    <span className="min-w-0 flex-1 truncate">{tier.label}</span>
                    <Menu.RadioItemIndicator>
                      <CheckIcon className="size-4 shrink-0" />
                    </Menu.RadioItemIndicator>
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    );
  }

  return null;
}

function FastToggle({ on, title, onClick }: { on: boolean; title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={title}
      onClick={onClick}
      className={`${CHIP} shrink-0 ${on ? "bg-selected text-text" : ""}`}
    >
      <ZapIcon className={`size-3.5 shrink-0 ${on ? "fill-current" : "text-icon"}`} />
      Fast
    </button>
  );
}

export function EffortPicker({
  ref,
  value,
  efforts,
  stepKey = false,
  onChange,
}: {
  ref?: Ref<Opener>;
  value: Effort | "";
  efforts: Effort[];
  /** ⇧Tab steps through the levels: the hover names it. */
  stepKey?: boolean;
  onChange: (effort: Effort) => void;
}) {
  const [open, setOpen] = useState(false);
  useImperativeHandle(ref, () => ({ open: () => setOpen(true) }));
  return (
    <Menu.Root modal={false} open={open} onOpenChange={setOpen}>
      <Menu.Trigger aria-label="Effort" title={stepKey ? "How hard the model thinks (⇧Tab)" : "How hard the model thinks"} className={CHIP}>
        <BrainIcon className="size-3.5 shrink-0 text-icon" />
        <span className="truncate">{value ? EFFORT_LABELS[value] : "Effort"}</span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="top" align="start" sideOffset={4} className="z-50">
          <Menu.Popup className={PANEL} onKeyDown={(event) => pickerKeyDown(event, null, () => setOpen(false))}>
            <div className="px-2 pt-1 pb-1.5 text-[11px] text-text-muted">Effort</div>
            <Menu.RadioGroup value={value} onValueChange={(next) => onChange(next as Effort)}>
              {efforts.map((id) => (
                <Menu.RadioItem key={id} value={id} closeOnClick className={ROW}>
                  <span className="min-w-0 flex-1 truncate">{EFFORT_LABELS[id]}</span>
                  <Menu.RadioItemIndicator>
                    <CheckIcon className="size-4 shrink-0" />
                  </Menu.RadioItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function AccessPicker({
  ref,
  provider,
  value,
  onChange,
  hint,
  trigger = "chip",
  row,
}: {
  ref?: Ref<Opener>;
  provider: string;
  value: Access;
  onChange: (access: Access) => void;
  /** A line under the list: what ⇧Tab does here. */
  hint?: string;
  /** "chip" is the composer's compact trigger; "field" is the sheet's full-width control. */
  trigger?: "chip" | "field";
  /** The whole row is the trigger instead, labelled as given (ROW_TRIGGER). */
  row?: RowLabel;
}) {
  const [open, setOpen] = useState(false);
  useImperativeHandle(ref, () => ({ open: () => setOpen(true) }));
  const chip = trigger === "chip" && !row;
  // What Auto is here, where the CLI has no auto mode and Crew stands in for one.
  const note = autoNoteOf(provider);
  const describe = (access: (typeof ACCESSES)[number]) => (access.id === "auto" && note ? note : access.description);
  const current = ACCESSES.find((a) => a.id === value) ?? ACCESSES[0]!;
  const Glyph = ACCESS_ICONS[current.id];
  return (
    <Menu.Root modal={false} open={open} onOpenChange={setOpen}>
      {row ? (
        <Menu.Trigger aria-label="Access" title={describe(current)} className={ROW_TRIGGER}>
          <span className="grid size-5 shrink-0 place-items-center text-icon">{row.icon}</span>
          <span className="min-w-0 flex-1 font-medium">{row.label}</span>
          <span data-row-value className="flex min-w-0 items-center gap-1.5 text-text-muted transition-colors group-hover:text-text">
            <span className="truncate">{current.label}</span>
            <ChevronDownIcon className="size-3.5 shrink-0 text-icon" />
          </span>
        </Menu.Trigger>
      ) : chip ? (
        <Menu.Trigger aria-label="Access" title={describe(current)} className={CHIP}>
          <Glyph className="size-3.5 shrink-0 text-icon" />
          <span className="truncate">{current.label}</span>
        </Menu.Trigger>
      ) : (
        <Menu.Trigger aria-label="Access" className={FIELD}>
          <Glyph className="size-4 shrink-0 text-icon" />
          <span className="min-w-0 flex-1 truncate text-left">{current.label}</span>
          <ChevronDownIcon className="size-3.5 shrink-0 text-icon" />
        </Menu.Trigger>
      )}
      <Menu.Portal>
        <Menu.Positioner side={chip ? "top" : "bottom"} align={chip || row ? "end" : "start"} sideOffset={4} className="z-50">
          <Menu.Popup className={`${PANEL} w-76`} onKeyDown={(event) => pickerKeyDown(event, null, () => setOpen(false))}>
            <div className="px-2 pt-1 pb-1.5 text-[11px] text-text-muted">Access</div>
            <Menu.RadioGroup value={value} onValueChange={(next) => onChange(next as Access)}>
              {ACCESSES.map((access) => {
                const Row = ACCESS_ICONS[access.id];
                return (
                  <Menu.RadioItem key={access.id} value={access.id} closeOnClick className={`${ROW} h-auto items-start py-1.5`}>
                    <Row className="mt-0.5 size-4 shrink-0 text-icon" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span>{access.label}</span>
                      <span className="text-[12px] leading-snug whitespace-normal text-text-muted">{describe(access)}</span>
                    </span>
                    <Menu.RadioItemIndicator className="mt-0.5">
                      <CheckIcon className="size-4 shrink-0" />
                    </Menu.RadioItemIndicator>
                  </Menu.RadioItem>
                );
              })}
            </Menu.RadioGroup>
            {hint && <div className="px-2 pt-1.5 pb-1 text-[11px] text-text-muted">{hint}</div>}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
