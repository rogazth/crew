import type { MachineSample } from "../lib/machineUse";
import { LOCAL } from "../lib/client/registry";
import { DEFAULT_PORT, INSTALL_JOB, type RemoteEnv, type Tailnet, type TailscaleDevice } from "../lib/remotes";
import type { MachineNow } from "./machineList";
import { useMachineUse } from "./machineUse";
import { useMachineWork } from "./machineWork";
import { showPhone } from "./phone.pretend";
import { useLooks, type Look } from "./looks";

/** Acted out: the ways the person's machines and their Tailscale could be. None of them is there, and nothing real hears of it. */
const other = (id: string, os: string, where: string, off = false): MachineNow => ({
  id: `looked:${id}`,
  name: id,
  local: false,
  standing: off ? "off" : "on",
  how: off ? "Off, last seen 2 hours ago" : "On",
  line: off ? "Off, last seen 2 hours ago" : "On, version 0.13.1",
  version: "0.13.1",
  newer: null,
  where,
  os,
  error: null,
});
const studio = (off = false) => other("studio", "Ubuntu 26.04", "100.64.0.7", off);
const attic = other("attic", "Debian 13", "100.64.0.9");

const device = (host: string, os: string, at: number, reason: string | null, more: Partial<TailscaleDevice> = {}): TailscaleDevice => ({ host, dns: `${host}.tail1a2b.ts.net`, ip: `100.64.0.${at}`, os, online: reason !== "Off", self: false, relay: false, reason, ...more });
const net = (devices: TailscaleDevice[]): Tailnet => ({ state: "running", account: "ana@example.com", message: null, devices: [device("this-mac", "macOS", 2, "This Mac", { self: true }), ...devices] });
const FOUND = [device("garage", "linux", 11, null), device("build-box", "linux", 12, null), device("old-tower", "linux", 13, "Off"), device("anas-iphone", "iOS", 20, "iOS isn’t supported")];
const PIXEL = device("pixel-9", "android", 21, "Android isn’t supported");
const LOFT = device("loft", "linux", 22, null);

const THREE = [studio(), attic];
const LOOKS: Record<Exclude<Look, "real">, { others: MachineNow[]; central?: string; tailnet: Tailnet | null }> = {
  three: { others: THREE, tailnet: net(FOUND) },
  ready: { others: THREE, tailnet: net(FOUND) },
  phones: { others: THREE, tailnet: net([...FOUND, PIXEL]) },
  https: { others: THREE, tailnet: net(FOUND) },
  alone: { others: [], tailnet: net([]) },
  looking: { others: [], tailnet: null },
  missing: { others: [], tailnet: { state: "missing", account: null, message: "Tailscale is not installed", devices: [] } },
  // It was on, with a phone: signed out, nobody gets in.
  signedOut: { others: [], tailnet: { state: "stopped", account: null, message: "Tailscale is signed out", devices: [] } },
  centralOff: { others: [studio(true), attic], central: "looked:studio", tailnet: net(FOUND) },
  unfinished: { others: THREE, tailnet: net(FOUND) },
};

/** Half an hour of readings, each machine its own. */
function samplesOf(id: string): MachineSample[] {
  const seed = [...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0);
  const memTotal = 32 * 1024 ** 3;
  return Array.from({ length: 60 }, (_, at) => {
    const wave = (Math.sin((at + seed) / 6) + Math.sin((at + seed) / 2.3) / 2 + 1.5) / 3;
    return { at: Date.now() - (59 - at) * 30_000, cpuPercent: 8 + wave * (seed % 40), memUsed: memTotal * (0.3 + (seed % 30) / 100 + wave * 0.05), memTotal };
  });
}

function show(look: Look) {
  const next = look === "real" ? null : LOOKS[look];
  useLooks.setState({ look, seen: next && { others: next.others, central: next.central ?? LOCAL, tailnet: next.tailnet } });
  for (const { id, standing } of next?.others ?? []) if (standing === "on") useMachineUse.setState(({ of }) => ({ of: { ...of, [id]: { samples: samplesOf(id), load: { now: 1.4, cpus: 8 } } } }));
  showPhone(look);
}

const later = (ms: number) => new Promise((next) => setTimeout(next, ms));
const change = (id: string, to: (machine: MachineNow) => MachineNow[]) =>
  useLooks.setState(({ seen }) => ({ seen: seen && { ...seen, others: seen.others.flatMap((one) => (one.id === id ? to(one) : [one])) } }));

export const begin = () =>
  useLooks.setState({
    acts: {
      show,
      async machine(id, work) {
        if (typeof work === "object") return change(id, (one) => [{ ...one, name: work.name }]), true;
        if (work !== "remove") useMachineWork.setState(({ doing }) => ({ doing: { ...doing, [id]: work } }));
        await later(1600);
        if (work === "remove") return change(id, () => []), true;
        useMachineWork.setState(({ doing }) => ({ doing: Object.fromEntries(Object.entries(doing).filter(([one]) => one !== id)) }));
        return true;
      },
      async install({ name, ip, os }, say) {
        for (const id of ["reach", "ssh", "existing", "upload", "service", "pair", "clis"] as const) {
          const step = { id, job: INSTALL_JOB };
          say({ ...step, state: "running" });
          await later(450);
          if (id === "upload")
            for (let part = 1; part < 12; part++) {
              say({ ...step, state: "running", received: part * 1_600_000, total: 19_200_000 });
              await later(130);
            }
          say({ ...step, state: "done", ...(id === "clis" && { detail: "claude, codex" }) });
        }
        const made = other(name, os, ip);
        useLooks.setState(({ seen }) => ({ seen: seen && { ...seen, others: [...seen.others, made], tailnet: seen.tailnet && { ...seen.tailnet, devices: seen.tailnet.devices.filter((one) => one.ip !== ip) } } }));
        useMachineUse.setState(({ of }) => ({ of: { ...of, [made.id]: { samples: samplesOf(made.id), load: { now: 0.4, cpus: 8 } } } }));
        return { id: made.id, name, host: ip, port: DEFAULT_PORT, user: "", ssh: ip, token: "" } as RemoteEnv;
      },
      join: () => void setTimeout(() => {
          const { look } = useLooks.getState();
          if (look === "missing") show("three");
          else if (look === "signedOut") show("ready");
        }, 2500),
      more(machine) {
        const { look } = useLooks.getState();
        setTimeout(() => {
          const { seen, look: now } = useLooks.getState();
          const devices = seen?.tailnet?.devices ?? [];
          const next = (machine ? [LOFT] : [PIXEL, LOFT]).find(({ ip }) => !devices.some((one) => one.ip === ip));
          if (now === look && seen?.tailnet && next) useLooks.setState({ seen: { ...seen, tailnet: { ...seen.tailnet, devices: [...devices, next] } } });
        }, 2500);
      },
    },
  });
