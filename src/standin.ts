// A player who leaves during a series is replaced by the computer until it ends. Its kart is ours to run, as on a real host:
// it has a place on the grid, a driver, a vehicle, and follows our own kart through the loading and the finish.
import { hex } from "./link.ts";
import { CPU_KART, HOST_KART } from "./players.ts";

const COURSE = "5c1b00009d3dc6f3", KART_READY = "ebd3756d", KART_STATE = "0686d80e", CHOICE = /^d00700000000[c4]000$/;
// As a real host described the one it chose: Mario.
const DRIVER = "5c1b0000007c57e91145fe96", MARIO = "410f33d5ef30001ed0a5b987", VEHICLE = "bec300780c7a98a90e5d9a7b1815aa0809000000000000001005";

// 11:100: the loading begins. Our stand-ins are announced then: our agreement to the game's own announcement only counts after.
export const LOADING = "c80000002800";
// 8:100: our own loading is over.
export const LOADED = "581b0000e9d5e7d7";
// 11:100: said when a player leaves before the race. 8 was said with three players, 7 once one had left.
export const ONE_LESS = hex("b8360000007000000000");

// 8:100, just before the course is given: who drives in the place of player `index`.
export function driver(stream: string, line: Buffer, index: number): Buffer | null {
  if (stream !== "8:100" || !line.toString("hex", 9).startsWith(COURSE)) return null;
  const b = Buffer.concat([line.subarray(0, 9), hex(DRIVER), Buffer.from([(index + 1) << 3 | 2]), hex(MARIO)]);
  b.writeUInt16BE(line.readUInt16BE(3) - 1, 3), b.writeUInt16BE(b.length - 9, 5);
  return b;
}

// 11:100: the character and vehicle of a kart. In the middle of a race they must stay those of the player who left:
// a game told of others never finishes changing them, and gives up after 60 s.
export function vehicle(kart: number, look?: Buffer): Buffer {
  const b = Buffer.concat([kartId(kart), hex(`0000${VEHICLE}`)]);
  look?.copy(b, 8);
  return b;
}

// The character and vehicle in what a player says of its own kart.
export const lookOf = (said: Buffer) => said.length >= 18 && said.toString("hex", 2, 8) === `0000${VEHICLE.slice(0, 8)}` ? Buffer.from(said.subarray(8, 18)) : undefined;

// What we say of our own kart, said of the one that stands in for player `index`.
export function follow(stream: string, line: Buffer, index: number): Buffer | null {
  const b = Buffer.from(line);
  if (stream === "11:100" && CHOICE.test(line.toString("hex"))) return kartId(CPU_KART + index).copy(b, 0), b;
  if (stream !== "8:100" || line.length < 22 || line[0] !== 0 || line.readUInt32LE(9) !== HOST_KART) return null;
  const what = line.toString("hex", 13, 17);
  if (what === KART_READY) b[21] = (index + 1) << 3;
  else if (what === KART_STATE) b[17] = b[17]! | index << 3;
  else return null;
  b.writeUInt32LE(CPU_KART + index, 9);
  return b;
}

function kartId(kart: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(kart * 2);
  return b;
}
