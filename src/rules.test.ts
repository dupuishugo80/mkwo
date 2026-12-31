import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_RULES, isRules, writeRules } from "./rules.ts";

const recorded = "b8360000c6a4791c1000", withCpu = "b8360000c6ac791c1000";
const write = (changes: object) => { const m = Buffer.from(recorded, "hex"); writeRules(m, { ...DEFAULT_RULES, ...changes }); return m.toString("hex"); };

test("the recorded rules are found again", () => {
  assert.ok(isRules(Buffer.from(recorded, "hex")));
  assert.ok(!isRules(Buffer.from("b836000000051000000000", "hex")));
  assert.equal(write({}), recorded);
  assert.equal(write({ cpu: "easy" }), withCpu);
  assert.equal(write({ class: "50cc" }), "b8360000c624791c1000");
  assert.equal(write({ items: "explosive" }), "b8360000c6a4791c3000");
  assert.equal(write({ teams: 3 }), "b8360000c6a5791c1000");
});

test("unknown rules are refused", () => assert.throws(() => write({ class: "200cc" }), /200cc/));
