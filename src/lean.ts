/// <reference lib="esnext.disposable" preserve="true" />
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { positiveInteger } from "./validation.js";
import type { Environment, ProofState } from "./search-model.js";

export interface LeanOptions {
  /** Path to lean. LEAN_BIN, the setup script's cache, and PATH are also supported. */
  binary?: string;
  cwd?: string;
  imports?: readonly string[];
  timeoutMs?: number;
  heartbeats?: number;
}
export interface Verification {
  valid: boolean;
  axioms: string[];
  diagnostic: string;
}

const cache = join(
  homedir(),
  ".cache",
  "alphaproof",
  "lean-4.37.1-linux",
  "bin",
  "lean",
);
function command(options: LeanOptions) {
  return (
    options.binary ??
    process.env.LEAN_BIN ??
    (existsSync(cache) ? cache : "lean")
  );
}

function settings(options: LeanOptions) {
  const imports = new Set(["Init", ...(options.imports ?? [])]);
  for (const name of imports) {
    if (!/^[\p{L}_][\p{L}\p{N}_']*(?:\.[\p{L}_][\p{L}\p{N}_']*)*$/u.test(name))
      throw new Error("Expected a Lean module name");
  }
  const heartbeats = positiveInteger(
    options.heartbeats ?? 400000,
    "heartbeats",
  );
  return { imports: [...imports], heartbeats };
}

function preamble(options: LeanOptions) {
  const { imports, heartbeats } = settings(options);
  return (
    imports.map((name) => "import " + name).join("\n") +
    "\n\nset_option autoImplicit false\nset_option maxHeartbeats " +
    heartbeats +
    "\n"
  );
}

function timeout(options: LeanOptions) {
  return positiveInteger(options.timeoutMs ?? 30000, "timeoutMs");
}

function launch(options: LeanOptions, ...args: string[]) {
  const child = spawn(command(options), ["-j1", ...args], {
    cwd: options.cwd,
    stdio: "pipe",
  });
  // A startup error or a timeout can close the pipe before the write callback.
  child.stdin.on("error", () => {});
  return child;
}

export class InvalidProposition extends Error {}

const placeholder = /\b(?:sorry|admit|sorryAx)\b/;
export function goalFor(statement: string, disprove = false) {
  const text = statement.trim();
  if (!text || /[\n\r\0]|--|\/-|#/.test(text) || placeholder.test(text))
    throw new InvalidProposition(
      "Expected one complete Lean proposition on a single line",
    );
  return disprove ? "¬ (" + text + ")" : text;
}

type Reply = { ready?: boolean; states?: ProofState[]; error?: string };

/** A sequential session. Starting a new theorem releases all previous saved states. */
export class LeanSession implements Environment {
  private pending?:
    | {
        resolve: (r: Reply) => void;
        reject: (e: Error) => void;
        timer: NodeJS.Timeout;
      }
    | undefined;
  private diagnostics = "";
  private failure: Error | undefined;
  private done: Promise<void>;
  private live = new WeakSet<ProofState>();

  private constructor(
    private process: ChildProcessWithoutNullStreams,
    private ms: number,
  ) {
    const lines = createInterface({ input: process.stdout });
    lines.on("line", (line) => {
      if (!line.startsWith("@proof ")) {
        this.diagnostics = (this.diagnostics + line + "\n").slice(-4000);
        return;
      }
      const pending = this.pending;
      if (!pending) return;
      try {
        const response: Reply = JSON.parse(line.slice(7));
        clearTimeout(pending.timer);
        this.pending = undefined;
        pending.resolve(response);
      } catch {
        this.fail(new Error("Invalid Lean response"));
      }
    });
    process.stderr.on("data", (chunk) => {
      this.diagnostics = (this.diagnostics + chunk).slice(-4000);
    });
    process.on("error", (err) =>
      this.fail(
        new Error(
          "Could not start Lean 4. Set LEAN_BIN or run npm run setup:lean. " +
            err.message,
        ),
      ),
    );
    this.done = new Promise((resolve) =>
      process.once("close", (code) => {
        this.fail(
          new Error(`Lean stopped (${code}). ${this.diagnostics.trim()}`),
        );
        resolve();
      }),
    );
  }

  private fail(e: Error) {
    this.failure ??= e;
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(e);
      this.pending = undefined;
    }
  }

  private async receive(message?: object): Promise<Reply> {
    if (this.failure) throw this.failure;
    if (this.pending)
      throw new Error("Use one Lean session per concurrent search");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.fail(
          new Error(
            `Lean timed out after ${this.ms} ms. ${this.diagnostics.trim()}`,
          ),
        );
        this.process.kill("SIGKILL");
      }, this.ms);
      this.pending = { resolve, reject, timer };
      if (message) this.process.stdin.write(JSON.stringify(message) + "\n");
    });
  }

  static async open(options: LeanOptions = {}) {
    const ms = timeout(options);
    const { imports, heartbeats } = settings(options);
    const file = fileURLToPath(
      new URL("../lean/Session.lean", import.meta.url),
    );
    const child = launch(
      options,
      "--run",
      file,
      String(heartbeats),
      ...imports,
    );
    const session = new LeanSession(child, ms);
    try {
      if (!(await session.receive()).ready)
        throw new Error("Expected Lean handshake");
      return session;
    } catch (err) {
      await session.close();
      throw err;
    }
  }

  private unpack(reply: Reply): ProofState[] {
    if (!Array.isArray(reply.states))
      throw new Error("Expected Lean proof states");
    for (const state of reply.states) {
      // Case labels are presentation metadata. Preserve the context and target.
      state.key = state.observation.replace(/^case .*\n/gm, "");
      this.live.add(state);
    }
    return reply.states;
  }

  async start(goal: string): Promise<ProofState> {
    const reply = await this.receive({ start: goalFor(goal) });
    if (reply.error !== undefined) throw new InvalidProposition(reply.error);
    this.live = new WeakSet();
    const [state] = this.unpack(reply);
    if (!state) throw new Error("Expected a single initial goal");
    return state;
  }

  async step(state: ProofState, tactic: string): Promise<ProofState[] | null> {
    if (!this.live.has(state)) throw new Error("Stale or foreign Lean state");
    if (!tactic.trim() || /[\r\n\0]/.test(tactic) || placeholder.test(tactic))
      return null;
    const reply = await this.receive({ id: state.id, tactic });
    if (reply.error !== undefined) return null;
    return this.unpack(reply);
  }

  async close() {
    this.process.kill("SIGKILL");
    await this.done;
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
}

export function theoremSource(
  goal: string,
  proof: string,
  options: LeanOptions = {},
) {
  const body = proof
    .split("\n")
    .map((line) => "  " + line)
    .join("\n");
  return (
    preamble(options) +
    "\ntheorem alphaProofResult : (" +
    goalFor(goal) +
    ") := by\n" +
    body +
    "\n\n#print axioms alphaProofResult\n"
  );
}

const allowed = new Set(["propext", "Classical.choice", "Quot.sound"]);

/** Check the complete theorem with a fresh Lean process and audit its transitive axioms. */
export async function verify(
  goal: string,
  proof: string,
  options: LeanOptions = {},
): Promise<Verification> {
  if (!proof.trim() || placeholder.test(proof) || /[\0\r#]/.test(proof))
    return {
      valid: false,
      axioms: [],
      diagnostic: "Expected a complete tactic proof",
    };
  const ms = timeout(options);
  const source = theoremSource(goal, proof, options);
  return new Promise((resolve, reject) => {
    const child = launch(options, "--stdin");
    const timer = setTimeout(() => {
      reject(new Error(`Lean verification timed out after ${ms} ms`));
      child.kill("SIGKILL");
    }, ms);
    let out = "",
      err = "";
    child.stdout.on("data", (chunk) => {
      out = (out + chunk).slice(-16000);
    });
    child.stderr.on("data", (chunk) => {
      err = (err + chunk).slice(-4000);
    });
    child.on("error", reject);
    child.once("close", (code) => {
      clearTimeout(timer);
      const noAxioms =
        /'alphaProofResult' does not depend on any axioms\s*$/.test(out);
      const match =
        /'alphaProofResult' depends on axioms:\s*\[([^\]]*)\]\s*$/.exec(out);
      const axioms = match ? match[1].split(",").map((s) => s.trim()) : [];
      const valid =
        code === 0 &&
        (noAxioms || (!!match && axioms.every((a) => allowed.has(a))));
      resolve({ valid, axioms, diagnostic: (out + err).trim() });
    });
    child.stdin.end(source);
  });
}

export function isInvalidProposition(error: unknown): error is InvalidProposition {
  return error instanceof InvalidProposition;
}
