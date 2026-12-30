import assert from "node:assert/strict";
import { test } from "node:test";
import { readObjects, writeObjects } from "./objects.ts";

test("the object lists of the capture", () => {
  const one = Buffer.from("000000000000090000620f34856500000001", "hex");
  assert.deepEqual(readObjects(one), [{ id: 101, state: 1 }]);
  assert.deepEqual(writeObjects(0, readObjects(one)), one);
  const five = Buffer.from("0000010001001a0000620f34850a000000a20f000088b5010020d7060080651b000002", "hex");
  assert.deepEqual(readObjects(five).map((o) => [o.id, o.state]), [[10, 2], [1000, 2], [7000, 2], [7004, 2], [7013, 2]]);
  assert.deepEqual(writeObjects(1, readObjects(five)), five);
});
