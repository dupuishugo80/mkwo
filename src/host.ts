import { randomBytes, randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decrypt, encrypt, sessionKey, splitMessages, type Message, type Outgoing } from "./pia.ts";
import { gameEvent, kartStates, moveKart, holdAt, sectionOf, setPlayers, EVENT_NAMES, type KartState } from "./decode.ts";
import { Gate } from "./gate.ts";
import { constantId, hex, sessionNumber, u16, u32, u64, zeros } from "./link.ts";
import { Store } from "./store.ts";
import { CourseVote, readVote, rewrite, VOTING, writeBits, type Course } from "./courses.ts";
import { readObjects, writeObjects, type ObjectState } from "./objects.ts";
import { DEFAULT_RULES, isRules, writeRules, type Rules } from "./rules.ts";
import { Recorder } from "./recorder.ts";
import { ReliableStream } from "./reliable.ts";
import { HOST_KART, maskPlayers, objectsOf, PLAYER_OBJECT } from "./players.ts";
import { readRoster, writeRoster } from "./roster.ts";

// A room without a game: node src/host.ts [port]. The room's constants come from files taken from the owner's own copy
// of the game (data/host: network-info.bin, security.bin, fixed-key.bin), never from this repository.
const GAME_PORT = 0x3039;
// What the host of a recorded session sent: t seconds after the join, once `after` guest messages of that stream arrived
// (its openings aside). `clock`: the bit where the message carries the game clock.
interface Line { t: number; protocol: number; port: number; after?: number; clock?: number; data: string }

// skips: idle stretches left out. milestones: [time, bytes, from, seconds]: the script stops at that time until the guest
// has sent these bytes after the time `from`, or for that many seconds. go: the start of the race; finish: the first
// arrival, which comes when the guest makes it come; again: the start of the second race, where the script goes back to go.
interface Session {
  clock: number; skips: [number, number][]; milestones: [number, string, number, number?][]; go: number; finish: number;
  again: number; lines: Line[]; courses: Course[]; rules: Rules;
}

const FINISHED = "e90300000686d80e4b1f000008", FINISH_WAIT_MS = 30000, RACE_OVER = "a51f00009c8f965e02000000";
// A guest's kart appears once when it enters, and again when its character is chosen. Rules that come before that are lost on it.
const SPAWN = "e90300000686d80e4b1f000000", SPAWNS_TO_DRIVE = 2;
// After the last race of a series the games wait for new rules, where the recording goes on with its second race.
const SERIES_OVER = 443, SERIES = [3, 4, 8, 32], DEFAULT_SERIES = 3;
const CLOCK_BITS = 17n, CLOCK_LOOP = 100000;
// Every kart leaves the formation in the course's first section. The host's own is held at its start, so behind everyone.
const FORMATION_MS = 5000;
const COUNTDOWN_MS = 9767; // from `go` to the zero of the race's timer


// The game wants a kart for the host, in the grid and in the race. Ours stays out of the map, behind every player.
const NOWHERE: [number, number, number] = [20000, 0, 20000];
const GRID = "5c1b00002e6d20b31145fe96", ITEM_IDS = "afbe007f", KART_KEEPALIVE_MS = 100;
const KINDS: [number, number][] = [[5, 101], [8, 100], [8, 101], [11, 100]];
const isGuestKart = (id: number) => id > HOST_KART && id < HOST_KART + 8;

// The recording has one guest, number 1. A message about its kart, as guest number `index` would send it.
function asGuest(bytes: string, index: number): string {
  if (!bytes.startsWith("e9030000")) return bytes;
  const b = hex(bytes);
  b.writeUInt32LE(HOST_KART + index, 0), b[8] = 0x43 | index << 3;
  return b.toString("hex");
}

interface Lane { counters: Map<string, number>; group: { recorded: number; first: number } }

interface Station extends Lane {
  passed: Set<number>;
  karts: Map<number, KartState>;
  kartsAt: number;
  ip: number;
  index: number;
  version: number;
  repeated: number;
  entry: number;
  spawns: number;
  variableId: number;
  name: Buffer;
  sequence: number;
  multicast: number;
  announced: boolean;
  joined: boolean;
  streams: ReliableStream[];
  intro: Map<string, Line[]>;
  joinedAt: number;
  rosterAgreed: boolean;
  lastRoster: string;
  got: Map<string, { openings: number; opened: boolean; messages: number }>;
  sent: Map<string, number>;
}

const station = (ip: number, index: number): Station => ({
  ip, index, version: 0, repeated: 0, entry: 0, spawns: 0, variableId: 0, name: zeros(0), sequence: 0, multicast: 0, announced: false, joined: false, joinedAt: 0, rosterAgreed: false, lastRoster: "",
  intro: new Map(), got: new Map(), sent: new Map(), counters: new Map(), group: { recorded: -1, first: 0 }, passed: new Set(), karts: new Map(), kartsAt: 0,
  streams: index ? KINDS.slice(1).map(([protocol, port]) => new ReliableStream(protocol, port, 0, index)) : [],
});

// What all the players share: where the session is in the script, and the race.
const session = () => ({ started: false, time: 0, tickAt: 0, waiting: -1, waitingSince: 0, races: 0, goAt: 0, section: undefined as number | undefined, script: new Map<string, Line[]>(), finishes: new Map<number, number>(), order: [] as number[], kartAt: 0 });

export class Host {
  #key: Buffer;
  #session: Buffer;
  #nonce = randomBytes(8);
  #me!: Station;
  #stations = new Map<number, Station>();
  #room = session();
  #wanted: number;
  #hostKart: Line | undefined;
  #rosterVersion = 1;
  // Changes of the mesh (a player in, a player out), of the address list, and the last version all players repeated.
  #version = 0;
  #addresses = 1;
  #agreed = 0;
  #entries = 0;
  #gate: Gate;
  #start = process.hrtime.bigint();
  #log: (s: string) => void;
  #script: Session;
  #vote: CourseVote;
  #recorder: Recorder | undefined;
  #until = Number(process.env.HOST_UNTIL ?? Infinity);

  constructor(gate: Gate, info: Buffer, security: Buffer, fixedKey: Buffer, script: Session, log: (s: string) => void, recorder?: Recorder, players = 1) {
    this.#wanted = players;
    this.#recorder = recorder;
    this.#script = script;
    this.#vote = new CourseVote(script.courses);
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
      this.#me = Object.assign(station(ip, 0), { variableId: randomInt(1, 0xffff), name: Buffer.from("Saga"), announced: true, joined: true });
      log(`room open on UDP port ${port}`);
      if (process.env.HOST_DEBUG) log(`key ${this.#key.toString("hex").slice(0, 4)} prefix ${this.#prefix(ip).toString("hex")} session ${this.#session.toString("hex")}`);
    });
    gate.on("players", (ips) => this.#players(ips));
    gate.on("data", (d) => this.#data(d.from, d.to, d.data));
    gate.on("text", (t) => log(`gate: ${t}`));
    gate.open(info, security);
    setInterval(() => { for (const s of this.#stations.values()) if (!s.announced) this.#announce(s); }, 500);
    setInterval(() => { for (const s of this.#stations.values()) if (s.joined) this.#ping(s, process.hrtime.bigint()); }, 300);
    setInterval(() => this.#tick(), 5);
  }

  #players(ips: number[]) {
    for (const ip of ips) if (this.#me && ip !== this.#me.ip && !this.#stations.has(ip)) {
      const s = Object.assign(station(ip, (ip & 0xff) - 1), { entry: ++this.#entries });
      this.#stations.set(ip, s);
      this.#log(`player ${s.index} entered the room`);
      this.#newAddresses();
    }
    for (const [ip, s] of this.#stations) if (!ips.includes(ip)) {
      this.#stations.delete(ip);
      this.#log(`player ${s.index} left`);
      this.#newAddresses();
      if (s.joinedAt) this.#version++;
      if (this.#stations.size) this.#sendPlayers(this.#version - 1), this.#newRoster();
      else this.#recorder?.end(), this.#room = session(), this.#hostKart = undefined, this.#gate.lock(false), this.#log("the room is empty");
    }
  }

  #guests() { return [...this.#stations.values()].filter((s) => s.joinedAt).sort((a, b) => a.index - b.index); }
  #members() { return [this.#me, ...this.#guests()].map((s) => s.variableId); }

  #prefix(ip: number) { return u32(ip ^ this.#session.readUInt32BE(4)); }

  #send(s: Station, messages: Outgoing[], connected = true, multicast = false) {
    this.#nonce.writeBigUInt64BE(BigInt.asUintN(64, this.#nonce.readBigUInt64BE() + 1n));
    const sequence = !connected ? 0 : multicast ? ++s.multicast & 0xffff : ++s.sequence & 0xffff;
    const destination = !connected ? 0 : multicast ? 1 : s.variableId;
    const packet = encrypt(messages, this.#key, this.#prefix(this.#me.ip), this.#nonce,
      { destination, source: this.#me.variableId, sequence, receivers: connected ? [s.variableId] : [] });
    this.#gate.send(GAME_PORT, s.ip, GAME_PORT, packet);
  }

  #newAddresses() {
    this.#addresses++;
    for (const s of this.#stations.values()) s.announced = false, this.#announce(s);
  }

  #announce(s: Station) {
    const nodes: Buffer[] = [];
    for (let i = 0; i < 8; i++) {
      const n = i === 0 ? this.#me : [...this.#stations.values()].find((x) => x.index === i);
      nodes.push(n ? Buffer.concat([Buffer.from([0, i, 0, 0]), u32(n.ip), zeros(12), u16(GAME_PORT)]) : Buffer.concat([hex("00ff0000"), zeros(18)]));
    }
    this.#send(s, [{ protocol: 0, port: 0, data: Buffer.concat([
      hex("011100b0"), u32(this.#addresses), u16(this.#me.variableId), constantId(this.#me.ip), this.#session, hex("01000800"), ...nodes]) }], false);
  }

  #clockMs() { return Number((process.hrtime.bigint() - this.#start) / 1000000n); }

  // Protocol 3 measures the round trip and gives the guests the session's clock, in microseconds: a question carries its
  // sender's time, the answer repeats it. The last field is always the host.
  #ping(s: Station, time: bigint, answer = false) {
    const session = (process.hrtime.bigint() - this.#start) / 1000n;
    this.#send(s, [{ protocol: 3, port: 0, data: Buffer.concat([Buffer.from([answer ? 1 : 0]), u64(time), u64(session), zeros(1),
      u16(answer ? s.variableId : 0), u16(this.#me.variableId)]) }], true, true);
  }

  #tick() {
    const now = performance.now(), guests = this.#guests(), room = this.#room, start = this.#script.skips[0]![0];
    const packets = new Map<Station, Outgoing[]>(guests.map((s) => [s, []]));
    for (const s of guests) this.#play(s.intro, (now - s.joinedAt) / 1000, [s], packets);
    if (!room.started && guests.length >= this.#wanted && guests.every((s) => s.rosterAgreed && s.spawns >= SPAWNS_TO_DRIVE && now - s.joinedAt > start * 1000 && [...s.intro.values()].every((l) => !l.length))) {
      Object.assign(room, { started: true, time: start, tickAt: now, script: this.#lines(start) });
      this.#gate.lock(true);
      this.#log(`session starts with ${guests.map((s) => `${s.index} "${s.name}"`).join(", ")}`);
    }
    if (room.started) this.#advance(now, guests), this.#play(room.script, room.time, guests, packets);
    if (this.#hostKart && now - room.kartAt > KART_KEEPALIVE_MS) this.#sendKart(this.#hostKart, guests.filter((s) => s.joined), packets);
    for (const [s, out] of packets) {
      for (const stream of s.streams) out.push(...stream.due(now));
      for (let i = 0; i < out.length;) {
        const packet: Outgoing[] = [];
        for (let size = 0; i < out.length && size + out[i]!.data.length < 1100; i++) size += out[i]!.data.length + 6, packet.push(out[i]!);
        this.#send(s, packet, true, true);
      }
    }
  }

  // The script's time follows ours, except at a milestone: there it waits for every player.
  #advance(now: number, guests: Station[]) {
    const { milestones, skips, finish, go, again } = this.#script, room = this.#room, before = room.time;
    const finishing = milestones.findIndex(([, bytes]) => bytes === FINISHED), first = Math.min(...room.finishes.values());
    const wanted = this.#script.rules.races, series = SERIES.includes(wanted) ? wanted : DEFAULT_SERIES;
    if (before >= again) this.#goTo(go);
    else if (before >= SERIES_OVER && before < again && room.races % series === 0) this.#log("series over, new rules"), this.#goTo(skips[1]![1]);
    else if (before > go && before < finish && room.finishes.size && (guests.every((s) => s.passed.has(finishing)) || now - first > FINISH_WAIT_MS)) this.#goTo(finish);
    else {
      room.time += (now - room.tickAt) / 1000;
      for (const [from, to] of skips) if (room.time > from && room.time < to) room.time = to;
      const next = milestones.findIndex(([at], i) => at >= before && guests.some((s) => !s.passed.has(i)));
      const wait = milestones[next];
      if (wait && room.time > wait[0]) {
        const late = guests.filter((s) => !s.passed.has(next));
        if (room.waiting !== next) room.waiting = next, room.waitingSince = now, this.#log(`waiting at ${wait[0]} for ${wait[1]} from ${late.map((s) => s.index)}`);
        room.time = wait[0];
        if (wait[3] && now - room.waitingSince > wait[3] * 1000) late.forEach((s) => s.passed.add(next)), this.#log("no answer, going on");
      }
    }
    room.tickAt = now;
  }

  #play(script: Map<string, Line[]>, time: number, to: Station[], packets: Map<Station, Outgoing[]>) {
    const { skips } = this.#script;
    for (const [name, lines] of script) while (lines.length && lines[0]!.t <= time) {
      const line = lines[0]!, skipped = line.t > this.#until || skips.some(([from, end]) => line.t > from && line.t < end);
      if (!skipped && line.protocol !== 5 && !to.every((s) => this.#ready(s, name, line))) break;
      lines.shift();
      if (skipped) continue;
      if (line.protocol === 5) { if (line.t > time - 0.05) this.#sendKart(line, to, packets); continue; }
      this.#sendLine(name, line, to);
    }
  }

  #sendKart(line: Line, to: Station[], packets: Map<Station, Outgoing[]>) {
    const data = hex(line.data);
    this.#hostKart = line, this.#room.kartAt = performance.now();
    const m = { protocol: 5, port: 0x65, data };
    this.#setClock(line, data), moveKart(m, HOST_KART, NOWHERE), setPlayers(m, this.#playerMask());
    if (this.#room.section !== undefined) holdAt(m, HOST_KART, this.#room.section);
    for (const s of to) packets.get(s)!.push({ protocol: line.protocol, port: line.port, data });
  }

  #sendLine(name: string, line: Line, to: Station[]) {
    const data = hex(line.data), now = performance.now(), room = this.#room;
    this.#log(`> ${name} at ${line.t} ${line.data.slice(0, 80)}`);
    if (line.t === this.#script.go) this.#startRace(now);
    if (name === "11:100" && isRules(data)) writeRules(data, this.#script.rules), this.#log(`rules ${JSON.stringify(this.#script.rules)}`);
    if (name === "8:100") {
      rewrite(data, this.#vote);
      if (line.data.includes(VOTING.proposals)) this.#log(`proposed: ${this.#vote.proposals.map((c) => c.name).join(", ")}`);
      if (line.data.includes(VOTING.result)) this.#log(`votes ${JSON.stringify([...this.#vote.votes])}, chosen: ${this.#vote.chosen!.name}`);
    }
    const over = line.data.indexOf(RACE_OVER);
    if (over > 0) this.#recorder?.end(), data.writeUIntLE(Math.round(Math.min(...room.finishes.values()) - room.goAt - COUNTDOWN_MS) * 8, over / 2 + RACE_OVER.length / 2, 3);
    for (const s of to) s.sent.set(name, (s.sent.get(name) ?? 0) + 1);
    // What is said about a player who enters is said to those already there too.
    const opening = line.protocol === 8 && data[0] !== 0, entering = line.t < this.#script.skips[0]![0];
    const others = entering && !opening ? this.#guests().filter((s) => !to.includes(s) && s.got.get(name)?.opened) : [];
    for (const s of [...to, ...others]) {
      const objects = readObjects(data);
      if (name === "8:101" && objects.length) this.#sendObjects(s, objectsOf(objects.filter((o) => o.state !== 2), to.map((x) => x.index), (to.includes(s) ? this.#guests() : to).map((x) => x.index)));
      else for (const copy of this.#copies(name, data, to)) s.streams.find((x) => name === `${x.protocol}:${x.port}`)!.push(this.#adapt(s, name, copy));
    }
  }

  #startRace(now: number) {
    const room = this.#room, chosen = this.#vote.chosen;
    room.goAt = now, room.races++, room.finishes.clear(), room.section = undefined;
    this.#recorder?.start(COUNTDOWN_MS, chosen?.title ?? chosen?.name ?? null);
    this.#log(`race ${room.races} starts: ${chosen?.name}`);
  }

  // The recorded host speaks of guest 1 only: its lines about that player are said of each guest.
  #copies(name: string, data: Buffer, about: Station[]): Buffer[] {
    const text = data.toString("hex", 9);
    if (name === "8:100" && text.startsWith(ITEM_IDS, 8)) {
      return about.map((s) => {
        const first = (2 + s.entry) * 1e6, b = Buffer.from(data);
        b.writeUInt32LE(PLAYER_OBJECT + s.index, 9);
        writeBits(b, 17 * 8 + 3, 32, PLAYER_OBJECT + s.index), writeBits(b, 17 * 8 + 35, 32, first), writeBits(b, 17 * 8 + 67, 32, first + 1e6 - 1);
        return b;
      });
    }
    const masked = maskPlayers(name, data, this.#playerMask());
    if (masked) return [masked];
    if (name === "11:100" && data[0] === 0x9a && data[1] === 8) return this.#guests().map((s) => { const b = Buffer.from(data); b[0] = 0x98 | s.index << 1; return b; });
    if (name !== "8:100" || !text.startsWith(GRID) || !(data[21]! >> 3)) return [Buffer.from(data)];
    const guests = this.#guests().map((s) => s.index), last = this.#room.order.filter((i) => guests.includes(i));
    const grid = [...last, ...guests.filter((i) => !last.includes(i)), 0];
    return (data[21]! >> 3 === 1 ? [0] : guests).map((index) => {
      const b = Buffer.from(data);
      b[21] = b[21]! & 7 | (index + 1) << 3;
      writeBits(b, 21 * 8 + 13, 11, grid.indexOf(index) + 1);
      return b;
    });
  }

  #playerMask() { return this.#guests().reduce((mask, s) => mask | 1 << s.index, 1); }

  #goTo(time: number) {
    const { milestones, finish } = this.#script;
    this.#room.time = time, this.#room.waiting = -1;
    if (time === finish) this.#room.order = [...this.#room.finishes.keys()];
    milestones.forEach(([at], i) => { if (at >= time && at !== finish) for (const s of this.#stations.values()) s.passed.delete(i); });
    this.#room.script = this.#lines(time);
  }

  #lines(from: number, to = Infinity) {
    return new Map(KINDS.map(([protocol, port]) => [`${protocol}:${port}`, this.#script.lines.filter((l) => l.protocol === protocol && l.port === port && l.t >= from && l.t < to)]));
  }

  // A stream of protocol 8 opens with types 2 and 3: ours, theirs, then nothing else before their type 3. The guest may
  // send three or four of them.
  #ready(s: Station, name: string, line: Line) {
    const got = s.got.get(name) ?? { openings: 0, opened: false, messages: 0 };
    if (line.protocol === 8) {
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
    this.#log(`> ${s.index} objects ${objects.map((o) => `${o.id}:${o.state}`).join(" ")}`);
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
      const recorded = b.readUInt16BE(1), n = this.#counter(s, name);
      if (recorded !== s.group.recorded || name !== "8:100" || b.readUInt16BE(3) === recorded) s.group = { recorded, first: n };
      b.writeUInt16BE(s.group.first, 1), b.writeUInt16BE(n, 3);
    } else if (b.length === 210) {
      constantId(s.ip).copy(b, 10);
      b.writeUInt16BE(s.variableId, 18), b.fill(0, 20, 36);
      this.#members().sort((x, y) => y - x).forEach((id, i) => b.writeUInt16BE(id, 20 + 2 * i));
    }
    return b;
  }

  #sendPlayers(before: number) {
    const all = [this.#me, ...this.#guests()];
    const old = all.slice(1).filter((s) => s.version <= before);
    if (old.length) this.#agreed = Math.min(...old.map((s) => s.repeated));
    const data = Buffer.concat([hex("05"), u16(before), hex("01000003"), constantId(this.#me.ip), u16(this.#me.variableId), Buffer.from([all.length, 0]), u16(this.#version), u16(this.#agreed), zeros(4), ...all.map((x) => this.#record(x))]);
    for (const s of all.slice(1)) this.#send(s, [{ protocol: 1, port: 0, data }], true, true);
  }

  // Every change opens a new version of the roster, closed once all have repeated it. The players number their own
  // proposals too: the host takes the number of one that agrees with it, and goes past the others.
  #newRoster(version = this.#rosterVersion + 2) {
    this.#rosterVersion = version;
    for (const s of this.#stations.values()) if (s.rosterAgreed = false, s.joined) this.#sendRoster(s);
  }

  #sendRoster(s: Station) {
    this.#send(s, [{ protocol: 5, port: 100, data: writeRoster({ version: this.#rosterVersion, open: !this.#guests().every((x) => x.rosterAgreed), members: this.#members() }) }], true, true);
  }

  #record(s: Station) {
    const name = Buffer.concat([Buffer.from([s.name.length, 1]), s.name]);
    return Buffer.concat([constantId(s.ip), u16(s.variableId), u32(s.ip), u16(GAME_PORT), Buffer.from([s.index]), u16(s.version), zeros(34), hex("0101"), zeros(21), name]);
  }

  // The players' packets for each other pass through here too: the gate carries them, we only read.
  #data(from: number, to: number, packet: Buffer) {
    const s = this.#stations.get(from);
    if (!s) return;
    const plain = decrypt(packet, this.#key, this.#prefix(from)), other = this.#stations.get(to);
    if (!plain) { this.#log(`player ${s.index}: unreadable packet, ${packet.length} bytes`); return; }
    for (const m of splitMessages(plain)) {
      if (!other) this.#message(s, m.protocol, m.port, m.data);
      else if (process.env.HOST_DEBUG && (m.protocol !== 5 || m.port === 100) && m.protocol !== 3 && (m.protocol < 8 || m.data[0])) this.#log(`~ ${s.index}>${other.index} ${m.protocol}:${m.port} ${m.data.toString("hex").slice(0, 200)}`);
    }
  }

  #message(s: Station, protocol: number, port: number, b: Buffer) {
    if (process.env.HOST_DEBUG === "2" || protocol < 2) this.#log(`< ${s.index} ${protocol.toString(16)}:${port} ${b.toString("hex").slice(0, 300)}`);
    if (protocol === 0 && b[1] === 0x12) s.announced = b.readUInt32BE(4) === this.#addresses;
    if (protocol === 1 && b[0] === 0) {
      s.announced = true;
      const at = b.indexOf(constantId(s.ip));
      s.variableId = b.readUInt16BE(at + 8);
      const end = b.length - 1;
      for (let n = 1; n < 40; n++) if (b[end - n - 1] === n && b[end - n] === 1) { s.name = Buffer.from(b.subarray(end - n + 1)); break; }
      const first = !s.joinedAt;
      if (first) {
        s.joinedAt = performance.now();
        s.intro = this.#lines(0, this.#script.skips[0]![0]);
        s.version = ++this.#version;
      }
      this.#log(`player ${s.index} is "${s.name}"`);
      this.#send(s, [{ protocol: 1, port: 0, data: Buffer.concat([hex("0201080100000000"), randomBytes(4), constantId(this.#me.ip), u16(this.#me.variableId), constantId(s.ip), u16(s.variableId), Buffer.from([s.index]), u16(s.version), u16(s.version - 1)]) }]);
      this.#sendPlayers(s.version - 1);
      if (first) this.#newRoster();
    }
    if (protocol === 1 && b[0] === 3) this.#send(s, [{ protocol: 1, port: 0, data: Buffer.concat([hex("04"), randomBytes(4), constantId(s.ip), u16(s.variableId)]) }]);
    const stream = s.streams.find((x) => x.protocol === protocol && x.port === port);
    if (stream) for (const m of stream.receive(b)) {
      const text = m.toString("hex");
      this.#count(s, `${protocol}:${port}`, m);
      this.#log(`= ${s.index} ${protocol.toString(16)}:${port} ${text.slice(0, 240)}`);
      this.#script.milestones.forEach(([at, bytes, from], i) => { if (this.#room.time >= from && this.#room.time <= at && text.includes(asGuest(bytes, s.index))) s.passed.add(i); });
      if (text.includes(asGuest(SPAWN, s.index))) s.spawns++;
      const vote = readVote(m);
      if (vote) this.#vote.vote(s.index + 1, vote.course);
      if (text.includes(asGuest(FINISHED, s.index)) && !this.#room.finishes.has(s.index)) {
        this.#room.finishes.set(s.index, performance.now());
        this.#recorder?.finished(s.index, s.name.toString());
        this.#log(`player ${s.index} finished in ${((performance.now() - this.#room.goAt - COUNTDOWN_MS) / 1000).toFixed(3)} s`);
      }
      if (port === 101) this.#sendObjects(s, readObjects(m).filter((o) => o.state === 1 && !isGuestKart(o.id)).map((o) => ({ id: o.id, state: 2 })));
    }
    if (protocol === 5 && port === 100) {
      const roster = readRoster(b), seen = JSON.stringify(roster);
      if (seen !== s.lastRoster) s.lastRoster = seen, this.#log(`player ${s.index} roster ${roster.version} ${roster.open ? "open" : "closed"} ${roster.members.map((x) => x.toString(16))}, ours ${this.#rosterVersion} ${this.#members().map((x) => x.toString(16))}`);
      if (!s.rosterAgreed && !roster.open && roster.version === this.#rosterVersion && roster.members.join() === this.#members().join()) s.rosterAgreed = true, this.#log(`player ${s.index} agrees on the roster`);
      if (roster.open && roster.version > this.#rosterVersion) this.#newRoster(roster.members.join() === this.#members().join() ? roster.version : roster.version + 1);
      else this.#sendRoster(s);
    }
    const room = this.#room;
    if (room.goAt && room.section === undefined && performance.now() - room.goAt > FORMATION_MS) room.section = sectionOf({ protocol, port, data: b } as Message, HOST_KART + s.index) ?? undefined;
    for (const k of kartStates({ protocol, port, data: b } as Message)) s.karts.set(k.kart, k), this.#recorder?.moved(k);
    if (s.karts.size && performance.now() - s.kartsAt > 1000) {
      s.kartsAt = performance.now();
      const own = [...s.karts.values()].find((k) => k.human);
      this.#log(`karts ${s.karts.size}, player ${s.index} at ${own ? [own.x, own.y, own.z].map(Math.round).join(" ") : "?"}`);
      s.karts.clear();
    }
    const event = stream && gameEvent({ protocol, port, data: b } as Message);
    if (event) this.#recorder?.event(event);
    if (event && EVENT_NAMES[event.type]) this.#log(`event ${EVENT_NAMES[event.type]} from kart ${event.entity}`);
    if (protocol === 3 && b[0] === 0) this.#ping(s, b.readBigUInt64BE(1), true);
    if (protocol === 1 && b[0] === 6) { s.repeated = b.readUInt16BE(b.length - 2), s.joined = true; this.#sendRoster(s); this.#log(`player ${s.index} accepted the player list`); }
  }
}

const dir = new URL("../data/host/", import.meta.url);
const file = (n: string) => readFileSync(new URL(n, dir));
const { sha256, runtime, gameVersion } = JSON.parse(file("build.json").toString());
const gateProgram = process.env.MKW_GATE ?? new URL(`../gate/gate${process.platform === "win32" ? ".exe" : ""}`, import.meta.url).pathname.replace(/^\/(\w:)/, "$1");
const gate = new Gate(gateProgram, Number(process.argv[2] ?? 11460), { MKW_MAIN_SHA256: sha256, MKW_RUNTIME: runtime, MKW_GAME_VERSION: String(gameVersion) });
const t0 = Date.now();
const store = new Store(process.env.MASTER_DB ?? fileURLToPath(new URL("../data/master.db", import.meta.url)));
const [head, ...lines] = file(process.env.HOST_SCRIPT ?? "session.jsonl").toString().trim().split("\n").map((l) => JSON.parse(l));
new Host(gate, file("network-info.bin"), file("security.bin"), file("fixed-key.bin"), { ...head, lines, rules: { ...DEFAULT_RULES, ...JSON.parse(process.env.HOST_RULES ?? "{}") }, courses: JSON.parse(file("courses.json").toString()) },
  (s) => console.log(((Date.now() - t0) / 1000).toFixed(3), s), new Recorder(store), Number(process.env.HOST_PLAYERS ?? 1));
setInterval(() => store.flush(), 1000);
const stop = (code: number) => { store.close(); process.exit(code); };
gate.on("exit", () => stop(1));
process.on("SIGINT", () => stop(0)).on("SIGTERM", () => stop(0));
