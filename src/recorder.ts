import { EVENT_NAMES, kartOf, type GameEvent, type KartState } from "./decode.ts";
import type { Store } from "./store.ts";

const SAMPLE_MS = 90;

// Writes the races of our own room. The server gives the start and sees every finish, so times and places are its own.
export class Recorder {
  #store: Store;
  #now: () => number;
  #race: number | null = null;
  #zero = 0;
  #finished = new Map<number, number>();
  #sampled = new Map<number, number>();
  #seen = new Set<string>();

  constructor(store: Store, now: () => number = () => performance.now()) { this.#store = store; this.#now = now; }

  start(countdown: number, course: string | null): void {
    this.end();
    this.#zero = this.#now() + countdown;
    this.#finished.clear(), this.#sampled.clear(), this.#seen.clear();
    this.#race = this.#store.begin(Date.now() + countdown, "room", course);
  }

  moved(k: KartState): void {
    const t = this.#now() - this.#zero;
    if (this.#race === null || t - (this.#sampled.get(k.kart) ?? -Infinity) < SAMPLE_MS) return;
    this.#sampled.set(k.kart, t);
    this.#store.sample(this.#race, { ...k, t, place: this.#finished.get(k.kart) ?? null });
  }

  event(e: GameEvent): void {
    const id = `${e.sender}:${e.seq}:${e.entity}:${e.type}`;
    if (this.#race === null || this.#seen.has(id)) return;
    this.#seen.add(id);
    const who = kartOf(e.entity);
    this.#store.event(this.#race, { t: this.#now() - this.#zero, kart: who?.kart ?? null, human: who?.human ?? false, name: EVENT_NAMES[e.type] ?? "unknown", type: e.type, payload: e.payload });
  }

  finished(kart: number, player: string): void {
    if (this.#race === null || this.#finished.has(kart)) return;
    const place = this.#finished.size + 1;
    this.#finished.set(kart, place);
    this.#store.result(this.#race, { place, kart, player, time: this.#now() - this.#zero });
  }

  end(): void {
    if (this.#race !== null) this.#store.end(this.#race, this.#now() - this.#zero);
    this.#race = null;
  }
}
