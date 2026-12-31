// What both ends of a Pia link compute the same way.
export const u16 = (v: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(v); return b; };
export const u32 = (v: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0); return b; };
export const u64 = (v: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt.asUintN(64, v)); return b; };
export const zeros = (n: number) => Buffer.alloc(n);
export const hex = (s: string) => Buffer.from(s, "hex");

// A station's constant id is its address with the middle bytes exchanged.
export const constantId = (ip: number) => { const b = u32(ip); return Buffer.from([b[0]!, b[2]!, b[3]!, b[1]!, 0, 2, 0, 0]); };

// The session number every packet's nonce depends on: CRC-64/XZ of the room's public id without its first byte.
export function sessionNumber(id: Buffer): Buffer {
  let crc = 0xffffffffffffffffn;
  for (const byte of id) {
    crc ^= BigInt(byte);
    for (let i = 0; i < 8; i++) crc = crc & 1n ? (crc >> 1n) ^ 0xc96c5795d7870f42n : crc >> 1n;
  }
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(crc ^ 0xffffffffffffffffn);
  return out;
}
