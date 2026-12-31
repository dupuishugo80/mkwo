import assert from "node:assert/strict";
import { test } from "node:test";
import { Recorder } from "./recorder.ts";
import { Store } from "./store.ts";

test("a race of our room is stored with its course, places and times", () => {
  let now = 1000;
  const store = new Store(":memory:"), r = new Recorder(store, () => now);
  r.finished(1, "before the start");
  r.start(10000, "A → B");
  now = 11000;
  r.moved({ kart: 1, human: true, x: 1, y: 2, z: 3 }), r.moved({ kart: 1, human: true, x: 1, y: 2, z: 3 });
  now = 71000;
  r.finished(2, "Zoé"), r.finished(2, "Zoé");
  now = 72500;
  r.finished(1, "Ana");
  r.end(), r.finished(3, "too late");
  const [race] = store.races() as { id: number; course: string; winner: string; duration: number }[];
  assert.deepEqual([race!.course, race!.winner, race!.duration], ["A → B", "Zoé", 61500]);
  const { results, samples } = store.race(race!.id) as { results: object[]; samples: unknown[] };
  assert.deepEqual(results.map((x) => ({ ...x })), [{ place: 1, kart: 2, player: "Zoé", time: 60000 }, { place: 2, kart: 1, player: "Ana", time: 61500 }]);
  assert.equal(samples.length, 1);
  store.close();
});
