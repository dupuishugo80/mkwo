import assert from "node:assert/strict";
import { test } from "node:test";
import { readBits, writeBits } from "./courses.ts";
import { kartStates, moveKart, asComputer, emptyKart, setPlayers, holdAt, sectionOf } from "./decode.ts";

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

test("a kart is handed over to the computer, in both forms of a record and of the message", () => {
  const body = (b: Buffer, from: number, count: number) => Array.from({ length: count }, (_, i) => readBits(b, from + i, 1)).join("");
  for (const [from, longer] of [[29, 0], [29, 1], [17, 0], [17, 1]] as const) {
    const b = Buffer.alloc(90);
    if (from === 29) writeBits(b, 0, 1, 1), writeBits(b, 1, 11, 500);
    writeBits(b, from - 16, 16, 1000), writeBits(b, from + 46, 32, 0xdeadbeef), writeBits(b, from + 240, 1, longer), writeBits(b, from + 242, 1, 1);
    const out = asComputer(b, 1102);
    assert.deepEqual([readBits(out, 0, 1), readBits(out, 1, 16), readBits(out, 17 + 46, 32)], [0, 1102, 0xdeadbeef]);
    assert.equal(body(out, 17 + 240, 8), longer ? "11100001" : "11000001");
  }
});

test("a kart not on the track yet", () => assert.equal(emptyKart(1102).toString("hex"), "9c0800000080010000000000"));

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
