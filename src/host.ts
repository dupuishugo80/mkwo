import { randomBytes, randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { decrypt, encrypt, sessionKey, splitMessages, type Message, type Outgoing } from "./pia.ts";
import { gameEvent, kartStates, EVENT_NAMES, type KartState } from "./decode.ts";
import { Gate } from "./gate.ts";
import { readObjects, writeObjects, type ObjectState } from "./objects.ts";
import { ReliableStream } from "./reliable.ts";
import { readRoster, writeRoster } from "./roster.ts";

// A room without a game: node src/host.ts [port]. The room's constants come from files taken from the owner's own copy
// of the game (data/host: network-info.bin, security.bin, fixed-key.bin), never from this repository.
const GAME_PORT = 0x3039;
const u16 = (v: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(v); return b; };
const u32 = (v: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0); return b; };
const u64 = (v: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt.asUintN(64, v)); return b; };
const zeros = (n: number) => Buffer.alloc(n);
const hex = (s: string) => Buffer.from(s, "hex");

// A station's constant id is its address with the middle bytes exchanged.
const constantId = (ip: number) => { const b = u32(ip); return Buffer.from([b[0]!, b[2]!, b[3]!, b[1]!, 0, 2, 0, 0]); };

// The session number every packet's nonce depends on: CRC-64/XZ of the room's public id without its first byte.
function sessionNumber(id: Buffer): Buffer {
  let crc = 0xffffffffffffffffn;
  for (const byte of id) {
    crc ^= BigInt(byte);
    for (let i = 0; i < 8; i++) crc = crc & 1n ? (crc >> 1n) ^ 0xc96c5795d7870f42n : crc >> 1n;
  }
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(crc ^ 0xffffffffffffffffn);
  return out;
}

// What the host of a recorded session sent: t seconds after the join, once `after` guest messages of that stream arrived
// (its openings aside). `clock`: the bit where the message carries the game clock.
interface Line { t: number; protocol: number; port: number; after?: number; clock?: number; data: string }

// skips: idle stretches left out. milestones: the script stops there until the guest has sent these bytes (after the
// time `from`, if any). go: the start of the race; finish: the first arrival, which comes when the guest makes it come.
interface Session {
  clock: number; skips: [number, number][]; milestones: [number, string, number?][]; go: number; finish: number; lines: Line[];
}

const FINISHED = "e90300000686d80e4b1f000008", RACE_OVER = "a51f00009c8f965e02000000";
const CLOCK_BITS = 17n, CLOCK_LOOP = 100000;
const COUNTDOWN_MS = 9767; // from `go` to the zero of the race's timer


interface Station {
  time: number;
  tickAt: number;
  passed: Set<string>;
  counters: Map<string, number>;
  goAt: number;
  karts: Map<number, KartState>;
  kartsAt: number;
  ip: number;
  index: number;
  variableId: number;
  name: Buffer;
  sequence: number;
  announced: boolean;
  joined: boolean;
  answers: number;
  streams: ReliableStream[];
  script: Map<string, Line[]>;
  joinedAt: number;
  rosterAgreed: boolean;
  got: Map<string, { openings: number; opened: boolean; messages: number }>;
  sent: Map<string, number>;
}

export class Host {
  #key: Buffer;
  #session: Buffer;
  #nonce = randomBytes(8);
  #me!: Station;
  #stations = new Map<number, Station>();
  #multicast = 0;
  #gate: Gate;
  #start = process.hrtime.bigint();
  #log: (s: string) => void;
  #script: Session;
  #until = Number(process.env.HOST_UNTIL ?? Infinity);

  constructor(gate: Gate, info: Buffer, security: Buffer, fixedKey: Buffer, script: Session, log: (s: string) => void) {
    this.#script = script;
    this.#gate = gate;
    this.#log = log;
    randomBytes(16).copy(info, 0x10);
    this.#key = sessionKey(fixedKey, info.subarray(0x10, 0x20));
    const advertise = info.subarray(0x26c);
    this.#session = sessionNumber(info.subarray(0x11, 0x20));
    const name = "Saga", at = advertise.indexOf(Buffer.from([0x0a, 1]));
    advertise.fill(0, at, at + 2 + 32), advertise.set([name.length, 1], at), advertise.write(name, at + 2);
    const wide = advertise.indexOf(Buffer.from("P\0l\0", "latin1"));
    advertise.fill(0, wide, wide + 40), advertise.write(name, wide, "utf16le");
    gate.on("open", (ip, port) => {
      this.#me = { ip, index: 0, variableId: randomInt(1, 0xffff), name: Buffer.from("Saga"), sequence: 0, announced: true, joined: true, answers: 0, streams: [], script: new Map(), joinedAt: 0, rosterAgreed: false, got: new Map(), sent: new Map(), time: 0, tickAt: 0, passed: new Set(), counters: new Map(), goAt: 0, karts: new Map(), kartsAt: 0 };
      log(`room open on UDP port ${port}`);
      if (process.env.HOST_DEBUG) log(`key ${this.#key.toString("hex").slice(0, 4)} prefix ${this.#prefix(ip).toString("hex")} session ${this.#session.toString("hex")}`);
    });
    gate.on("players", (ips) => this.#players(ips));
    gate.on("data", (d) => this.#data(d.from, d.data));
    gate.on("text", (t) => log(`gate: ${t}`));
    gate.open(info, security);
    setInterval(() => { for (const s of this.#stations.values()) if (!s.announced) this.#announce(s); }, 500);
    setInterval(() => { for (const s of this.#stations.values()) if (s.joined) this.#ping(s, process.hrtime.bigint()); }, 300);
    setInterval(() => { for (const s of this.#stations.values()) if (s.joinedAt) this.#tick(s); }, 5);
  }

  #players(ips: number[]) {
    for (const ip of ips) if (this.#me && ip !== this.#me.ip && !this.#stations.has(ip)) {
      const index = ips.indexOf(ip);
      this.#stations.set(ip, { ip, index, variableId: 0, name: zeros(0), sequence: 0, announced: false, joined: false, answers: 0, script: new Map(), joinedAt: 0, rosterAgreed: false, got: new Map(), sent: new Map(), time: 0, tickAt: 0, passed: new Set(), counters: new Map(), goAt: 0, karts: new Map(), kartsAt: 0,
        streams: [[8, 100], [8, 101], [11, 100]].map(([protocol, port]) => new ReliableStream(protocol!, port!, 0, index)) });
      this.#log(`player ${index} entered the room`);
      this.#announce(this.#stations.get(ip)!);
    }
    for (const [ip, s] of this.#stations) if (!ips.includes(ip)) this.#stations.delete(ip), this.#log(`player ${s.index} left after ${s.answers} ping answers`);
  }

  #prefix(ip: number) { return u32(ip ^ this.#session.readUInt32BE(4)); }

  #send(s: Station, messages: Outgoing[], connected = true, multicast = false) {
    this.#nonce.writeBigUInt64BE(BigInt.asUintN(64, this.#nonce.readBigUInt64BE() + 1n));
    const sequence = !connected ? 0 : multicast ? ++this.#multicast & 0xffff : ++s.sequence & 0xffff;
    const destination = !connected ? 0 : multicast ? 1 : s.variableId;
    const packet = encrypt(messages, this.#key, this.#prefix(this.#me.ip), this.#nonce,
      { destination, source: this.#me.variableId, sequence, receivers: connected ? [s.variableId] : [] });
    this.#gate.send(GAME_PORT, s.ip, GAME_PORT, packet);
  }

  #announce(s: Station) {
    const nodes: Buffer[] = [];
    for (let i = 0; i < 8; i++) {
      const n = i === 0 ? this.#me : [...this.#stations.values()].find((x) => x.index === i);
      nodes.push(n ? Buffer.concat([Buffer.from([0, i, 0, 0]), u32(n.ip), zeros(12), u16(GAME_PORT)]) : Buffer.concat([hex("00ff0000"), zeros(18)]));
    }
    this.#send(s, [{ protocol: 0, port: 0, data: Buffer.concat([
      hex("011100b000000002"), u16(this.#me.variableId), constantId(this.#me.ip), this.#session, hex("01000800"), ...nodes]) }], false);
  }

  #clockMs() { return Number((process.hrtime.bigint() - this.#start) / 1000000n); }

  // Protocol 3 measures the round trip and gives the guests the session's clock, in microseconds: a question carries its
  // sender's time, the answer repeats it. The last field is always the host.
  #ping(s: Station, time: bigint, answer = false) {
    const session = (process.hrtime.bigint() - this.#start) / 1000n;
    this.#send(s, [{ protocol: 3, port: 0, data: Buffer.concat([Buffer.from([answer ? 1 : 0]), u64(time), u64(session), zeros(1),
      u16(answer ? s.variableId : 0), u16(this.#me.variableId)]) }], true, true);
  }

  #tick(s: Station) {
    const now = performance.now(), { milestones, skips, finish, go } = this.#script, before = s.time;
    if (s.passed.has(FINISHED) && before > go && before < finish) {
      s.time = finish;
      for (const lines of s.script.values()) while (lines.length && lines[0]!.t < finish) lines.shift();
    } else {
      const wait = milestones.find(([at, bytes]) => at >= before && !s.passed.has(bytes));
      s.time += (now - (s.tickAt || s.joinedAt)) / 1000;
      for (const [from, to] of skips) if (s.time > from && s.time < to) s.time = to;
      if (wait && s.time > wait[0]) {
        if (before < wait[0]) this.#log(`waiting at ${wait[0]} for ${wait[1]}, unacknowledged ${s.streams.map((x) => x.unacknowledged).join()}`);
        s.time = wait[0];
      }
    }
    s.tickAt = now;
    const t = s.time, out: Outgoing[] = [];
    for (const [name, lines] of s.script) {
      const stream = s.streams.find((x) => name === `${x.protocol}:${x.port}`);
      while (lines.length && lines[0]!.t <= t && (!stream || this.#ready(s, stream, name, lines[0]!))) {
        const line = lines.shift()!, data = Buffer.from(line.data, "hex");
        if (line.t > this.#until || skips.some(([from, to]) => line.t > from && line.t < to)) continue;
        if (!stream) {
          if (line.t > t - 0.05) this.#setClock(line, data), out.push({ protocol: line.protocol, port: line.port, data });
          continue;
        }
        s.sent.set(name, (s.sent.get(name) ?? 0) + 1);
        this.#log(`> ${name} at ${line.t} ${line.data.slice(0, 80)}`);
        if (line.t === go) s.goAt = now;
        const over = line.data.indexOf(RACE_OVER);
        if (over > 0) data.writeUIntLE(Math.round(now - s.goAt - COUNTDOWN_MS) * 8, over / 2 + RACE_OVER.length / 2, 3);
        const objects = readObjects(data);
        if (name === "8:101" && objects.length) this.#sendObjects(s, objects.filter((o) => o.state !== 2));
        else stream.push(this.#adapt(s, name, data));
      }
    }
    for (const stream of s.streams) out.push(...stream.due(now));
    for (let i = 0; i < out.length;) {
      const packet: Outgoing[] = [];
      for (let size = 0; i < out.length && size + out[i]!.data.length < 1100; i++) size += out[i]!.data.length + 6, packet.push(out[i]!);
      this.#send(s, packet, true, true);
    }
  }

  // A stream of protocol 8 opens with types 2 and 3: ours, theirs, then nothing else before their type 3. The guest may
  // send three or four of them.
  #ready(s: Station, stream: ReliableStream, name: string, line: Line) {
    const got = s.got.get(name) ?? { openings: 0, opened: false, messages: 0 };
    if (stream.protocol === 8) {
      const type = parseInt(line.data.slice(0, 2), 16), nth = (s.sent.get(name) ?? 0);
      if (type === 2 || type === 3) return nth === 0 || (nth < 3 ? got.openings > 0 : got.opened);
      if (!got.opened) return false;
    }
    return line.t >= this.#script.skips[0]![0] || (line.after ?? 0) <= got.messages;
  }

  #count(s: Station, name: string, m: Buffer) {
    const got = s.got.get(name) ?? { openings: 0, opened: false, messages: 0 };
    if (name.startsWith("8:") && (m[0] === 2 || m[0] === 3)) got.openings++, got.opened ||= m[0] === 3;
    else got.messages++;
    s.got.set(name, got);
  }

  #sendObjects(s: Station, objects: ObjectState[]) {
    if (!objects.length) return;
    s.streams.find((x) => x.port === 101)!.push(writeObjects(this.#counter(s, "8:101"), objects));
    this.#log(`> objects ${objects.map((o) => `${o.id}:${o.state}`).join(" ")}`);
  }

  #counter(s: Station, name: string) {
    const n = s.counters.get(name) ?? 0;
    s.counters.set(name, n + 1);
    return n & 0xffff;
  }

  // The recorded game clock, moved by as much as our session's clock differs from the recorded one.
  #setClock(line: Line, b: Buffer) {
    if (line.clock === undefined) return;
    const at = BigInt(line.clock), mask = (1n << CLOCK_BITS) - 1n, first = line.clock >> 3, shift = at & 7n;
    const word = BigInt(b.readUIntLE(first, 4)), old = Number(word >> shift & mask);
    const value = (((old + this.#clockMs() - Math.round((this.#script.clock + line.t) * 1000)) % CLOCK_LOOP) + CLOCK_LOOP) % CLOCK_LOOP;
    b.writeUInt32LE(Number(word & ~(mask << shift) | BigInt(value) << shift), first);
  }

  // Protocol 8: the stream openings (types 2 and 3) name both stations; other messages are numbered, with the number of
  // the first of their group.
  #adapt(s: Station, name: string, b: Buffer) {
    if (!name.startsWith("8:")) return b;
    if (b[0] === 0) {
      const back = b.readUInt16BE(3) - b.readUInt16BE(1), n = this.#counter(s, name);
      b.writeUInt16BE((n - back) & 0xffff, 1), b.writeUInt16BE(n, 3);
    } else if (b.length === 210) {
      constantId(s.ip).copy(b, 10);
      b.writeUInt16BE(s.variableId, 18), b.writeUInt16BE(s.variableId, 20), b.writeUInt16BE(this.#me.variableId, 22);
    }
    return b;
  }

  #sendRoster(s: Station) {
    this.#send(s, [{ protocol: 5, port: 100, data: writeRoster({ version: 3, open: !s.rosterAgreed, members: [this.#me.variableId, s.variableId] }) }], true, true);
  }

  #record(s: Station) {
    const name = Buffer.concat([Buffer.from([s.name.length, 1]), s.name]);
    return Buffer.concat([constantId(s.ip), u16(s.variableId), u32(s.ip), u16(GAME_PORT), Buffer.from([s.index, 0, s.index]), zeros(34), hex("0101"), zeros(21), name]);
  }

  #data(from: number, packet: Buffer) {
    const s = this.#stations.get(from);
    if (!s) return;
    const plain = decrypt(packet, this.#key, this.#prefix(from));
    if (!plain) { this.#log(`player ${s.index}: unreadable packet, ${packet.length} bytes`); return; }
    for (const m of splitMessages(plain)) this.#message(s, m.protocol, m.port, m.data);
  }

  #message(s: Station, protocol: number, port: number, b: Buffer) {
    if (process.env.HOST_DEBUG === "2" || protocol < 2) this.#log(`< ${s.index} ${protocol.toString(16)}:${port} ${b.toString("hex").slice(0, 300)}`);
    if (protocol === 0 && b[1] === 0x12) s.announced = true;
    if (protocol === 1 && b[0] === 0) {
      s.announced = true;
      const at = b.indexOf(constantId(s.ip));
      s.variableId = b.readUInt16BE(at + 8);
      const end = b.length - 1;
      for (let n = 1; n < 40; n++) if (b[end - n - 1] === n && b[end - n] === 1) { s.name = Buffer.from(b.subarray(end - n + 1)); break; }
      if (!s.joinedAt) {
        s.joinedAt = performance.now();
        for (const l of this.#script.lines) {
          const name = `${l.protocol}:${l.port}`;
          if (!s.script.has(name)) s.script.set(name, []);
          s.script.get(name)!.push(l);
        }
      }
      this.#log(`player ${s.index} is "${s.name}"`);
      this.#send(s, [{ protocol: 1, port: 0, data: Buffer.concat([hex("0201080100000000"), randomBytes(4), constantId(this.#me.ip), u16(this.#me.variableId), constantId(s.ip), u16(s.variableId), hex("0100010000")]) }]);
      const all = [this.#me, s];
      this.#send(s, [{ protocol: 1, port: 0, data: Buffer.concat([hex("05000001000003"), constantId(this.#me.ip), u16(this.#me.variableId), Buffer.from([all.length]), hex("000001000000000000"), ...all.map((x) => this.#record(x))]) }], true, true);
    }
    const stream = s.streams.find((x) => x.protocol === protocol && x.port === port);
    if (stream) for (const m of stream.receive(b)) {
      const text = m.toString("hex");
      this.#count(s, `${protocol}:${port}`, m);
      this.#log(`= ${protocol.toString(16)}:${port} ${text.slice(0, 240)}`);
      for (const [, bytes, from] of this.#script.milestones) if (s.time >= (from ?? 0) && text.includes(bytes)) s.passed.add(bytes);
      if (text.includes(FINISHED)) {
        s.passed.add(FINISHED);
        this.#log(`player ${s.index} finished in ${((performance.now() - s.goAt - COUNTDOWN_MS) / 1000).toFixed(3)} s`);
      }
      if (port === 101) this.#sendObjects(s, readObjects(m).filter((o) => o.state === 1).map((o) => ({ id: o.id, state: 2 })));
    }
    if (protocol === 5 && port === 100) {
      const roster = readRoster(b);
      if (!s.rosterAgreed && !roster.open && roster.members.join() === [this.#me.variableId, s.variableId].join()) s.rosterAgreed = true, this.#log(`player ${s.index} agrees on the roster`);
      this.#sendRoster(s);
    }
    for (const k of kartStates({ protocol, port, data: b } as Message)) s.karts.set(k.kart, k);
    if (s.karts.size && performance.now() - s.kartsAt > 1000) {
      s.kartsAt = performance.now();
      const own = [...s.karts.values()].find((k) => k.human);
      this.#log(`karts ${s.karts.size}, player ${s.index} at ${own ? [own.x, own.y, own.z].map(Math.round).join(" ") : "?"}`);
      s.karts.clear();
    }
    const event = stream && gameEvent({ protocol, port, data: b } as Message);
    if (event && EVENT_NAMES[event.type]) this.#log(`event ${EVENT_NAMES[event.type]} from kart ${event.entity}`);
    if (protocol === 3 && b[0] === 0) this.#ping(s, b.readBigUInt64BE(1), true);
    if (protocol === 3 && b[0] === 1) s.answers++;
    if (protocol === 1 && b[0] === 6) { s.joined = true; this.#sendRoster(s); this.#log(`player ${s.index} accepted the player list`); }
  }
}

const dir = new URL("../data/host/", import.meta.url);
const file = (n: string) => readFileSync(new URL(n, dir));
const { sha256, runtime, gameVersion } = JSON.parse(file("build.json").toString());
const gateProgram = process.env.MKW_GATE ?? new URL(`../gate/gate${process.platform === "win32" ? ".exe" : ""}`, import.meta.url).pathname.replace(/^\/(\w:)/, "$1");
const gate = new Gate(gateProgram, Number(process.argv[2] ?? 11460), { MKW_MAIN_SHA256: sha256, MKW_RUNTIME: runtime, MKW_GAME_VERSION: String(gameVersion) });
const t0 = Date.now();
const [head, ...lines] = file(process.env.HOST_SCRIPT ?? "session.jsonl").toString().trim().split("\n").map((l) => JSON.parse(l));
new Host(gate, file("network-info.bin"), file("security.bin"), file("fixed-key.bin"), { ...head, lines },
  (s) => console.log(((Date.now() - t0) / 1000).toFixed(3), s));
gate.on("exit", () => process.exit(1));
