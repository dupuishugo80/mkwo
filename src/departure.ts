import { constantId, hex, u16 } from "./link.ts";

// Protocol 8: when a player leaves, those who stay pass each other its last message on each stream (4), then repeat every
// second which number that was (6), until the other agrees (7: the same content). A game that has not yet noticed the
// departure refuses (8). Without agreement a game gives up after 30 seconds.
export const RELAYED = 4, DEPARTURE = 6, AGREED = 7, NONE = 0xfffe;

// first: the number our next message had when the player left, next: the one it has now. members: the stations that stay.
export function departure(type: number, first: number, next: number, members: number[], gone: number, last: number): Buffer {
  const b = Buffer.alloc(210);
  b[0] = type, b[9] = 1, b[19] = 1;
  b.writeUInt16BE(first, 1), b.writeUInt16BE(next, 3), b.writeUInt16BE(b.length - 9, 5);
  [...members].sort((x, y) => y - x).forEach((id, i) => b.writeUInt16BE(id, 20 + 2 * i));
  const others = Array.from({ length: 5 }, () => [0, NONE]).flat();
  Buffer.concat([NONE, gone, last, ...others, 1].map(u16)).copy(b, 38);
  return b;
}

// Protocol 1: a guest repeats who left (7) until the host confirms it (8); without an answer it gives up after 30 seconds.
export const LEFT = 7;
export function confirmLeft(report: Buffer, host: number, version: number): Buffer {
  return Buffer.concat([hex("08"), constantId(host), hex("0000"), report.subarray(9, 11), u16(version), hex("01"), report.subarray(18, 28)]);
}

export function relayed(message: Buffer, gone: number): Buffer {
  const b = Buffer.from(message);
  b[0] = RELAYED, b.writeUInt16BE(gone, 7);
  return b;
}
