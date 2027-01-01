import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmLeft, DEPARTURE, departure, relayed } from "./departure.ts";

test("a departure, as a real host tells it", () => {
  const real = Buffer.alloc(210);
  real.write("060006000600c90000010000000000000000000136812af00000000000000000000000000000fffe52ed00020000fffe0000fffe0000fffe0000fffe0000fffe0001", "hex");
  assert.equal(departure(DEPARTURE, 6, 6, [0x2af0, 0x3681], 0x52ed, 2).toString("hex"), real.toString("hex"));
});

test("the answer to a guest that reports a departure, as a real host gives it", () => {
  const report = Buffer.from("07a97702fe0002000000010100000b010004a97703fe0002000057d20002ffff020101", "hex");
  assert.equal(confirmLeft(report, 0xa9fe7701, 3).toString("hex"), "08a97701fe0002000000000001000301a97703fe0002000057d2");
});

test("the last message of the one who left, as a real host passes it on", () => {
  assert.equal(relayed(Buffer.from("0000020002000d0000ea0300000686d80e531f000000", "hex"), 0x52ed).toString("hex"), "0400020002000d52edea0300000686d80e531f000000");
});
