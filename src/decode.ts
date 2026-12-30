import type { Message } from "./pia.ts";

export interface KartState { kart: number; human: boolean; x: number; y: number; z: number }
export interface GameEvent { sender: number; seq: number; entity: number; type: string; payload: string }

export const EVENT_NAMES: Record<string, string> = {
  "717e262e": "item_box",
  "22aa5938": "item_received",
  "208dad7b": "item_used",
};

const FIRST_HUMAN = 1000, FIRST_CPU = 1100, MAX_KARTS = 24;
const POSITION_BIT = 46, AXIS_BITS = 22, FULL_RECORD_BITS = 500;

export function kartOf(entity: number): { kart: number; human: boolean } | null {
  if (entity >= FIRST_HUMAN && entity < FIRST_HUMAN + MAX_KARTS) return { kart: entity - FIRST_HUMAN, human: true };
  if (entity >= FIRST_CPU && entity < FIRST_CPU + MAX_KARTS) return { kart: entity - FIRST_CPU, human: false };
  return null;
}

function bits(b: Buffer, at: number, count: number): number {
  let v = 0;
  for (let i = 0; i < count; i++) {
    const byte = b[(at + i) >> 3];
    if (byte !== undefined && (byte >> ((at + i) & 7)) & 1) v += 2 ** i;
  }
  return v;
}

const axis = (b: Buffer, at: number) => bits(b, at, AXIS_BITS) / 128 - 9999;

// Bit stream, low bit first. Batch: records of 1 flag bit, an 11-bit length, then the body (1 bit, a 16-bit id...).
// A message whose first bit is 0 is one record without its flag and length. Trailing zero bytes are not sent.
export function kartStates(m: Message): KartState[] {
  if (m.protocol !== 5 || m.port !== 0x65) return [];
  const out: KartState[] = [];
  const total = m.data.length * 8;
  const read = (start: number, length: number) => {
    const who = kartOf(bits(m.data, start + 13, 16));
    if (!who || length < FULL_RECORD_BITS) return;
    const p = start + POSITION_BIT;
    out.push({ ...who, x: axis(m.data, p), y: axis(m.data, p + AXIS_BITS), z: axis(m.data, p + 2 * AXIS_BITS) });
  };
  if (!(m.data[0]! & 1)) {
    read(-12, total + 64);
    return out;
  }
  for (let at = 0; at + 29 <= total;) {
    const length = 12 + bits(m.data, at + 1, 11);
    if (length < 29 || at + length > total + 64) break;
    read(at, length);
    at += length;
  }
  return out;
}

export function gameEvent(m: Message): GameEvent | null {
  if (m.protocol !== 8 || m.port !== 0x64 || m.data[0] !== 7 || m.data.length < 30) return null;
  const d = m.data;
  return {
    sender: 0,
    seq: d.readUInt32BE(3),
    entity: d.readUInt32LE(21),
    type: d.toString("hex", 25, 29),
    payload: d.toString("hex", 29),
  };
}
