import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";

const NODE_COUNT = 0x67, NODES = 0x68, NODE_SIZE = 0x40;

export interface Datagram {
  from: number;
  fromPort: number;
  to: number;
  toPort: number;
  data: Buffer;
}

// The room itself (server/gate/gate.c): who is in it, and the game's datagrams.
export class Gate extends EventEmitter<{ open: [ip: number, port: number]; players: [ips: number[]]; info: [Buffer]; data: [Datagram]; text: [string]; exit: [] }> {
  #child: ChildProcess;
  #rest = Buffer.alloc(0);

  constructor(program: string, port: number, env: Record<string, string>, mode: "host" | "join" = "host") {
    super();
    this.#child = spawn(program, [mode, String(port)], { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "inherit"] });
    this.#child.stdout!.on("data", (d: Buffer) => this.#read(d));
    this.#child.on("exit", () => this.emit("exit"));
  }

  open(networkInfo: Buffer, security: Buffer) { this.#put("I", networkInfo, security); }
  join(address: number, port: number, user: Buffer, security: Buffer) {
    const head = Buffer.alloc(6);
    head.writeUInt32LE(address, 0), head.writeUInt16LE(port, 4);
    this.#put("J", head, user, security);
  }
  close() { this.#child.stdin!.end(); }
  // Leaves without a word, like a game that is killed.
  vanish() { this.#child.kill("SIGKILL"); }
  lock(on: boolean) { this.#put("L", Buffer.from([on ? 1 : 0])); }

  kick(ip: number) { const b = Buffer.alloc(4); b.writeUInt32LE(ip); this.#put("K", b); }

  send(fromPort: number, to: number, toPort: number, data: Buffer) {
    const head = Buffer.alloc(8);
    head.writeUInt16LE(fromPort, 0);
    head.writeUInt32LE(to, 2);
    head.writeUInt16LE(toPort, 6);
    this.#put("S", head, data);
  }

  #put(kind: string, ...body: Buffer[]) {
    const head = Buffer.from([kind.charCodeAt(0), 0, 0]);
    head.writeUInt16LE(body.reduce((n, b) => n + b.length, 0), 1);
    this.#child.stdin!.write(Buffer.concat([head, ...body]));
  }

  #read(chunk: Buffer) {
    this.#rest = Buffer.concat([this.#rest, chunk]);
    while (this.#rest.length >= 3) {
      const end = 3 + this.#rest.readUInt16LE(1);
      if (this.#rest.length < end) return;
      const kind = String.fromCharCode(this.#rest[0]!), b = this.#rest.subarray(3, end);
      this.#rest = this.#rest.subarray(end);
      if (kind === "T") this.emit("text", b.toString());
      else if (kind === "R") this.emit("open", b.readUInt32LE(2), b.readUInt16LE(0));
      else if (kind === "D") this.emit("data", { from: b.readUInt32LE(0), fromPort: b.readUInt16LE(4), to: b.readUInt32LE(6), toPort: b.readUInt16LE(10), data: Buffer.from(b.subarray(12)) });
      else if (kind === "N") {
        this.emit("info", Buffer.from(b));
        const ips: number[] = [];
        for (let i = 0; i < 8; i++) if (b[NODES + NODE_SIZE * i + 0x0b]) ips.push(b.readUInt32LE(NODES + NODE_SIZE * i));
        this.emit("players", ips.slice(0, b[NODE_COUNT]));
      }
    }
  }
}
