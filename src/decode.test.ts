import assert from "node:assert/strict";
import { test } from "node:test";
import { readBits, writeBits } from "./courses.ts";
import { kartStates, moveKart, setPlayers, holdAt, sectionOf } from "./decode.ts";

test("a kart can be moved without touching the rest of the message", () => {
  const data = Buffer.alloc(90);
  writeBits(data, 0, 1, 1), writeBits(data, 1, 11, 600), writeBits(data, 13, 16, 1000), writeBits(data, 112, 32, 0xdeadbeef);
  const m = { protocol: 5, port: 0x65, data }, after = data.toString("hex", 14);
  moveKart(m, 1001, [1, 2, 3]);
  assert.equal(kartStates(m)[0]!.x, -9999);
  moveKart(m, 1000, [20000, 0, -500]);
  assert.deepEqual(kartStates(m), [{ kart: 0, human: true, x: 20000, y: 0, z: -500 }]);
  assert.equal(data.toString("hex", 14), after);
});

test("the players of the room are written in the session's object, wherever it is", () => {
  const data = Buffer.alloc(60), m = { protocol: 5, port: 0x65, data };
  writeBits(data, 0, 1, 1), writeBits(data, 1, 11, 50), writeBits(data, 13, 16, 1000);
  writeBits(data, 62, 1, 1), writeBits(data, 63, 11, 150), writeBits(data, 75, 16, 0x1b5c);
  const before = Buffer.from(data);
  setPlayers(m, 0b111);
  writeBits(before, 168, 3, 7);
  assert.equal(data.toString("hex"), before.toString("hex"));
});

test("the host's kart is held at the start of a section, in both forms of a record", () => {
  for (const longer of [0, 22]) {
    const data = Buffer.alloc(70), m = { protocol: 5, port: 0x65, data };
    writeBits(data, 0, 1, 1), writeBits(data, 1, 11, 500 + longer), writeBits(data, 13, 16, 1000);
    writeBits(data, 325 + longer, 6, 0b101000), writeBits(data, 467 + longer, 7, 68), writeBits(data, 491 + longer, 5, 21);
    holdAt(m, 1000, 65);
    assert.equal(sectionOf(m, 1000), null);
    assert.equal(readBits(data, 467 + longer, 7), 68);
    writeBits(data, 474 + longer, 6, 4);
    assert.equal(sectionOf(m, 1000), 68);
    assert.equal(sectionOf(m, 1001), null);
    holdAt(m, 1000, 65);
    assert.deepEqual([sectionOf(m, 1000), readBits(data, 491 + longer, 5), readBits(data, 474 + longer, 6)], [65, 8, 4]);
  }
});
