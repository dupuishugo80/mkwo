import assert from "node:assert/strict";
import { test } from "node:test";
import { hex } from "./link.ts";
import { driver, follow, lookOf, vehicle } from "./standin.ts";

test("the computer stands in for a player as a real host says it", () => {
  const course = hex("00001c0036001800005c1b00009d3dc6f30200000010c17061114280d0ab060000");
  assert.equal(driver("8:100", course, 2)!.toString("hex"), "00001c0035001900005c1b0000007c57e91145fe961a410f33d5ef30001ed0a5b987");
  assert.equal(vehicle(1102).toString("hex"), "9c080000bec300780c7a98a90e5d9a7b1815aa0809000000000000001005");
  const look = lookOf(hex("d4070000bec30078cc41626f0c5d9a7b1815ea0809000000000000001007"));
  assert.equal(vehicle(1102, look).toString("hex"), "9c080000bec30078cc41626f0c5d9a7b1815aa0809000000000000001005");
  assert.equal(lookOf(hex("d407000000004000")), undefined);
  assert.equal(driver("8:100", hex("0000330033000d0000e8030000ebd3756d0200000008"), 2), null);
});

test("its kart follows ours", () => {
  const said = (stream: string, line: string) => follow(stream, hex(line), 2)?.toString("hex");
  assert.equal(said("8:100", "0000330033000d0000e8030000ebd3756d0200000008"), "0000330033000d00004e040000ebd3756d0200000018");
  assert.equal(said("8:100", "0000340034000d0000e80300000686d80e431f000000"), "0000340034000d00004e0400000686d80e531f000000");
  assert.equal(said("8:100", "0000580058000d0000e80300000686d80e431f000008"), "0000580058000d00004e0400000686d80e531f000008");
  assert.equal(said("11:100", "d00700000000c000"), "9c0800000000c000");
  assert.equal(said("8:100", "000032003200140000581b0000e9d5e7d71145fe960a0000e097394205"), undefined);
});
