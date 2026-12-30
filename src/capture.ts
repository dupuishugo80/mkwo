import { readFileSync } from "node:fs";
import { KEY, PKT } from "./feed.ts";

export interface FeedRecord { at: number; bytes: Buffer }

// A lab capture (netcap's .cap and netkeys' .txt) as feed records.
export function readCapture(capFile: string, keyFile: string): { keys: Buffer[]; packets: FeedRecord[] } {
  const keys: Buffer[] = [];
  for (const [, key, iv] of readFileSync(keyFile, "utf8").matchAll(/gcm key=(\w{32}) iv=(\w{8})/g)) {
    if (iv === "00000000") continue;
    const head = Buffer.alloc(4);
    head.writeUInt32LE(KEY);
    keys.push(Buffer.concat([head, Buffer.from(key! + iv!, "hex")]));
  }
  const b = readFileSync(capFile);
  const packets: FeedRecord[] = [];
  for (let i = 0; i + 24 <= b.length && b.readUInt32LE(i) === PKT;) {
    const end = i + 24 + b.readUInt32LE(i + 20);
    if (end > b.length) break;
    packets.push({ at: Number(b.readBigUInt64LE(i + 12)) / 1000, bytes: b.subarray(i, end) });
    i = end;
  }
  return { keys, packets };
}
