import assert from "node:assert/strict";
import { test } from "node:test";
import { everyone, readRoster, writeRoster } from "./roster.ts";

test("the roster of the capture", () => {
  const b = Buffer.alloc(64);
  b.write("03000000015e0b5835", "hex");
  assert.deepEqual(readRoster(b), { mask: 3, open: true, members: [0x0b5e, 0x0d56] });
  assert.deepEqual(writeRoster(readRoster(b)), b);
});

test("a full room", () => {
  const r = { mask: 9, open: false, members: [0xffff, 1, 0x8000, 0x1234, 5, 6, 7, 0xabcd] };
  assert.deepEqual(readRoster(writeRoster(r)), r);
});

test("the mask has a bit for each player, whatever happened before", () => {
  assert.deepEqual([[1, 2], [1, 2, 3], [1, 2, 3, 4]].map(everyone), [3, 7, 15]);
});
