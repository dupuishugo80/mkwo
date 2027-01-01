// The game names a race's course by the 32-bit murmur3 of its row in the course table ("InterStageEx1_AToB_A_00").
export interface Course { name: string; from: number; to: number; title?: string }

export function murmur3(text: string): number {
  const b = Buffer.from(text), end = b.length & ~3;
  const mix = (k: number) => { k = Math.imul(k, 0xcc9e2d51); return Math.imul((k << 15) | (k >>> 17), 0x1b873593); };
  let h = 0;
  for (let i = 0; i < end; i += 4) { h ^= mix(b.readUInt32LE(i)); h = (h << 13) | (h >>> 19); h = (Math.imul(h, 5) + 0xe6546b64) | 0; }
  if (end < b.length) h ^= mix(b.readUIntLE(end, b.length - end));
  h ^= b.length;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export function readBits(b: Buffer, at: number, count: number): number {
  let v = 0;
  for (let i = count - 1; i >= 0; i--) v = v * 2 + ((b[(at + i) >> 3]! >> ((at + i) & 7)) & 1);
  return v;
}

export function writeBits(b: Buffer, at: number, count: number, value: number): void {
  for (let i = 0; i < count; i++) {
    const byte = (at + i) >> 3, bit = 1 << ((at + i) & 7);
    b[byte] = Math.floor(value / 2 ** i) % 2 ? b[byte]! | bit : b[byte]! & ~bit;
  }
}

const pick = <T>(list: T[], count: number, random: () => number): T[] => {
  const left = [...list], out: T[] = [];
  while (left.length && out.length < count) out.push(left.splice(Math.floor(random() * left.length), 1)[0]!);
  return out;
};

// One session's choices. Like the game, it proposes three trips that leave from where the last race ended.
export class CourseVote {
  proposals: Course[] = [];
  votes = new Map<number, number>();
  chosen?: Course;
  #courses: Course[];
  #stage?: number;
  #random: () => number;

  constructor(courses: Course[], random: () => number = Math.random) { this.#courses = courses; this.#random = random; }

  propose(): Course[] {
    if (this.chosen) this.#stage = this.chosen.to;
    const stages = [...new Set(this.#courses.map((c) => c.from))];
    const from = (stage: number) => this.#courses.filter((c) => c.from === stage);
    let trips = this.#stage === undefined ? [] : from(this.#stage);
    while (trips.length < 3) trips = from(pick(stages.filter((x) => from(x).length >= 3), 1, this.#random)[0]!);
    this.votes.clear();
    return this.proposals = pick(trips, 3, this.#random);
  }

  vote(player: number, course: number): void { this.votes.set(player, course); }

  // The game waits for the host's vote too: it repeats a player's, and does not count.
  echo(): number { return [...this.votes.values()][0] ?? murmur3(this.proposals[0]!.name); }

  // One vote drawn among those cast, as the game does. A vote for none of the three is for the random choice, which the
  // proposals settle beforehand: their fourth course repeats the first. The game shows that one, so it must be ours too.
  decide(): { player: number; course: Course } {
    const [player, id] = pick([...this.votes], 1, this.#random)[0] ?? [1, 0];
    this.chosen = this.proposals.find((c) => murmur3(c.name) === id) ?? this.proposals[0]!;
    return { player, course: this.chosen };
  }
}

// The messages of object 5c1b0000 that name courses. Bit positions count from the start of the payload (after the hash).
const HEAD = 17, AT = HEAD * 8;
export const VOTING = { proposals: "5c1b000085f2a592", vote: "5c1b0000d249a2be", result: "5c1b00000e823605" };
const NAMED = ["5c1b00009d3dc6f3", "5c1b00006f829a2e", "5c1b0000e09e1925"];
const kind = (m: Buffer) => m.length > HEAD && m[0] === 0 ? m.toString("hex", 9, HEAD) : "";

export function readVote(m: Buffer): { player: number; course: number } | null {
  return kind(m) === VOTING.vote ? { player: readBits(m, AT + 35, 4), course: readBits(m, AT + 47, 32) } : null;
}

// The proposals carry the second of the session's clock when the vote should end. In a private room the game shows no
// countdown all the same, and waits for every vote.
export const VOTE_SECONDS = 30;
const DEADLINE_BIT = AT + 171, DEADLINE_BITS = 21;

// Puts the session's own courses in a message of the recorded host. `now`: the session's clock, in seconds.
export function rewrite(m: Buffer, vote: CourseVote, now: number): void {
  const type = kind(m);
  if (type === VOTING.vote) writeBits(m, AT + 47, 32, vote.echo());
  if (type === VOTING.proposals) {
    const three = vote.propose(), ids = [...three, three[0]!].map((c) => murmur3(c.name));
    ids.forEach((id, i) => writeBits(m, AT + 37 + 34 * i, 32, id));
    writeBits(m, DEADLINE_BIT, DEADLINE_BITS, Math.floor(now + VOTE_SECONDS));
  } else if (type === VOTING.result) {
    const { player, course } = vote.decide();
    writeBits(m, AT + 35, 4, player), writeBits(m, AT + 42, 32, murmur3(course.name));
  } else if (NAMED.includes(type)) writeBits(m, AT + 35, 32, murmur3(vote.chosen!.name));
}
