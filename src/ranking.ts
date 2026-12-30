interface Point { x: number; y: number; z: number }
interface Progress { index: number; s: number }

const STEP = 4, BEHIND = 40, AHEAD = 120;

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// Places are not sent by the game. The route is drawn by whoever is ahead, over all the laps,
// and each kart's progress is its nearest point on it, searched around where it was before.
export class Ranking {
  private route: Point[] = [];
  private length: number[] = [];
  private karts = new Map<number, Progress>();

  // Starts the route at the last kart of the grid so that everyone is on it.
  start(grid: Map<number, Point>, moved: Map<number, Point>): void {
    let dx = 0, dy = 0, dz = 0;
    for (const [k, p] of moved) {
      const g = grid.get(k);
      if (g) { dx += p.x - g.x; dy += p.y - g.y; dz += p.z - g.z; }
    }
    const n = Math.hypot(dx, dy, dz) || 1;
    const along = (p: Point) => (p.x * dx + p.y * dy + p.z * dz) / n;
    const order = [...grid.values()].sort((a, b) => along(a) - along(b));
    const mean = (l: Point[]): Point => ({
      x: l.reduce((s, p) => s + p.x, 0) / l.length,
      y: l.reduce((s, p) => s + p.y, 0) / l.length,
      z: l.reduce((s, p) => s + p.z, 0) / l.length,
    });
    const third = Math.max(1, Math.floor(order.length / 3));
    const from = mean(order.slice(0, third)), centre = mean(order);
    const reach = along(order.at(-1)!) - along(order[0]!) + STEP;
    for (let d = -reach; d <= reach; d += STEP) {
      this.push({ x: centre.x + (dx / n) * d, y: from.y, z: centre.z + (dz / n) * d });
    }
    for (const [k, p] of grid) this.karts.set(k, this.locate(p, 0, this.route.length - 1));
  }

  get ready(): boolean { return this.route.length > 0; }

  update(kart: number, p: Point): void {
    const before = this.karts.get(kart);
    if (!before) { this.karts.set(kart, this.locate(p, 0, this.route.length - 1)); return; }
    let now = this.locate(p, before.index - BEHIND / STEP, before.index + AHEAD / STEP);
    const end = this.route.length - 1;
    if (now.index >= end - 1) {
      const a = this.route[end - 1]!, b = this.route[end]!;
      const over = ((p.x - b.x) * (b.x - a.x) + (p.y - b.y) * (b.y - a.y) + (p.z - b.z) * (b.z - a.z)) / (distance(a, b) || 1);
      if (over > STEP) {
        this.push({ x: p.x, y: p.y, z: p.z });
        now = { index: end + 1, s: this.length[end + 1]! };
      }
    }
    this.karts.set(kart, now);
  }

  progress(kart: number): number { return this.karts.get(kart)?.s ?? 0; }

  places(): Map<number, number> {
    const order = [...this.karts].sort((a, b) => b[1].s - a[1].s);
    return new Map(order.map(([k], i) => [k, i + 1]));
  }

  private push(p: Point): void {
    const last = this.route.at(-1);
    this.length.push(last ? this.length.at(-1)! + distance(last, p) : 0);
    this.route.push(p);
  }

  private locate(p: Point, from: number, to: number): Progress {
    const lo = Math.max(0, Math.floor(from)), hi = Math.min(this.route.length - 2, Math.ceil(to));
    let best = Infinity, index = lo, s = this.length[lo] ?? 0;
    for (let i = lo; i <= hi; i++) {
      const a = this.route[i]!, b = this.route[i + 1]!;
      const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 + (b.z - a.z) ** 2 || 1;
      const u = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y) + (p.z - a.z) * (b.z - a.z)) / l2;
      const t = Math.min(i === hi && hi === this.route.length - 2 ? 1.5 : 1, Math.max(0, u));
      const d = Math.hypot(p.x - a.x - t * (b.x - a.x), p.y - a.y - t * (b.y - a.y), p.z - a.z - t * (b.z - a.z));
      if (d < best) { best = d; index = u >= 1 ? i + 1 : i; s = this.length[i]! + t * Math.sqrt(l2); }
    }
    return { index, s };
  }
}
