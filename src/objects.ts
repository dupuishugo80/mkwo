// Protocol 8 port 101: the objects both sides must have created before going on. Each entry is an object id (32 bits)
// and a state (2 bits), least significant bit first: 1 "I created it", 2 the host's agreement, 0 "not one of mine".
export interface ObjectState { id: number; state: number }

const HASH = "620f3485";

export function readObjects(b: Buffer): ObjectState[] {
  if (b.length < 13 || b[0] !== 0 || b.toString("hex", 9, 13) !== HASH) return [];
  let bits = 0n;
  for (let i = b.length - 1; i >= 13; i--) bits = bits << 8n | BigInt(b[i]!);
  return Array.from({ length: Math.floor((b.length - 13) * 8 / 34) }, () => {
    const entry = { id: Number(bits & 0xffffffffn), state: Number(bits >> 32n & 3n) };
    bits >>= 34n;
    return entry;
  });
}

export function writeObjects(counter: number, objects: ObjectState[]): Buffer {
  let bits = 0n;
  objects.forEach((o, i) => { bits |= (BigInt(o.state) << 32n | BigInt(o.id)) << BigInt(i * 34); });
  const b = Buffer.alloc(13 + Math.ceil(objects.length * 34 / 8));
  b.writeUInt16BE(counter, 1), b.writeUInt16BE(counter, 3), b.writeUInt16BE(b.length - 9, 5);
  b.write(HASH, 9, "hex");
  for (let i = 13; bits; i++, bits >>= 8n) b[i] = Number(bits & 0xffn);
  return b;
}
