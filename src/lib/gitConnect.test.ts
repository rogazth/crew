import { describe, expect, it } from "vitest";
import { codeIn, plainOf, whyEnded, whyNotInstalled } from "./gitConnect";

/** As gh 2.108 prints it, on a machine with no clipboard. */
const PRINTED =
  "\x1b]11;?\x1b\\\x1b[6n\r\n\x1b[0;31m!\x1b[0m Failed to copy one-time code to clipboard\r\n  No clipboard utilities available.\r\n\x1b[0;33m!\x1b[0m First copy your one-time code: \x1b[0;1;39mWDJB-MJ7T\x1b[0m\r\n\x1b[0;1;39mOpen this URL\x1b[0m to continue in your web browser: https://github.com/login/device\r\n";

describe("the code", () => {
  it("is read through colours, and is nothing until it is whole", () => {
    expect(codeIn(PRINTED)).toBe("WDJB-MJ7T");
    const whole = PRINTED.indexOf("MJ7T") + 4;
    for (let at = 0; at <= PRINTED.length; at++) expect(codeIn(PRINTED.slice(0, at)), `${at}`).toBe(at < whole ? null : "WDJB-MJ7T");
  });

  it("is read where a narrow terminal cut the line", () => {
    for (let at = 1; at < 9; at++) expect(codeIn(`one-time code: ${"WDJB-MJ7T".slice(0, at)}\r\n${"WDJB-MJ7T".slice(at)}\r\nOpen this URL`)).toBe("WDJB-MJ7T");
  });

  it("is read as other versions say it", () => {
    expect(codeIn("! One-time code (AB12-CD34) copied to clipboard\r\n")).toBe("AB12-CD34");
    expect(codeIn("! First copy your one-time code: AB12-CD34\r\nPress Enter to open github.com in your browser... ")).toBe("AB12-CD34");
  });

  it("is not taken from anything else", () => expect(codeIn("ref ABCD-1234, see https://github.com/ABCD-1234")).toBeNull());
});

it("leaves out what a terminal does instead of showing", () => expect(plainOf("\x1b7\x1b[?25l\x1b]8;;https://a.b\x07ok\x1b]8;;\x07\x1b[2")).toBe("ok"));

it("tells why it gave up", () => {
  const why = (text: string, exit: number | null = 1) => whyEnded(exit, `${PRINTED}${text}\r\n`);
  expect(why("failed to authenticate via web browser: The authorization request was denied. (access_denied)")).toBe("refused");
  expect(why("failed to authenticate via web browser: This 'device_code' has expired. (expired_token)")).toBe("expired");
  expect(why("failed to authenticate via web browser: authentication timed out")).toBe("expired");
  expect(why('Post "https://github.com/login/device/code": proxyconnect tcp: dial tcp 127.0.0.1:9: connect: connection refused')).toBe("offline");
  expect(why("error connecting to github.com\r\ncheck your internet connection or https://githubstatus.com")).toBe("offline");
  expect(why("The value of the GH_TOKEN environment variable is being used for authentication.")).toBe("other");
  expect(why("sh: 1: exec: gh: not found", 127)).toBe("missing");
  expect(why("", null)).toBe("stopped");
  expect([null, 1, 64, 65].map(whyNotInstalled)).toEqual(["stopped", "download", "unable", "offline"]);
});
