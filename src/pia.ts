import { createCipheriv, createDecipheriv } from "node:crypto";
import { zstdDecompressSync } from "node:zlib";

const MAGIC = 0x32ab9864;
const HEADER = 29;
const ZSTD = 0xfd2fb528;

export interface Message {
  protocol: number;
  port: number;
  data: Buffer;
}

export function decrypt(packet: Buffer, key: Buffer, ivPrefix: Buffer): Buffer | null {
  if (packet.length <= HEADER || packet.readUInt32BE(0) !== MAGIC || !(packet[4]! & 0x80)) return null;
  const iv = Buffer.concat([ivPrefix, packet.subarray(13, 21)]);
  const decipher = createDecipheriv("aes-128-gcm", key, iv, { authTagLength: 8 });
  decipher.setAuthTag(packet.subarray(21, HEADER));
  try {
    const plain = Buffer.concat([decipher.update(packet.subarray(HEADER)), decipher.final()]);
    return plain.subarray(0, Math.max(0, plain.length - (packet[5]! >> 4) - packet[12]!));
  } catch {
    return null;
  }
}

// Each message starts with a presence byte (1 flags, 2 size, 4 protocol, 8 port);
// an absent field keeps the previous message's value.
export function splitMessages(plain: Buffer): Message[] {
  const b = plain.length > 4 && plain.readUInt32LE(0) === ZSTD ? zstdDecompressSync(plain) : plain;
  const out: Message[] = [];
  let i = 0, size = 0, protocol = 0, port = 0;
  while (i < b.length) {
    const has = b[i++]!;
    if (has > 15) break;
    const need = (has & 1) + (has & 2) + ((has >> 2) & 1) + ((has >> 3) & 1);
    if (i + need > b.length) break;
    if (has & 1) i++;
    if (has & 2) { size = b.readUInt16BE(i); i += 2; }
    if (has & 4) protocol = b[i++]!;
    if (has & 8) port = b[i++]!;
    if (!size || i + size > b.length) break;
    out.push({ protocol, port, data: b.subarray(i, i + size) });
    i += size;
  }
  return out;
}

export interface Outgoing extends Message {
  flags?: number;
}

// The packet key is one AES block of the room's public session id under the game's fixed key.
export function sessionKey(fixedKey: Buffer, networkSessionId: Buffer): Buffer {
  const cipher = createCipheriv("aes-128-ecb", fixedKey, null);
  cipher.setAutoPadding(false);
  return cipher.update(networkSessionId);
}

// Header: magic, 0x90, padding << 4 | kind (2 before the peer is connected), destination, source, sequence, suffix
// length, nonce, tag. The suffix, between the messages and the 0xff padding, lists the variable ids of the receivers.
export function encrypt(
  messages: Outgoing[], key: Buffer, ivPrefix: Buffer, nonce: Buffer,
  to: { destination: number; source: number; sequence: number; receivers: number[] },
): Buffer {
  const parts: Buffer[] = [];
  for (const m of messages) {
    const head = Buffer.from([15, m.flags ?? 0, 0, 0, m.protocol, m.port]);
    head.writeUInt16BE(m.data.length, 2);
    parts.push(head, m.data);
  }
  const suffix = Buffer.alloc(to.receivers.length * 2);
  to.receivers.forEach((id, i) => suffix.writeUInt16BE(id, i * 2));
  parts.push(suffix);
  const size = parts.reduce((n, p) => n + p.length, 0);
  const pad = -size & 15;
  const plain = Buffer.concat([...parts, Buffer.alloc(pad, 0xff)]);
  const header = Buffer.alloc(HEADER);
  header.writeUInt32BE(MAGIC, 0);
  header[4] = 0x90;
  header[5] = pad << 4 | (to.receivers.length ? 0 : 2);
  header.writeUInt16BE(to.destination, 6);
  header.writeUInt16BE(to.source, 8);
  header.writeUInt16BE(to.sequence, 10);
  header[12] = suffix.length;
  nonce.copy(header, 13);
  const cipher = createCipheriv("aes-128-gcm", key, Buffer.concat([ivPrefix, nonce]), { authTagLength: 8 });
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  cipher.getAuthTag().copy(header, 21, 0, 8);
  return Buffer.concat([header, body]);
}
