import { EventEmitter } from "node:events";
import { EVENT_NAMES, gameEvent, kartOf, kartStates } from "./decode.ts";
import type { KartState } from "./decode.ts";
import type { Message } from "./pia.ts";
import { Ranking } from "./ranking.ts";

export interface Sample extends KartState { t: number; place: number | null }
export interface RaceEvent { t: number; kart: number | null; human: boolean; name: string; type: string; payload: string }

const MIN_KARTS = 3, IDLE_MS = 5000, MOVING = 3, STILL = 1, STILL_MS = 2000;
const BREAK = 2, BREAK_DELAY_MS = 1000, MAX_PENDING = 1000;

// One room's traffic turned into races. Times are in ms from the go signal, negative before it.
export class RaceTracker extends EventEmitter<{
  start: [startedAt: number];
  sample: [Sample];
  event: [RaceEvent];
  end: [duration: number];
}> {
  private last = new Map<number, KartState>();
  private grid = new Map<number, KartState>();
  private ranking = new Ranking();
  private seen = new Set<string>();
  private pending: { at: number; states: KartState[] }[] = [];
  private pendingEvents: { at: number; event: RaceEvent }[] = [];
  private lastBatch = 0;
  private go: number | null = null;
  private active = false;
  private onGrid = false;
  private stillSince = 0;
  private rolling: number | null = null;

  message(at: number, sender: number, m: Message): void {
    this.tick(at);
    const states = kartStates(m);
    if (states.length >= MIN_KARTS || (this.active && states.length)) this.batch(at, states);
    const e = gameEvent(m);
    if (!e || !this.active) return;
    const id = `${sender}:${e.seq}`;
    if (this.seen.has(id)) return;
    this.seen.add(id);
    const who = kartOf(e.entity);
    const event = { t: 0, kart: who?.kart ?? null, human: who?.human ?? false, name: EVENT_NAMES[e.type] ?? "unknown", type: e.type, payload: e.payload };
    if (this.go === null) this.pendingEvents.push({ at, event });
    else this.emit("event", { ...event, t: at - this.go });
  }

  tick(at: number): void {
    if (this.active && at - this.lastBatch > IDLE_MS) this.finish();
  }

  finish(): void {
    if (this.active && this.go !== null) this.emit("end", this.lastBatch - this.go);
    this.active = false;
    this.go = null;
    this.onGrid = false;
    this.rolling = null;
    this.last.clear();
    this.grid.clear();
    this.seen.clear();
    this.pending = [];
    this.pendingEvents = [];
    this.ranking = new Ranking();
  }

  private batch(at: number, states: KartState[]): void {
    this.active = true;
    if (states.length >= MIN_KARTS) this.lastBatch = at;
    if (this.go !== null) { this.publish(at, states); return; }
    this.pending.push({ at, states });
    if (this.pending.length > MAX_PENDING) this.pending.shift();
    // The karts also move during the presentation: the grid is where they all stay still, just before driving off.
    let moving = 0;
    for (const s of states) this.last.set(s.kart, s);
    for (const [k, s] of this.last) {
      const g = this.grid.get(k);
      const d = g ? Math.hypot(s.x - g.x, s.y - g.y, s.z - g.z) : Infinity;
      if (d > MOVING) moving++;
      if (d > STILL && !this.onGrid) {
        this.grid = new Map(this.last);
        this.stillSince = at;
        break;
      }
    }
    if (!this.onGrid) {
      this.onGrid = this.last.size >= MIN_KARTS && at - this.stillSince > STILL_MS;
      this.pending = [];
      return;
    }
    if (moving < Math.max(MIN_KARTS, this.last.size / 2)) return;
    if (this.rolling === null) {
      this.rolling = at;
      this.ranking.start(this.grid, this.last);
    }
    if (!this.formationBroken(states)) return;
    // The go signal itself is not sent: karts roll in formation until it, and spread about a second later.
    this.go = Math.max(this.rolling, at - BREAK_DELAY_MS);
    this.emit("start", this.go);
    for (const p of this.pending) this.publish(p.at, p.states);
    for (const p of this.pendingEvents) this.emit("event", { ...p.event, t: p.at - this.go });
    this.pending = [];
    this.pendingEvents = [];
  }

  // Compared within one machine's karts: the other machine's are late by the network delay.
  private formationBroken(states: KartState[]): boolean {
    if (states.length < MIN_KARTS) return false;
    const moved = states.map((s) => { const g = this.grid.get(s.kart) ?? s; return [s.x - g.x, s.z - g.z] as const; });
    const mx = moved.reduce((a, m) => a + m[0], 0) / moved.length, mz = moved.reduce((a, m) => a + m[1], 0) / moved.length;
    return moved.filter((m) => Math.hypot(m[0] - mx, m[1] - mz) > BREAK).length >= Math.max(2, moved.length / 4);
  }

  private publish(at: number, states: KartState[]): void {
    for (const s of states) this.ranking.update(s.kart, s);
    const places = this.ranking.places();
    for (const s of states) this.emit("sample", { ...s, t: at - this.go!, place: places.get(s.kart) ?? null });
  }
}
