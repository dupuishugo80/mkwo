import { writeBits } from "./courses.ts";
import { hex } from "./link.ts";
import type { ObjectState } from "./objects.ts";

// The recorded host knows one guest, number 1. What it says of the players is rewritten here for those really there.
export const HOST_KART = 1000, PLAYER_OBJECT = 100;
export const CPU_KART = 1100;

// The messages that name a session's players, one bit each: [stream, start of the message, bits of the masks].
const PLAYER_MASKS: [string, string, number[]][] = [
  ["8:100", "5c1b0000f916088c", [21 * 8 + 7]],
  ["8:100", "5c1b0000784b429d", [21 * 8 + 23]],
  ["8:100", "5c1b0000e09e1925", [25 * 8 + 3]],
  ["8:100", "5c1b00006f829a2e", [27 * 8 + 2]],
  ["11:100", "9b007d00000010004000009801d7060000", [18 * 8 + 2, 22 * 8]],
  ["11:100", "9b007d00000030004001009401d7060000", [18 * 8 + 2, 21 * 8 + 7]],
];

export function maskPlayers(stream: string, data: Buffer, mask: number): Buffer | null {
  const text = data.toString("hex", stream === "8:100" ? 9 : 0), found = PLAYER_MASKS.find(([name, start]) => name === stream && text.startsWith(start));
  if (!found) return null;
  const b = Buffer.from(data);
  for (const bit of found[2]) writeBits(b, bit, 8, mask);
  return b;
}

// A newcomer must hear that we have every kart: its game waits for that before a race.
export function objectsOf(objects: ObjectState[], guests: number[], karts = guests): ObjectState[] {
  return objects.flatMap((o) => {
    const about = o.id === HOST_KART + 1 ? karts : o.id === PLAYER_OBJECT + 1 || o.id === CPU_KART + 1 ? guests : null;
    return about ? about.map((index) => ({ id: o.id - 1 + index, state: o.state })) : [o];
  });
}

// The recording has one guest, number 1. A message about its kart, as guest number `index` would send it.
export function asGuest(bytes: string, index: number): string {
  if (!bytes.startsWith("e9030000")) return bytes;
  const b = hex(bytes);
  b.writeUInt32LE(HOST_KART + index, 0);
  if (b[8] === 0x4b) b[8] = 0x43 | index << 3;
  else if (bytes.startsWith("ebd3756d", 8)) writeBits(b, 12 * 8 + 3, 4, index + 1);
  return b.toString("hex");
}
