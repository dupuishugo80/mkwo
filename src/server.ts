import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import { createServer as createTcp } from "node:net";
import { FeedReader } from "./feed.ts";
import { RaceTracker } from "./race.ts";
import { Store } from "./store.ts";

// Local only by default: the feed has no authentication yet.
const HOST = process.env.MASTER_HOST ?? "127.0.0.1";
const FEED_PORT = Number(process.env.MASTER_FEED_PORT ?? 11470);
const HTTP_PORT = Number(process.env.MASTER_HTTP_PORT ?? 11480);
const root = new URL("..", import.meta.url);
const store = new Store(process.env.MASTER_DB ?? new URL("data/master.db", root).pathname.replace(/^\/([A-Z]:)/i, "$1"));

const viewers = new Set<ServerResponse>();
const live = new Set<number>();
let batch: unknown[] = [];
const send = (kind: string, data: unknown) => { for (const v of viewers) v.write(`event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`); };

const feed = createTcp((socket) => {
  const source = `${socket.remoteAddress}:${socket.remotePort}`, tracker = new RaceTracker();
  let race = 0;
  tracker.on("start", () => { race = store.begin(Date.now(), source); live.add(race); send("start", { id: race }); console.log(`race ${race}: start (${source})`); });
  tracker.on("sample", (s) => { store.sample(race, s); batch.push([race, Math.round(s.t), s.kart, +s.human, +s.x.toFixed(2), +s.z.toFixed(2), s.place]); });
  tracker.on("event", (e) => { store.event(race, e); send("event", { race, t: e.t, kart: e.kart, human: +e.human, name: e.name, type: e.type }); });
  tracker.on("end", (duration) => { store.end(race, duration); live.delete(race); send("end", { id: race, duration }); console.log(`race ${race}: end, ${(duration / 1000).toFixed(1)} s`); });
  const reader = new FeedReader((at, sender, m) => tracker.message(at, sender, m));
  socket.setTimeout(8000, () => tracker.finish());
  socket.on("data", (chunk) => {
    try { reader.write(chunk); } catch (error) { console.error(`feed ${source}:`, error); socket.destroy(); }
  });
  socket.on("error", () => {});
  socket.on("close", () => { tracker.finish(); console.log(`feed ${source}: closed, ${reader.stats.packets} packets, ${reader.stats.unreadable} unreadable`); });
});

const http = createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://localhost").pathname;
  const json = (data: unknown, status = 200) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(data)); };
  if (req.method !== "GET") return json({ error: "method not allowed" }, 405);
  if (path === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(readFileSync(new URL("web/index.html", root)));
  }
  if (path === "/api/races") return json({ races: store.races(), live: [...live] });
  const id = /^\/api\/races\/(\d+)$/.exec(path);
  if (id) { const r = store.race(Number(id[1])); return r ? json(r) : json({ error: "not found" }, 404); }
  if (path === "/api/live") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
    res.write("retry: 2000\n\n");
    viewers.add(res);
    return void req.on("close", () => viewers.delete(res));
  }
  json({ error: "not found" }, 404);
});

setInterval(() => { if (batch.length) send("samples", batch); batch = []; }, 100).unref();
setInterval(() => store.flush(), 1000).unref();
feed.listen(FEED_PORT, HOST, () => console.log(`race feed on ${HOST}:${FEED_PORT}`));
http.listen(HTTP_PORT, HOST, () => console.log(`site on http://${HOST}:${HTTP_PORT}`));
const stop = () => { store.close(); process.exit(0); };
process.on("SIGINT", stop).on("SIGTERM", stop);
