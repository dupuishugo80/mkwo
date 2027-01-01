import { randomBytes, randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { kartOf, kartStates, moveKart } from "./decode.ts";
import { readBits, writeBits } from "./courses.ts";
import { Gate } from "./gate.ts";
import { constantId, hex, sessionNumber, u16, u64, zeros } from "./link.ts";
import { readObjects, writeObjects, type ObjectState } from "./objects.ts";
import { decrypt, encrypt, sessionKey, splitMessages, type Outgoing } from "./pia.ts";
import { ReliableStream } from "./reliable.ts";
import { asGuest } from "./players.ts";
import { readRoster, writeRoster } from "./roster.ts";

// A player without a game: node src/bot.ts [address] [port]. It joins a room and plays the guest of the
// recording (data/host/duo-sans-ia.jsonl), one passage at a time, each when the host calls for it.
// BOT_QUIT=40: leaves 40 s after it came. BOT_DEBUG=1: also prints the room's own messages. BOT_IDLE=1: never chooses its character. BOT_NOVOTE=1: never votes. BOT_LEAVE=12: leaves 12 s into the first race, without a word with BOT_VANISH=1; BOT_LEAVE_RACE=2: into the second. BOT_FINISH: the race it drives, in seconds.
const GAME_PORT = 0x3039;
let ME = 0;
const NAME = `MkwoRobot${process.env.BOT_NAME ?? 1}`;
const STREAMS: [number, number][] = [[8, 100], [8, 101], [11, 100]];
// The recorded guest's character and vehicle. BOT_LOOK=cc41626f0c5d9a7b1815: others, as many bytes.
const LOOK = "0c7a98a90e5d9a7b1815";
const VOTE_DELAY_MS = 5000, FINISH_AFTER_S = Number(process.env.BOT_FINISH ?? 254);

interface Line { t: number; host: number; protocol: number; port: number; data: string }
interface Peer {
  ip: number; variableId: number; index: number; name: string; streams: ReliableStream[]; opened: Set<ReliableStream>; heard: Set<ReliableStream>;
  counters: Map<ReliableStream, number>; waiting: Map<ReliableStream, Buffer[]>;
}
interface Passage { lines: Line[]; from: number; startedAt: number }

const dir = new URL("../data/host/", import.meta.url);
const file = (n: string) => readFileSync(new URL(n, dir));
const recording: Line[] = file("duo-sans-ia.jsonl").toString().trim().split("\n").map((l) => JSON.parse(l));
const joined = recording.find((l) => l.protocol === 1 && l.host)!.t;
const recordedClock = JSON.parse(file("session.jsonl").toString().split("\n", 1)[0]!).clock - joined;
const mine = recording.filter((l) => !l.host);
const opening = mine.find((l) => l.protocol === 8 && l.data.startsWith("02"))!.data;
const askToJoin = mine.find((l) => l.protocol === 1 && l.data.startsWith("00"))!.data;

const t0 = Date.now();
const log = (s: string) => console.log(((Date.now() - t0) / 1000).toFixed(3), s);
const { sha256, runtime, gameVersion } = JSON.parse(file("build.json").toString());
const program = process.env.MKW_GATE ?? new URL(`../gate/gate${process.platform === "win32" ? ".exe" : ""}`, import.meta.url).pathname.replace(/^\/(\w:)/, "$1");
const gate = new Gate(program, 0, { MKW_MAIN_SHA256: sha256, MKW_RUNTIME: runtime, MKW_GAME_VERSION: String(gameVersion) }, "join");

const nonce = randomBytes(8), id = randomInt(1, 0xffff);
let key: Buffer, session: Buffer, ip = 0, hostId = 0, clockOffset = 0n, sequence = 0, lastKart: Line | undefined, kartAt = 0;
let me = zeros(8);
const peers = new Map<number, Peer>(), passages: Passage[] = [];
const micros = () => process.hrtime.bigint() / 1000n;
const prefix = (from: number) => { const b = zeros(4); b.writeUInt32BE((from ^ session.readUInt32BE(4)) >>> 0); return b; };

function send(to: number, messages: Outgoing[], receiver?: number) {
  nonce.writeBigUInt64BE(BigInt.asUintN(64, nonce.readBigUInt64BE() + 1n));
  const connected = receiver !== undefined;
  gate.send(GAME_PORT, to, GAME_PORT, encrypt(messages, key, prefix(ip), nonce,
    { destination: connected ? 1 : 0, source: id, sequence: connected ? ++sequence & 0xffff : 0, receivers: connected ? [receiver] : [] }));
}

function push(peer: Peer, stream: ReliableStream, data: Buffer) {
  if (!peer.opened.has(stream) && stream.protocol === 8) { peer.waiting.set(stream, [...(peer.waiting.get(stream) ?? []), data]); return; }
  if (stream.protocol === 8 && data[0] === 0) {
    const n = peer.counters.get(stream) ?? 0;
    peer.counters.set(stream, n + 1);
    data = Buffer.from(data);
    data.writeUInt16BE(n, 1), data.writeUInt16BE(n, 3);
  }
  stream.push(data);
}

function open(peer: Peer, stream: ReliableStream, type: number) {
  const b = hex(opening);
  b[0] = type;
  constantId(peer.ip).copy(b, 10);
  b.writeUInt16BE(peer.variableId, 18), b.fill(0, 20, 36);
  [id, ...[...peers.values()].map((p) => p.variableId)].sort((x, y) => y - x).forEach((v, i) => b.writeUInt16BE(v, 20 + 2 * i));
  stream.push(b);
}

const tell = (protocol: number, port: number, data: Buffer) => {
  for (const p of peers.values()) push(p, p.streams.find((s) => s.protocol === protocol && s.port === port)!, data);
};
const announce = (objects: ObjectState[], to?: Peer) => {
  for (const p of to ? [to] : peers.values()) push(p, p.streams.find((s) => s.port === 101)!, writeObjects(0, objects));
};

function play(from: number, to: number) {
  log(`plays ${from} to ${to}`);
  passages.push({ from, startedAt: performance.now(), lines: mine.filter((l) => l.t >= from && l.t < to && (l.protocol === 5 ? l.port === 101 : l.protocol === 8 || l.protocol === 11)) });
}

// The messages that carry their sender: its number plus one, or its bit among the players.
function signed(b: Buffer): Buffer {
  const text = b.toString("hex", 9);
  if (/^5c1b0000(d249a2be|17271ccb)/.test(text)) writeBits(b, 17 * 8 + 35, 4, ME + 1);
  if (/^(5c1b0000ec10934a|581b0000e9d5e7d7)/.test(text)) writeBits(b, 21 * 8 + 3, 5, 1 << ME);
  return b;
}

// What the recorded guest, number 1, says of itself, as we would.
function own(protocol: number, port: number, b: Buffer): Buffer {
  if (protocol === 11) {
    b[0] = b[0]! + 2 * (ME - 1);
    const look = b.indexOf(hex(LOOK));
    if (look > 0 && process.env.BOT_LOOK) hex(process.env.BOT_LOOK).copy(b, look);
  }
  else if (port === 100) hex(asGuest(b.toString("hex", 9), ME)).copy(b, 9), b[9] === 101 && !b[10] && (b[9] = 100 + ME), signed(b);
  return b;
}
const ownObject = (o: ObjectState) => [101, 1001, 1101].includes(o.id) ? { ...o, id: o.id - 1 + ME } : o;

// The recorded kart is on the recording's course, so ours is a copy of the first other guest's, beside it. BOT_ASTRAY=1: as recorded.
function copyKart(p: Peer, data: Buffer) {
  const batch = data[0]! & 1, from = batch ? 29 : 17;
  if (process.env.BOT_ASTRAY || p.index !== Math.min(...[...peers.values()].map((x) => x.index).filter(Boolean)) || readBits(data, from - 16, 16) !== 1000 + p.index) return;
  const length = (batch ? 12 + readBits(data, 1, 11) : data.length * 8) - from, copy = Buffer.alloc(Math.ceil((17 + length) / 8));
  writeBits(copy, 1, 16, 1000 + ME);
  for (let i = 0; i < length; i++) writeBits(copy, 17 + i, 1, readBits(data, from + i, 1));
  const m = { protocol: 5, port: 101, data: copy }, kart = kartStates(m)[0];
  if (!kart) return;
  moveKart(m, 1000 + ME, [kart.x + 3, kart.y, kart.z]);
  kartAt = performance.now();
  for (const x of peers.values()) send(x.ip, [m], x.variableId);
}

function sendKart(line: Line) {
  const b = hex(line.data), clock = Number((micros() + clockOffset) / 1000n), start = b[0]! & 1 ? 252 : 240, want = Math.round((recordedClock + line.t) * 1000);
  lastKart = line, kartAt = performance.now();
  if (readBits(b, start - 239, 16) === 1001) writeBits(b, start - 239, 16, 1000 + ME);
  const at = [start, start + 1].find((p) => ((want - readBits(b, p, 17)) % 100000 + 100000) % 100000 < 600);
  if (at !== undefined) writeBits(b, at, 17, (((readBits(b, at, 17) + clock - want) % 100000) + 100000) % 100000);
  const m = { protocol: 5, port: 101, data: b };
  for (const p of peers.values()) send(p.ip, [m], p.variableId);
}

function tick() {
  const now = performance.now();
  for (const p of [...passages]) {
    while (p.lines.length && (p.lines[0]!.t - p.from) * 1000 <= now - p.startedAt) {
      const line = p.lines.shift()!, data = hex(line.data);
      if (line.protocol === 5) { if (now - kartAt > 300) sendKart(line); continue; }
      if (line.protocol === 8 && data[0] !== 0) continue;
      if (line.port === 101) {
        const news = readObjects(data).filter((o) => o.state !== 2).map(ownObject);
        if (news.length) announce(news);
      } else if (!/d249a2be|17271ccb/.test(line.data)) tell(line.protocol, line.port, own(line.protocol, line.port, data));
    }
    if (!p.lines.length) passages.splice(passages.indexOf(p), 1);
  }
  if (lastKart && now - kartAt > 300) sendKart(lastKart);
  for (const p of peers.values()) {
    const out = p.streams.flatMap((s) => s.due(now));
    for (const m of out) send(p.ip, [m], p.variableId);
  }
}

function players(b: Buffer) {
  const count = b[17]!, versions = b.subarray(1, 3), current = b.subarray(19, 21), listed = new Set<number>();
  for (let i = 0, at = 27; i < count; i++) { if (b.readUInt16BE(at + 8) === id) ME = b[at + 16]!; at += 78 + b[at + 76]!; }
  for (let i = 0, at = 27; i < count; i++) {
    const variableId = b.readUInt16BE(at + 8), address = b.readUInt32BE(at + 10), index = b[at + 16]!, length = b[at + 76]!;
    log(`  ${index} "${b.subarray(at + 78, at + 78 + length)}" ${variableId.toString(16)}`);
    at += 78 + length;
    if (variableId === id) continue;
    listed.add(address);
    if (peers.has(address)) continue;
    const peer: Peer = { ip: address, variableId, index, name: b.toString("latin1", at - length, at), opened: new Set(), heard: new Set(), counters: new Map(), waiting: new Map(), streams: STREAMS.map(([protocol, port]) => new ReliableStream(protocol, port, ME, index)) };
    peers.set(address, peer);
    for (const s of peer.streams) if (s.protocol === 8) open(peer, s, 2);
    if (index) announce([{ id: 100 + index, state: 1 }, { id: 1000 + index, state: 1 }], peer);
  }
  for (const [address, gone] of peers) if (!listed.has(address)) peers.delete(address), reports.set(gone.variableId, report(address, gone));
  for (const p of peers.values()) if (!p.index) send(p.ip, [{ protocol: 1, port: 0, data: Buffer.concat([hex("06"), me, hex("0000"), versions, current]) }], hostId);
}

// What a guest repeats to the host, every half second, once a player has gone.
const reports = new Map<number, Buffer>();
function report(address: number, gone: Peer) {
  const name = Buffer.from(gone.name);
  return Buffer.concat([hex("07"), me, hex("00010100000b01"), u16(1 << gone.index), constantId(address), u16(gone.variableId), Buffer.from([0, gone.index]), hex("ffff020101"), zeros(51), Buffer.from([name.length, 1]), name]);
}
setInterval(() => {
  for (const p of peers.values()) if (!p.index) for (const data of reports.values()) send(p.ip, [{ protocol: 1, port: 0, data }], p.variableId);
}, 500);

let race = 0;
function heed(text: string, m: Buffer) {
  if (text.includes("5c1b000086fd1a97")) play(48.57, 50.3);
  if (text.includes("5c1b000085f2a592") && !process.env.BOT_NOVOTE) {
    const course = readBits(m, 17 * 8 + 37, 32);
    setTimeout(() => {
      const vote = hex(mine.find((l) => l.data.includes("5c1b0000d249a2be"))!.data);
      writeBits(vote, 17 * 8 + 47, 32, course);
      tell(8, 100, signed(vote));
    }, VOTE_DELAY_MS);
  }
  if (text.includes("5c1b000017271ccb")) { tell(8, 100, signed(Buffer.from(m))); }
  if (text.includes("5c1b0000e09e1925")) play(96.85, 97.1);
  if (process.env.BOT_LEAVE === "vote" && text.includes("5c1b000085f2a592")) setTimeout(() => gate.close(), 3000);
  if (process.env.BOT_LEAVE === "load" && text.includes("581b0000e9d5e7d7")) return gate.close();
  if (text.includes("581b0000e9d5e7d7")) play(102.4, 107.25);
  if (text.includes("a51f00001f3d4be7")) {
    const mark = ++race, leaves = Number(process.env.BOT_LEAVE) > 0 && race === Number(process.env.BOT_LEAVE_RACE ?? 1), finish = leaves ? Infinity : FINISH_AFTER_S;
    play(107.34, Math.min(361, 107.34 + finish));
    if (leaves) setTimeout(() => process.env.BOT_VANISH ? gate.vanish() : gate.close(), Number(process.env.BOT_LEAVE) * 1000);
    if (!leaves) setTimeout(() => { if (mark === race) play(361, 424); }, finish * 1000);
  }
}

function message(p: Peer | undefined, from: number, protocol: number, port: number, b: Buffer) {
  if (protocol === 0 && b[1] === 0x11) {
    if (from !== (ip & ~0xff | 1) >>> 0) return;
    hostId = b.readUInt16BE(8);
    send(from, [{ protocol: 0, port: 0, data: Buffer.concat([hex("0112"), zeros(2), b.subarray(4, 8)]) }]);
    if (!peers.size) {
      const ask = hex(askToJoin), hostAt = ask.indexOf(hex("010106"), 40) - 10;
      randomBytes(4).copy(ask, 21), me.copy(ask, 25), ask.writeUInt16BE(id, 33);
      constantId(from).copy(ask, hostAt), ask.writeUInt16BE(hostId, hostAt + 8), ask.writeUInt32BE(ip, hostAt + 13);
      ask.write(NAME, ask.length - 10);
      send(from, [{ protocol: 1, port: 0, data: ask }]);
    }
  }
  if (process.env.BOT_DEBUG && (protocol < 2 || protocol === 5 && port === 100)) {
    const line = `${from & 0xff} ${protocol}:${port} ${b.toString("hex").replace(/(00){20,}$/, "..")}`;
    if (!said.has(line)) said.add(line), log(`# ${line}`);
  } else if (protocol === 1 && b[0] !== 6) log(`< 1:0 ${b.toString("hex").slice(0, 80)}`);
  if (protocol === 1 && b[0] === 5) players(b);
  if (protocol === 3 && p) {
    if (!p.index && b[0] === 0) clockOffset = b.readBigUInt64BE(9) - micros();
    if (b[0] === 0) send(from, [{ protocol: 3, port: 0, data: Buffer.concat([hex("01"), b.subarray(1, 9), u64(micros() + clockOffset), zeros(1), u16(p.variableId), u16(hostId)]) }], p.variableId);
  }
  if (protocol === 5 && port === 101 && p?.index) copyKart(p, b);
  if (protocol === 5 && port === 100 && p) {
    const r = readRoster(b);
    if (r.members.includes(id) && r.members.length === peers.size + 1) {
      if (!settled) settled = true, play(2.25, 6), process.env.BOT_IDLE || setTimeout(() => play(36.2, 41.1), 4000);
      for (const x of peers.values()) send(x.ip, [{ protocol: 5, port: 100, data: writeRoster({ ...r, open: false }) }], x.variableId);
    } else send(from, [{ protocol: 5, port: 100, data: writeRoster({ mask: 2, open: true, members: [id, hostId] }) }], p.variableId);
  }
  const stream = p?.streams.find((s) => s.protocol === protocol && s.port === port);
  if (!p || !stream) return;
  for (const m of stream.receive(b)) {
    const text = m.toString("hex");
    log(`= ${p.index} ${protocol.toString(16)}:${port} ${text.slice(0, 200)}`);
    if (protocol === 8 && m[0] === 2 && !p.heard.has(stream)) p.heard.add(stream), open(p, stream, 2), open(p, stream, 3);
    if (protocol === 8 && m[0] === 3 && !p.opened.has(stream)) {
      p.opened.add(stream), open(p, stream, 3);
      for (const w of p.waiting.get(stream) ?? []) push(p, stream, w);
      p.waiting.delete(stream);
    }
    const objects = readObjects(m).filter((o) => o.state === 1 && (!kartOf(o.id) || o.id === 1000 + ME));
    if (port === 101 && objects.length) announce(objects.map((o) => ({ id: o.id, state: 2 })), p);
    // Someone left: agree with the host on where the messages of that player end.
    if (!p.index && protocol === 8 && m[0] === 6) for (const type of [6, 7]) { const b = Buffer.from(m); b[0] = type; push(p, stream, b); }
    if (!p.index) heed(text, m);
  }
}
let settled = false;
const said = new Set<string>();
if (process.env.BOT_QUIT) setTimeout(() => gate.close(), Number(process.env.BOT_QUIT) * 1000);

gate.on("info", (info) => { key = sessionKey(file("fixed-key.bin"), info.subarray(0x10, 0x20)), session = sessionNumber(info.subarray(0x11, 0x20)); });
gate.on("open", (address) => { ip = address, me = constantId(ip), log(`joined as ${ip & 0xff}`); });
gate.on("text", (t) => log(`gate: ${t}`));
gate.on("data", (d) => {
  const plain = ip && decrypt(d.data, key, prefix(d.from));
  if (plain) for (const m of splitMessages(plain)) message(peers.get(d.from), d.from, m.protocol, m.port, m.data);
});
const user = Buffer.alloc(0x30);
user.write(NAME);
const address = (process.argv[2] ?? "127.0.0.1").split(".").reduce((n, x) => n * 256 + Number(x), 0);
gate.join(address, Number(process.argv[3] ?? 11460), user, file("security.bin"));
setInterval(tick, 10);
setInterval(() => { for (const p of peers.values()) send(p.ip, [{ protocol: 3, port: 0, data: Buffer.concat([zeros(1), u64(micros()), u64(micros() + clockOffset), zeros(3), u16(hostId)]) }], p.variableId); }, 300);
gate.on("exit", () => { log("gone"); process.exit(0); });
process.on("SIGINT", () => { gate.close(); process.exit(0); });
