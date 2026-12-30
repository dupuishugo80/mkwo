import assert from "node:assert/strict";
import { test } from "node:test";
import { ReliableStream } from "./reliable.ts";

const pair = () => [new ReliableStream(8, 100, 0, 1), new ReliableStream(8, 100, 1, 0)] as const;

test("messages arrive once and in order over a link that loses, repeats and reorders", () => {
  const [host, guest] = pair(), got: number[] = [];
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 300; i++) { const b = Buffer.alloc(2); b.writeUInt16BE(i); host.push(b); }
  for (let now = 0; now < 60000 && host.unacknowledged; now += 50) {
    const there = host.due(now).slice(0, 40).filter(() => random() > 0.3).sort(() => random() - 0.5);
    for (const m of [...there, ...there.slice(0, 2)]) for (const d of guest.receive(m.data)) got.push(d.readUInt16BE(0));
    for (const m of guest.due(now)) if (random() > 0.3) host.receive(m.data);
  }
  assert.equal(host.unacknowledged, 0);
  assert.deepEqual(got, [...Array(300).keys()]);
});

test("the bytes are the game's", () => {
  const [host] = pair();
  host.push(Buffer.from("000000000000090000620f34856500000001", "hex"));
  assert.equal(host.due(0)[0]!.data.toString("hex"), "0f0012fff0fff00700000002000000000000090000620f34856500000001");
  const guestFirst = Buffer.from("0f0011fff0fff00700000001ca00000002000800f80ba0a71601002000", "hex");
  assert.equal(host.receive(guestFirst).length, 1);
  assert.ok(host.due(1)[0]!.data.toString("hex").startsWith("000096fff0fff00700000002000802000000fff0" + "00".repeat(16) + "fff1"));
});
