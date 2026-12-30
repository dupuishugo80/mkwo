import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { decrypt, encrypt, splitMessages } from "./pia.ts";

const key = randomBytes(16), prefix = randomBytes(4);

test("a packet we write is read back, whatever its padding", () => {
  for (let n = 1; n < 40; n++) for (const receivers of [[], [0x0d56], [0x0d56, 0x1268]]) {
    const messages = [{ protocol: 1, port: 0, data: randomBytes(n) }, { protocol: 8, port: 100, data: randomBytes(3) }];
    const packet = encrypt(messages, key, prefix, randomBytes(8), { destination: 1, source: 2, sequence: 3, receivers });
    assert.equal((packet.length - 29) % 16, 0);
    assert.equal(packet[12], receivers.length * 2);
    assert.deepEqual(splitMessages(decrypt(packet, key, prefix)!), messages);
  }
});

test("the receivers follow the messages, before the padding", () => {
  const packet = encrypt([{ protocol: 1, port: 0, data: Buffer.alloc(37) }], key, prefix, randomBytes(8),
    { destination: 0x0d56, source: 2, sequence: 1, receivers: [0x0d56] });
  assert.equal(packet.length, 77);
  assert.equal(packet[5]! >> 4, 3);
});
