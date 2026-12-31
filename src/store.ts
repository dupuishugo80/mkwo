import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { RaceEvent, Sample } from "./race.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS race (
  id INTEGER PRIMARY KEY, started_at INTEGER NOT NULL, duration_ms REAL, source TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sample (
  race_id INTEGER NOT NULL REFERENCES race(id), t_ms REAL NOT NULL, kart INTEGER NOT NULL, human INTEGER NOT NULL,
  x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL, place INTEGER);
CREATE INDEX IF NOT EXISTS sample_race ON sample(race_id, t_ms);
CREATE TABLE IF NOT EXISTS event (
  race_id INTEGER NOT NULL REFERENCES race(id), t_ms REAL NOT NULL, kart INTEGER, human INTEGER NOT NULL,
  name TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS event_race ON event(race_id, t_ms);
CREATE TABLE IF NOT EXISTS result (
  race_id INTEGER NOT NULL REFERENCES race(id), place INTEGER NOT NULL, kart INTEGER NOT NULL, player TEXT NOT NULL,
  time_ms REAL NOT NULL, PRIMARY KEY (race_id, place));`;

export interface Result { place: number; kart: number; player: string; time: number }

export class Store {
  private db: DatabaseSync;
  private samples: [number, Sample][] = [];
  private events: [number, RaceEvent][] = [];

  constructor(file: string) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;" + SCHEMA);
    if (!this.db.prepare("SELECT 1 FROM pragma_table_info('race') WHERE name = 'course'").get()) this.db.exec("ALTER TABLE race ADD COLUMN course TEXT");
    // Races cut by a stop of the server keep what was received.
    this.db.exec("UPDATE race SET duration_ms = (SELECT max(t_ms) FROM sample WHERE race_id = race.id) WHERE duration_ms IS NULL");
  }

  begin(startedAt: number, source: string, course: string | null = null): number {
    return Number(this.db.prepare("INSERT INTO race(started_at, source, course) VALUES (?, ?, ?)").run(startedAt, source, course).lastInsertRowid);
  }

  sample(race: number, s: Sample): void { this.samples.push([race, s]); }
  event(race: number, e: RaceEvent): void { this.events.push([race, e]); }

  result(race: number, r: Result): void {
    this.db.prepare("INSERT INTO result VALUES (?,?,?,?,?)").run(race, r.place, r.kart, r.player, r.time);
  }

  end(race: number, duration: number): void {
    this.flush();
    this.db.prepare("UPDATE race SET duration_ms = ? WHERE id = ?").run(duration, race);
  }

  flush(): void {
    if (!this.samples.length && !this.events.length) return;
    const s = this.db.prepare("INSERT INTO sample VALUES (?,?,?,?,?,?,?,?)");
    const e = this.db.prepare("INSERT INTO event VALUES (?,?,?,?,?,?,?)");
    this.db.exec("BEGIN");
    try {
      for (const [r, v] of this.samples) s.run(r, v.t, v.kart, +v.human, v.x, v.y, v.z, v.place);
      for (const [r, v] of this.events) e.run(r, v.t, v.kart, +v.human, v.name, v.type, v.payload);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    this.samples = [];
    this.events = [];
  }

  races(): unknown[] {
    return this.db.prepare(`SELECT id, started_at AS startedAt, duration_ms AS duration, source, course,
      (SELECT player FROM result WHERE race_id = race.id AND place = 1) AS winner,
      (SELECT count(*) FROM event WHERE race_id = race.id) AS events FROM race ORDER BY id DESC LIMIT 100`).all();
  }

  race(id: number): unknown {
    this.flush();
    const race = this.db.prepare("SELECT id, started_at AS startedAt, duration_ms AS duration, source, course FROM race WHERE id = ?").get(id);
    if (!race) return null;
    const samples = this.db.prepare("SELECT t_ms, kart, human, round(x,2) AS x, round(z,2) AS z, place FROM sample WHERE race_id = ? ORDER BY t_ms").all(id);
    const events = this.db.prepare("SELECT t_ms AS t, kart, human, name, type FROM event WHERE race_id = ? ORDER BY t_ms").all(id);
    const results = this.db.prepare("SELECT place, kart, player, time_ms AS time FROM result WHERE race_id = ? ORDER BY place").all(id);
    return { ...race, results, samples: samples.map((s) => [Math.round(Number(s.t_ms)), s.kart, s.human, s.x, s.z, s.place]), events };
  }

  close(): void { this.flush(); this.db.close(); }
}
