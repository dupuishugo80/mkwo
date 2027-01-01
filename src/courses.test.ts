import assert from "node:assert/strict";
import { test } from "node:test";
import { CourseVote, murmur3, readBits, readVote, rewrite, writeBits, type Course } from "./courses.ts";

const A = "InterStageEx1_ToadFactoryToSFCMarioCircuit_A_00", B = "InterStageEx2_ToadFactoryToCave_A_00", C = "InterStageEx2_ToadFactoryToBigTree_A_00";
const courses: Course[] = [{ name: A, from: 1, to: 2 }, { name: B, from: 1, to: 3 }, { name: C, from: 1, to: 4 },
  ...["x", "y", "z", "w"].map((name) => ({ name, from: 3, to: 1 }))];
const inOrder = () => 0;
const hex = (s: string) => Buffer.from(s, "hex");
const PROPOSALS = "0000040006002000005c1b000085f2a59202000000e0661c009b30bf2b3522fc910cb91907c01e0500";
const VOTE = "0000050005001200005c1b0000d249a2be0200000010809b71006c", RESULT = "0000100010001200005c1b00000e8236050200000010dc8c036003";

test("course ids are the recorded ones", () => {
  assert.deepEqual([A, B, C].map(murmur3), [0xd800e337, 0x6a577e61, 0x8648fe11]);
});

test("bits", () => {
  const b = Buffer.alloc(8, 0xff);
  writeBits(b, 5, 32, 0x80000001);
  assert.equal(readBits(b, 5, 32), 0x80000001);
  assert.deepEqual([readBits(b, 0, 5), readBits(b, 37, 27)], [0x1f, 0x7ffffff]);
});

test("the same choices give the recorded messages", () => {
  const vote = new CourseVote(courses, inOrder), m = hex(PROPOSALS);
  m.fill(0, 22, 38);
  rewrite(m, vote, 0);
  assert.equal(m.subarray(0, 38).toString("hex"), PROPOSALS.slice(0, 76));
  assert.deepEqual(readVote(hex(VOTE)), { player: 2, course: 0xd800e337 });
  vote.vote(2, 0xd800e337);
  const r = hex(RESULT);
  r[21] = 0;
  rewrite(r, vote, 0);
  assert.equal(r.toString("hex"), RESULT);
  for (const s of ["000015002e001800005c1b00009d3dc6f302000000b81907c0164280c740050000", "0000300030001600005c1b00006f829a2e02000000b81907c006000c000000"]) {
    const n = hex(s);
    writeBits(n, 17 * 8 + 35, 32, 0), rewrite(n, vote, 0);
    assert.equal(n.toString("hex"), s);
  }
});

test("the host repeats a vote that does not count, the next trips leave from the last finish", () => {
  const vote = new CourseVote(courses, inOrder);
  vote.propose(), vote.vote(2, 0x6a577e61);
  const own = hex("00000e000e001200005c1b0000d249a2be02000000088030bf2b35");
  rewrite(own, vote, 0);
  assert.deepEqual(readVote(own), { player: 1, course: 0x6a577e61 });
  assert.equal(vote.votes.size, 1);
  assert.equal(vote.decide().player, 2);
  assert.ok(vote.propose().every((c) => c.from === 3));
});

test("without any vote, chance decides", () => {
  const vote = new CourseVote(courses, inOrder);
  vote.propose();
  assert.deepEqual(vote.decide(), { player: 1, course: courses[0] });
});

test("a vote for the random choice, or none, gives the course the players are shown", () => {
  const last = () => 0.99;
  for (const votes of [[], [[2, 0]]] as [number, number][][]) {
    const vote = new CourseVote(courses, last), proposed = vote.propose()[0];
    for (const [player, course] of votes) vote.vote(player, course);
    assert.equal(vote.decide().course, proposed);
  }
});

test("the vote ends 30 seconds after it opens, on the session's clock", () => {
  for (const [recorded, clock] of [["0000040006002000005c1b000085f2a59202000000e0661c009b30bf2b3522fc910cb91907c01e0500", 133.76], ["00005f005f002000005c1b000085f2a59202000000e0ec47f19d104f317290925bc208f11423d71200", 572.88]] as const) {
    const m = Buffer.from(recorded, "hex"), ends = readBits(m, 307, 21);
    assert.equal(ends, Math.floor(clock + 30));
    rewrite(m, new CourseVote(courses), clock);
    assert.equal(readBits(m, 307, 21), ends);
  }
});
