import { decrypt, splitMessages } from "./pia.ts";
import type { Message } from "./pia.ts";

// What a game or a replay sends, little-endian:
//   'KEY1' key[16] ivPrefix[4]
//   'PKT1' u8 direction, u8 0, u16 port, u32 ip, u64 time_us, u32 length, bytes
export const KEY = 0x3159454b, PKT = 0x31544b50;
const KEY_SIZE = 24, PKT_HEADER = 24, MAX_PACKET = 65536;

export class FeedReader {
  private rest: Buffer = Buffer.alloc(0);
  private keys: { key: Buffer; ivPrefix: Buffer }[] = [];
  readonly stats = { packets: 0, unreadable: 0 };
  private onMessage: (at: number, sender: number, m: Message) => void;

  constructor(onMessage: (at: number, sender: number, m: Message) => void) { this.onMessage = onMessage; }

  write(chunk: Buffer): void {
    const b = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk;
    let i = 0;
    while (i + 4 <= b.length) {
      const kind = b.readUInt32LE(i);
      if (kind === KEY) {
        if (i + KEY_SIZE > b.length) break;
        this.keys.unshift({ key: Buffer.from(b.subarray(i + 4, i + 20)), ivPrefix: Buffer.from(b.subarray(i + 20, i + 24)) });
        this.keys.length = Math.min(this.keys.length, 16);
        i += KEY_SIZE;
      } else if (kind === PKT) {
        if (i + PKT_HEADER > b.length) break;
        const size = b.readUInt32LE(i + 20);
        if (size > MAX_PACKET) throw new Error("bad packet size");
        if (i + PKT_HEADER + size > b.length) break;
        const at = Number(b.readBigUInt64LE(i + 12)) / 1000;
        this.packet(at, b[i + 4]!, b.subarray(i + PKT_HEADER, i + PKT_HEADER + size));
        i += PKT_HEADER + size;
      } else throw new Error("not a race feed");
    }
    this.rest = Buffer.from(b.subarray(i));
  }

  private packet(at: number, sender: number, data: Buffer): void {
    this.stats.packets++;
    for (const { key, ivPrefix } of this.keys) {
      const plain = decrypt(data, key, ivPrefix);
      if (!plain) continue;
      for (const m of splitMessages(plain)) this.onMessage(at, sender, m);
      return;
    }
    this.stats.unreadable++;
  }
}
