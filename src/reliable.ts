import type { Outgoing } from "./pia.ts";

const FIRST = 0xfff0;
const HEADER = 12;
const LANES = 8;
const after = (a: number, b: number) => ((a - b + 0x10000) & 0xffff) < 0x8000;

// One stream of numbered messages between two stations, repeated until acknowledged. Header: flags (0x0f on the first
// message, whose number a sender chooses, 7 on the others, 0 for an acknowledgement), size, number, oldest number not yet acknowledged, 7, mask of the
// receivers. An acknowledgement gives, for each of the 8 stations, the next number expected and 128 bits for the
// numbers received beyond it.
export class ReliableStream {
  readonly protocol: number;
  readonly port: number;
  readonly me: number;
  readonly peer: number;
  received = 0;
  #next = FIRST;
  #expected = FIRST;
  #early = new Map<number, Buffer>();
  #waiting = new Map<number, { data: Buffer; sentAt: number }>();
  #ackDue = false;
  #started = false;

  constructor(protocol: number, port: number, me: number, peer: number) {
    this.protocol = protocol, this.port = port, this.me = me, this.peer = peer;
  }

  get unacknowledged() { return this.#waiting.size; }
  get #base() { return this.#waiting.keys().next().value ?? this.#next; }

  push(data: Buffer) {
    this.#waiting.set(this.#next, { data, sentAt: -Infinity });
    this.#next = (this.#next + 1) & 0xffff;
  }

  #header(flags: number, size: number, number: number) {
    const h = Buffer.alloc(HEADER);
    h[0] = flags, h[7] = 7, h[11] = 1 << this.peer;
    h.writeUInt16BE(size, 1), h.writeUInt16BE(number, 3), h.writeUInt16BE(this.#base, 5);
    return h;
  }

  // What must go out now: the acknowledgement owed, new messages, and those unanswered for 100 ms.
  due(now: number): Outgoing[] {
    const out: Outgoing[] = [], { protocol, port } = this;
    if (this.#ackDue) {
      this.#ackDue = false;
      const body = Buffer.alloc(6 + LANES * 18);
      body[1] = LANES, body[2] = 1 << this.peer;
      for (let i = 0; i < LANES; i++) body.writeUInt16BE(i === this.peer ? this.#expected : FIRST, 6 + i * 18);
      out.push({ protocol, port, flags: 0x40, data: Buffer.concat([this.#header(0, body.length, FIRST), body]) });
    }
    for (const [number, w] of this.#waiting) {
      if (now - w.sentAt < 100) continue;
      const flags = w.sentAt < 0 ? 0 : 0x20;
      w.sentAt = now;
      out.push({ protocol, port, flags, data: Buffer.concat([this.#header(number === FIRST ? 0x0f : 7, w.data.length, number), w.data]) });
    }
    return out;
  }

  // The messages now readable in order.
  receive(b: Buffer): Buffer[] {
    if (b.length < HEADER) return [];
    const body = b.subarray(HEADER);
    if (!b[0]) {
      if (body.length < 6 + (this.me + 1) * 18) return [];
      const next = body.readUInt16BE(6 + this.me * 18);
      for (const n of this.#waiting.keys()) if (!after(n, next)) this.#waiting.delete(n);
      return [];
    }
    this.#ackDue = true;
    const number = b.readUInt16BE(3), out: Buffer[] = [];
    if (b[0] === 0x0f && !this.#started) this.#started = true, this.#expected = number;
    if (!this.#started) return [];
    if (after(number, this.#expected)) this.#early.set(number, Buffer.from(body));
    for (let m; (m = this.#early.get(this.#expected)); this.#expected = (this.#expected + 1) & 0xffff) {
      this.#early.delete(this.#expected);
      this.received++;
      out.push(m);
    }
    return out;
  }
}
