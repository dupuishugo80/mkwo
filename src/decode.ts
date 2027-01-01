import { writeBits } from "./courses.ts";
import type { Message } from "./pia.ts";

export interface KartState { kart: number; human: boolean; x: number; y: number; z: number }
export interface GameEvent { sender: number; seq: number; entity: number; type: string; payload: string }

export const EVENT_NAMES: Record<string, string> = {
  "717e262e": "item_box",
  "22aa5938": "item_received",
  "208dad7b": "item_used",
};

const FIRST_HUMAN = 1000, FIRST_CPU = 1100, MAX_KARTS = 24;
const SESSION_OBJECT = 0x1b5c, PLAYERS_BIT = 13 + 32 + 61;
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
  const out: KartState[] = [];
  forEachKart(m, (who, at) => out.push({ ...who, x: axis(m.data, at), y: axis(m.data, at + AXIS_BITS), z: axis(m.data, at + 2 * AXIS_BITS) }));
  return out;
}

export function moveKart(m: Message, entity: number, to: [number, number, number]): void {
  forEachKart(m, (_, at, id) => { if (id === entity) to.forEach((v, i) => writeBits(m.data, at + i * AXIS_BITS, AXIS_BITS, Math.round((v + 9999) * 128))); });
}

// Where a kart says it is along the course, which the game ranks by: the section of the road, numbered by course, and how
// far into it. A record may hold 22 bits more before them (LONGER); a few constant bits tell which form it is, and that
// the kart has left the starting formation.
const FORM_BIT = 325, FORM = 0b101000, LONGER = 22, SECTION_BIT = 467, SECTION_BITS = 7, RACING_BIT = 474, RACING = 4, ALONG_BIT = 491, ALONG_BITS = 5;
// A kart on the starting line says 16 and one entering a section 15: 8 is behind both.
const SECTION_START = 8;

function racingShift(b: Buffer, start: number): number | null {
  const shift = [0, LONGER].find((x) => bits(b, start + FORM_BIT + x, 6) === FORM);
  return shift !== undefined && bits(b, start + RACING_BIT + shift, 6) === RACING ? shift : null;
}

// The first kart of the message, as the record of one the computer drives: 5 bits more, after the one that tells the longer form.
const COMPUTER_BIT = 240, COMPUTER = 0b00011, COMPUTER_BITS = 5;
export function asComputer(b: Buffer, id: number): Buffer {
  const batch = b[0]! & 1, from = batch ? 29 : 17, length = (batch ? 12 + bits(b, 1, 11) : b.length * 8) - from;
  const at = COMPUTER_BIT + bits(b, from + COMPUTER_BIT, 1), out = Buffer.alloc(Math.ceil((17 + length + COMPUTER_BITS) / 8));
  writeBits(out, 1, 16, id), writeBits(out, 17 + at, COMPUTER_BITS, COMPUTER);
  for (let i = 0; i < length; i++) writeBits(out, 17 + i + (i < at ? 0 : COMPUTER_BITS), 1, bits(b, from + i, 1));
  return out;
}

// A kart that is announced but not on the track yet.
export function emptyKart(id: number): Buffer {
  const b = Buffer.alloc(12);
  writeBits(b, 1, 16, id), writeBits(b, 17 + 30, 2, 0b11);
  return b;
}

export function sectionOf(m: Message, entity: number): number | null {
  let section: number | null = null;
  forEachRecord(m, (id, start) => {
    const shift = id === entity ? racingShift(m.data, start) : null;
    if (shift !== null) section = bits(m.data, start + SECTION_BIT + shift, SECTION_BITS);
  });
  return section;
}

export function holdAt(m: Message, entity: number, section: number): void {
  forEachRecord(m, (id, start) => {
    const shift = id === entity ? racingShift(m.data, start) : null;
    if (shift !== null) writeBits(m.data, start + SECTION_BIT + shift, SECTION_BITS, section), writeBits(m.data, start + ALONG_BIT + shift, ALONG_BITS, SECTION_START);
  });
}

// The players in the room, one bit each, in the state of the session's object.
export function setPlayers(m: Message, mask: number): void {
  forEachRecord(m, (entity, start) => { if (entity === SESSION_OBJECT) writeBits(m.data, start + PLAYERS_BIT, 8, mask); });
}

function forEachKart(m: Message, found: (who: { kart: number; human: boolean }, at: number, entity: number) => void): void {
  forEachRecord(m, (entity, start, length) => {
    const who = kartOf(entity);
    if (who && length >= FULL_RECORD_BITS) found(who, start + POSITION_BIT, entity);
  });
}

function forEachRecord(m: Message, read: (entity: number, start: number, length: number) => void): void {
  if (m.protocol !== 5 || m.port !== 0x65) return;
  const total = m.data.length * 8, entity = (start: number) => bits(m.data, start + 13, 16);
  if (!(m.data[0]! & 1)) return read(entity(-12), -12, total + 64);
  for (let at = 0; at + 29 <= total;) {
    const length = 12 + bits(m.data, at + 1, 11);
    if (length < 29 || at + length > total + 64) break;
    read(entity(at), at, length);
    at += length;
  }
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
