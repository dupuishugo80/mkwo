import { writeBits } from "./courses.ts";

const MODES = ["race", "balloons", "bombs"], CLASSES = ["50cc", "100cc", "150cc", "mirror"], CPU = ["none", "easy", "normal", "hard"];
const ITEMS = { normal: 1, explosive: 3 };
export interface Rules { mode: string; class: string; teams: number; items: keyof typeof ITEMS; cpu: string; races: number; pause: number }
export const DEFAULT_RULES: Rules = { mode: "race", class: "150cc", teams: 1, items: "normal", cpu: "none", races: 3, pause: 60 };

const index = (list: string[], value: string, what: string) => {
  const i = list.indexOf(value);
  if (i < 0) throw new Error(`${what}: ${value} is not one of ${list.join(", ")}`);
  return i;
};

// Writes the rules in the recorded host's message (b:100, b8360000 then these fields). The game shows its own default for
// a number of races or a pause (seconds) its menu does not offer.
export function writeRules(m: Buffer, r: Rules): void {
  const field = (at: number, count: number, value: number) => writeBits(m, 32 + at, count, value);
  if (![1, 2, 3, 4].includes(r.teams)) throw new Error(`teams: ${r.teams} is not 1 to 4`);
  if (!(r.items in ITEMS)) throw new Error(`items: ${r.items} is not one of ${Object.keys(ITEMS).join(", ")}`);
  field(3, 2, index(MODES, r.mode, "mode")), field(7, 3, r.teams), field(11, 2, index(CPU, r.cpu, "cpu"));
  field(14, 2, index(CLASSES, r.class, "class")), field(17, 9, r.pause), field(27, 6, r.races), field(36, 3, ITEMS[r.items]);
}
export const isRules = (m: Buffer) => m.length === 10 && m.readUInt32BE(0) === 0xb8360000 && (m[4]! & 7) === 6;
