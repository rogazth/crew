// Carries the page's socket to a crewd. The page has no token: this end says
// it, and drops the words the page opens with in its place.
import { randomBytes } from "node:crypto";
import { connect } from "node:net";

/** The page asks something every five seconds while it runs. A phone that went away without a word is let go. */
const QUIET_MS = 90_000;
const DIAL_MS = 6_000;
const HEAD_MAX = 16 * 1024;
/** What the page opens with is `{"auth":"…"}`. */
const FIRST_MAX = 4096;

/** `where`: reads `{ url, token }` for this dial, as a crewd that starts again can have others. */
export async function carry(request, socket, early, where) {
  socket.on("error", () => socket.destroy());
  let target, token;
  try {
    const said = await where();
    target = new URL(said.url);
    token = said.token;
  } catch {
    return refuse(socket, 503);
  }
  if (socket.destroyed) return;
  const key = request.headers["sec-websocket-key"];
  if (!key) return refuse(socket, 400);

  const upstream = connect({ host: target.hostname.replace(/^\[|\]$/g, ""), port: Number(target.port), noDelay: true });
  const dial = setTimeout(() => upstream.destroy(), DIAL_MS);
  let joined = false;
  upstream.on("error", () => upstream.destroy());
  upstream.once("close", () => {
    clearTimeout(dial);
    // What crewd said last is on its way still.
    if (joined) socket.end(() => socket.destroy());
    else refuse(socket, 502);
  });
  // A socket has no half left: whoever ends takes the other along.
  for (const over of ["end", "close"]) socket.once(over, () => upstream.destroy());
  upstream.once("end", () => upstream.destroy());
  upstream.once("connect", () => {
    // No extensions: crewd has none, and the first words are read here.
    upstream.write([`GET ${target.pathname} HTTP/1.1`, `Host: ${target.host}`, "Upgrade: websocket", "Connection: Upgrade", `Sec-WebSocket-Key: ${key}`, "Sec-WebSocket-Version: 13", "", ""].join("\r\n"));
  });

  let head = Buffer.alloc(0);
  const onHead = (chunk) => {
    head = Buffer.concat([head, chunk]);
    const end = head.indexOf("\r\n\r\n");
    if (end < 0) return head.length > HEAD_MAX && upstream.destroy();
    upstream.off("data", onHead);
    upstream.pause();
    if (!/^HTTP\/1\.1 101 /.test(head.toString("latin1", 0, 32))) return upstream.destroy();
    clearTimeout(dial);
    joined = true;
    socket.setNoDelay?.(true);
    socket.setTimeout?.(QUIET_MS, () => socket.destroy());
    socket.write(head.subarray(0, end + 4));
    upstream.write(textFrame(JSON.stringify({ auth: token })));
    const rest = head.subarray(end + 4);
    if (rest.length > 0) socket.write(rest);
    upstream.pipe(socket);
    afterFirst(socket, early, upstream);
  };
  upstream.on("data", onHead);
}

/** Hands on all but the first frame. */
function afterFirst(socket, early, upstream) {
  let held = early;
  const read = (chunk) => {
    held = Buffer.concat([held, chunk]);
    const length = firstLength(held);
    if (length === null) return;
    if (length < 0) return socket.destroy();
    socket.off("data", read);
    const rest = held.subarray(length);
    if (rest.length > 0) upstream.write(rest);
    socket.pipe(upstream);
  };
  socket.on("data", read);
  read(Buffer.alloc(0));
}

/** How long the frame at the start is; null until all of it is here, and -1 for one that is not the page's first words. */
export function firstLength(bytes) {
  if (bytes.length < 2) return null;
  // One whole text frame, masked as a browser's are.
  if (bytes[0] !== 0x81 || !(bytes[1] & 0x80)) return -1;
  const short = bytes[1] & 0x7f;
  if (short === 127) return -1;
  if (short === 126 && bytes.length < 4) return null;
  const size = short === 126 ? bytes.readUInt16BE(2) : short;
  if (size > FIRST_MAX) return -1;
  const total = (short === 126 ? 4 : 2) + 4 + size;
  return bytes.length < total ? null : total;
}

function textFrame(text) {
  const body = Buffer.from(text);
  const mask = randomBytes(4);
  const head = body.length < 126 ? Buffer.from([0x81, 0x80 | body.length]) : Buffer.from([0x81, 0x80 | 126, body.length >> 8, body.length & 0xff]);
  return Buffer.concat([head, mask, body.map((byte, at) => byte ^ mask[at % 4])]);
}

const REASONS = { 400: "Bad Request", 403: "Forbidden", 404: "Not Found", 502: "Bad Gateway", 503: "Service Unavailable" };
export function refuse(socket, status) {
  if (socket.destroyed) return;
  socket.end(`HTTP/1.1 ${status} ${REASONS[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}
