import { connect } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";
import { readCapture } from "./capture.ts";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { speed: { type: "string", default: "1" }, port: { type: "string", default: "11470" }, host: { type: "string", default: "127.0.0.1" } } });
if (positionals.length !== 2) { console.error("usage: npm run replay -- <capture.cap> <keys.txt> [--speed 4]"); process.exit(1); }
const { keys, packets } = readCapture(positionals[0]!, positionals[1]!), speed = Number(values.speed);
const socket = connect(Number(values.port), values.host);
await new Promise((ok, no) => socket.once("connect", ok).once("error", no));
socket.on("error", (e) => { console.error(`server: ${e.message}`); process.exit(1); }).on("close", () => process.exit(0));
for (const k of keys) socket.write(k);
const from = performance.now(), first = packets[0]!.at;
for (const p of packets) {
  const late = (p.at - first) / speed - (performance.now() - from);
  if (late > 5) await wait(late);
  if (!socket.write(p.bytes)) await new Promise((ok) => socket.once("drain", ok));
}
socket.end();
