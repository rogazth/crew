// Compiles the page for the phone (scripts/phone-host.mjs) and gives it to it
// only if it comes out whole: its types hold, it builds with the designs and
// nothing acted out (src/lib/pretend.ts), and a browser draws it. If not, the
// phone goes on with the one it has.
//
// scripts/phone-host.mjs runs it by itself when the code changes and rests.
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { actedIn } from "./phone/acted.mjs";
import { codeNow, TYPES_FAILED } from "./phone/code.mjs";
import { dress } from "./phone/dress.mjs";
import { drawn } from "./phone/drawn.mjs";
import { publish, root } from "./publishing.mjs";

const home = process.env.CREW_PHONE_RELEASES || join(homedir(), ".crew-dev/phone");
let from;

await publish({
  home,
  who: "phone:publish",
  whom: "The phone",
  typesFailed: TYPES_FAILED,
  async make({ making, name, build }) {
    // Read before it is compiled: what changes meanwhile is for the next one.
    from = codeNow(root);
    build({ VITE_PRETEND: "designs", CREW_WEB_DAEMON: "" });
    dress(making, name);
    return actedIn(making) ?? (await drawn(making));
  },
});
writeFileSync(join(home, "code"), from);
