// The way between the window and its own crewd, as a bad network makes it: slow, frozen without a word, dropped, or refused.
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import type { DaemonInfo } from "../src/lib/host.ts";
import type { Crew } from "./harness.ts";

export type BadLink = {
  /** Every byte takes this long, each way. */
  slow: (ms: number) => void;
  /** Nothing goes through, and nobody is told. What was on its way is lost, as the connections it was on. */
  freeze: () => void;
  /** Ends every connection there is. `back`: whether another can be made. */
  drop: (back?: boolean) => void;
  /** A connection can be made again. */
  mend: () => void;
  close: () => void;
};

/** Puts it there, and loads the window again through it. */
export async function badLink(crew: Crew): Promise<BadLink> {
  const info = (await crew.window.evaluate(() => window.crewHost!.daemonInfo())) as DaemonInfo;
  const to = Number(new URL(info.url).port);
  let [delay, frozen, refused] = [0, false, false];
  const open = new Set<Socket>();
  const pipe = (from: Socket, into: Socket) => {
    let lost = false;
    // Each timer lets through what has waited longest, so bytes keep their order, also when the delay changes.
    const waiting: Buffer[] = [];
    open.add(from);
    from.on("data", (bytes) => {
      lost ||= frozen;
      if (lost) return;
      waiting.push(bytes);
      const send = () => void (into.destroyed || into.write(waiting.shift()!));
      if (delay > 0 || waiting.length > 1) setTimeout(send, delay);
      else send();
    });
    from.on("error", () => {});
    from.on("close", () => {
      open.delete(from);
      into.destroy();
    });
  };
  const server = createServer((near) => {
    if (refused || frozen) return void near.destroy();
    const far = connect(to, "127.0.0.1");
    pipe(near, far);
    pipe(far, near);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const mine = { ...info, url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}` };
  await crew.app.evaluate(({ ipcMain }, mine) => {
    ipcMain.removeHandler("daemon-info");
    ipcMain.handle("daemon-info", () => mine);
  }, mine);
  await crew.reload();
  const drop = (back = true) => {
    refused = !back;
    for (const socket of open) socket.destroy();
  };
  return {
    slow: (ms) => (delay = ms),
    freeze: () => (frozen = true),
    drop,
    mend: () => (frozen = refused = false),
    close: () => {
      drop(false);
      server.close();
    },
  };
}
