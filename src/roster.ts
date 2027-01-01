// Protocol 5 port 100: the players everyone must agree on. One bit for each of them (u32: 3 for two players,
// 7 for three), whether it is still open (u8), then for each
// player its variable id (16 bits) and a state (2 bits), least significant bit first. 64 bytes.
export interface Roster { mask: number; open: boolean; members: number[] }

export const everyone = (members: number[]) => (1 << members.length) - 1;

export function writeRoster(r: Roster): Buffer {
  let bits = 0n;
  r.members.forEach((id, i) => { bits |= BigInt(id) << BigInt(i * 18); });
  const b = Buffer.alloc(64);
  b.writeUInt32LE(r.mask, 0);
  b[4] = r.open ? 1 : 0;
  for (let i = 5; bits; i++, bits >>= 8n) b[i] = Number(bits & 0xffn);
  return b;
}

export function readRoster(b: Buffer): Roster {
  let bits = 0n;
  for (let i = Math.min(b.length, 64) - 1; i >= 5; i--) bits = bits << 8n | BigInt(b[i]!);
  const members: number[] = [];
  for (; bits; bits >>= 18n) if (bits & 0xffffn) members.push(Number(bits & 0xffffn));
  return { mask: b.readUInt32LE(0), open: b[4] === 1, members };
}
