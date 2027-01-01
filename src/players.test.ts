import { test } from "node:test";
import assert from "node:assert/strict";
import { asGuest, maskPlayers, objectsOf } from "./players.ts";

const hex = (s: string) => Buffer.from(s, "hex");
const FIRST = "9b007d00000010004000009801d7060000000e0000a003000000", SECOND = "9b007d00000030004001009401d7060000000e0000c001000000";

test("the messages that open the first and the next sessions name every player", () => {
  for (const [recorded, three] of [[FIRST, "9b007d00000010004000009801d7060000001e0000a007000000"], [SECOND, "9b007d00000030004001009401d7060000001e0000c003000000"]] as const) {
    assert.equal(maskPlayers("11:100", hex(recorded), 0b11)!.toString("hex"), recorded);
    assert.equal(maskPlayers("11:100", hex(recorded), 0b111)!.toString("hex"), three);
  }
  assert.equal(maskPlayers("8:100", hex(FIRST), 0b111), null);
});

test("a newcomer hears of every kart, but of its own objects only", () => {
  const recorded = [{ id: 100, state: 1 }, { id: 101, state: 1 }, { id: 1001, state: 1 }];
  assert.deepEqual(objectsOf(recorded, [2], [1, 2]).map((o) => o.id), [100, 102, 1001, 1002]);
  assert.deepEqual(objectsOf(recorded, [1]), recorded);
});

test("what guest 1 says of its kart, said by guest 2", () => {
  for (const [first, second] of [["e90300000686d80e4b1f000000", "ea0300000686d80e531f000000"], ["e9030000ebd3756d0200000010", "ea030000ebd3756d0200000018"]] as const) {
    assert.equal(asGuest(first, 1), first);
    assert.equal(asGuest(first, 2), second);
  }
});
