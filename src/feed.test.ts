import assert from "node:assert/strict";
import { createCipheriv } from "node:crypto";
import { test } from "node:test";
import { gameEvent, kartStates } from "./decode.ts";
import { FeedReader, KEY, PKT } from "./feed.ts";
import type { Message } from "./pia.ts";

const key = Buffer.alloc(16, 7), prefix = Buffer.from("d4c9a355", "hex"), counter = Buffer.from("0102030405060708", "hex");

function record(entity: number, x: number, y: number, z: number): string {
  const lsb = (v: number, n: number) => Array.from({ length: n }, (_, i) => Math.floor(v / 2 ** i) % 2).join("");
  const body = "0" + lsb(entity, 16) + "0".repeat(17) + [x, y, z].map((v) => lsb((v + 9999) * 128, 22)).join("");
  return "1" + lsb(500, 11) + body.padEnd(500, "0");
}
const pack = (s: string) => Buffer.from(s.match(/.{1,8}/g)!.map((b) => parseInt([...b.padEnd(8, "0")].reverse().join(""), 2)));

function packet(plain: Buffer): Buffer {
  const c = createCipheriv("aes-128-gcm", key, Buffer.concat([prefix, counter]), { authTagLength: 8 });
  const sealed = Buffer.concat([c.update(plain), c.final()]);
  const data = Buffer.concat([Buffer.from("32ab98649000000100000000 00".replace(" ", ""), "hex"), counter, c.getAuthTag(), sealed]);
  const h = Buffer.alloc(24);
  h.writeUInt32LE(PKT, 0); h[4] = 1; h.writeBigUInt64LE(5_000_000n, 12); h.writeUInt32LE(data.length, 20);
  return Buffer.concat([h, data]);
}

function read(feed: Buffer, step: number) {
  const got: { at: number; sender: number; m: Message }[] = [];
  const r = new FeedReader((at, sender, m) => got.push({ at, sender, m }));
  for (let i = 0; i < feed.length; i += step) r.write(feed.subarray(i, i + step));
  return { got, stats: r.stats };
}

const batch = pack(record(1001, 60.5, 330, -1026.25) + record(1103, -10, 0, 12.5));
const size = Buffer.alloc(2);
size.writeUInt16BE(batch.length);
const plain = Buffer.concat([Buffer.from([0x0e]), size, Buffer.from([5, 0x65]), batch, Buffer.alloc(5, 0xff)]);
const keyRecord = Buffer.concat([Buffer.from(new Uint32Array([KEY]).buffer), key, prefix]);

test("a feed cut anywhere gives the same karts", () => {
  for (const step of [1, 7, 4096]) {
    const { got } = read(Buffer.concat([keyRecord, packet(plain)]), step);
    assert.equal(got.length, 1);
    assert.equal(got[0]!.at, 5000);
    assert.deepEqual(kartStates(got[0]!.m), [
      { kart: 1, human: true, x: 60.5, y: 330, z: -1026.25 },
      { kart: 3, human: false, x: -10, y: 0, z: 12.5 },
    ]);
  }
});

test("a changed packet is refused", () => {
  const p = packet(plain);
  p[p.length - 1]! ^= 1;
  const { got, stats } = read(Buffer.concat([keyRecord, p]), 4096);
  assert.equal(got.length, 0);
  assert.equal(stats.unreadable, 1);
});

test("something else than a feed is refused", () => {
  assert.throws(() => read(Buffer.from("GET / HTTP/1.1\r\n\r\n"), 4096));
});

test("an event of the capture is named", () => {
  const data = Buffer.from("07001a00310031070000000100003d003d00110000e9030000208dad7b4b1f000018366e0100", "hex");
  const e = gameEvent({ protocol: 8, port: 0x64, data })!;
  assert.equal(e.entity, 1001);
  assert.equal(e.type, "208dad7b");
});
