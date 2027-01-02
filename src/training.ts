import { type Losses, ProofNetwork } from "./network.js";
import { type Attempt, type LeanProver } from "./prover.js";
import { positiveInteger } from "./validation.js";
import type { SearchOptions, Transition } from "./search-model.js";

export type Random = () => number;
export function seededRandom(seed = 42): Random {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export class ReplayBuffer {
  private rows: Transition[] = [];
  private cursor = 0;
  constructor(readonly capacity = 10000) {
    positiveInteger(capacity, "capacity");
  }
  get size() {
    return this.rows.length;
  }

  add(attempt: Attempt) {
    if (!attempt.proof || !attempt.verification?.valid) return;
    for (const item of attempt.transitions) {
      this.rows[this.cursor] = { ...item };
      this.cursor = (this.cursor + 1) % this.capacity;
    }
  }

  sample(
    count: number,
    random: Random,
    supervised: readonly Transition[] = [],
    fraction = 0.1,
  ): Transition[] {
    positiveInteger(count, "batch size");
    probability(fraction, "fraction");
    if (!this.size && !supervised.length)
      throw new Error("Replay buffer is empty");
    return Array.from({ length: count }, () => {
      const src =
        !this.size || (supervised.length && random() < fraction)
          ? supervised
          : this.rows;
      return { ...src[Math.floor(random() * src.length)] };
    });
  }
}

function probability(p: number, name: string) {
  if (!Number.isFinite(p) || p < 0 || p > 1)
    throw new RangeError(`Invalid ${name}`);
  return p;
}

export const mainRL = Object.freeze({
  base: 250,
  factor: 1.17,
  cap: 16000,
  trust: 8,
  mastery: 12,
  disproveRate: 0.5,
  history: 32,
  supervisedFraction: 0.1,
});
export const testTimeRL = Object.freeze({
  ...mainRL,
  base: 125,
  factor: 2,
  trust: 5,
  supervisedFraction: 0.25,
});

export type Curriculum = { -readonly [K in keyof typeof mainRL]: number };
export interface Task {
  statement: string;
  disprove: boolean;
  simulations: number;
}
export type MatchResult = "proved" | "disproved" | "failed";

export class Matchmaker {
  private outcomes = new Map<string, MatchResult[]>();
  readonly config: Curriculum;

  constructor(statements: readonly string[], cfg: Partial<Curriculum> = {}) {
    this.config = { ...mainRL, ...cfg };
    const {
      base,
      factor,
      cap,
      trust,
      mastery,
      history,
      disproveRate,
      supervisedFraction,
    } = this.config;
    for (const [name, n] of Object.entries({
      base,
      cap,
      trust,
      mastery,
      history,
    }))
      positiveInteger(n, name);
    if (
      cap < base ||
      history < Math.max(trust, mastery) ||
      !Number.isFinite(factor) ||
      factor < 1
    )
      throw new RangeError("Invalid curriculum");
    probability(disproveRate, "disproveRate");
    probability(supervisedFraction, "supervisedFraction");
    for (const s of statements) {
      if (!s.trim()) throw new Error("Expected a proposition");
      this.outcomes.set(s, []);
    }
  }

  private results(statement: string) {
    const attempts = this.outcomes.get(statement);
    if (!attempts) throw new Error("Unknown problem");
    return attempts;
  }

  record(statement: string, result: MatchResult) {
    const attempts = this.results(statement);
    if (attempts.includes("disproved")) return;
    attempts.push(result);
    if (attempts.length > this.config.history) attempts.shift();
  }

  weight(statement: string): number {
    const a = this.results(statement);
    if (a.includes("disproved")) return 0;
    if (a.length < this.config.trust) return 1;
    if (!a.includes("proved")) return 0.1;
    if (
      a.length >= this.config.mastery &&
      a.slice(-this.config.mastery).every((r) => r === "proved")
    )
      return 0.001;
    return 1;
  }

  budget(statement: string) {
    const failures = this.results(statement).filter(
      (x) => x === "failed",
    ).length;
    return Math.min(
      this.config.cap,
      Math.round(this.config.base * this.config.factor ** failures),
    );
  }

  next(random: Random): Task | null {
    const choices = [...this.outcomes.keys()]
      .map((s) => ({ statement: s, weight: this.weight(s) }))
      .filter((c) => c.weight > 0);
    if (!choices.length) return null;
    let x = random() * choices.reduce((sum, c) => sum + c.weight, 0);
    const { statement } =
      choices.find((c) => (x -= c.weight) < 0) ?? choices.at(-1)!;
    return {
      statement,
      disprove: random() < this.config.disproveRate,
      simulations: this.budget(statement),
    };
  }
}

export interface TrainingOptions {
  attempts: number;
  seed?: number;
  batchSize?: number;
  updatesPerProof?: number;
  supervised?: readonly Transition[];
  replay?: ReplayBuffer;
  curriculum?: Partial<Curriculum>;
  search?: Omit<SearchOptions, "simulations">;
  onAttempt?: (attempt: Attempt) => void;
}

export interface TrainingResult {
  attempts: Attempt[];
  losses: Losses[];
  replay: ReplayBuffer;
}

/** Serial actor and learner. Only independent verification can supply positive experience. */
export async function train(
  prover: LeanProver,
  network: ProofNetwork,
  statements: readonly string[],
  options: TrainingOptions,
  target?: string,
): Promise<TrainingResult> {
  positiveInteger(options.attempts, "attempts");
  const batchSize = positiveInteger(options.batchSize ?? 8, "batchSize");
  const updates = positiveInteger(
    options.updatesPerProof ?? 1,
    "updatesPerProof",
  );
  const schedule = new Matchmaker(statements, options.curriculum);
  const random = seededRandom(options.seed);
  const replay = options.replay ?? new ReplayBuffer();
  const attempts: Attempt[] = [],
    losses: Losses[] = [];
  for (let i = 0; i < options.attempts; i++) {
    const task = schedule.next(random);
    if (!task) break;
    // Give the target the first and last attempts, with room for variant practice.
    if (target && (i === 0 || i === options.attempts - 1)) {
      task.statement = target;
      task.disprove = false;
      task.simulations = schedule.budget(target);
    }
    const result = await prover.prove(task.statement, {
      ...options.search,
      policy: network,
      simulations: task.simulations,
      disprove: task.disprove,
    });
    attempts.push(result);
    schedule.record(
      task.statement,
      result.status === "proved" || result.status === "disproved"
        ? result.status
        : "failed",
    );
    if (result.proof && result.verification?.valid) {
      replay.add(result);
      for (let j = 0; j < updates; j++)
        losses.push(
          network.update(
            replay.sample(
              batchSize,
              random,
              options.supervised,
              schedule.config.supervisedFraction,
            ),
          ),
        );
    }
    options.onAttempt?.(result);
    if (target && task.statement === target && result.proof) break;
  }
  return { attempts, losses, replay };
}

export type VariantGenerator = (
  statement: string,
) => readonly string[] | Promise<readonly string[]>;

export function localVariants(statement: string) {
  const variants: string[] = [];
  for (const m of statement.matchAll(/\b\d+\b/g)) {
    for (const n of ["0", "1", "2"]) {
      if (m[0] !== n)
        variants.push(
          statement.slice(0, m.index) +
            n +
            statement.slice(m.index! + m[0].length),
        );
    }
  }
  for (const [symbol, other] of [
    ["∧", "∨"],
    ["∨", "∧"],
    ["↔", "→"],
    ["≤", "<"],
    ["<", "≤"],
    ["+", "*"],
    ["*", "+"],
  ]) {
    if (statement.includes(symbol))
      variants.push(statement.replace(symbol, other));
  }
  return variants;
}

export interface AdaptOptions extends TrainingOptions {
  variants?: VariantGenerator;
  evolutions?: number;
  maxVariants?: number;
}

export async function adapt(
  prover: LeanProver,
  generalist: ProofNetwork,
  target: string,
  options: AdaptOptions,
) {
  const network = generalist.specialize();
  const limit = positiveInteger(options.maxVariants ?? 16, "maxVariants");
  const rounds = positiveInteger(options.evolutions ?? 1, "evolutions");
  const seen = new Set([target]);
  const variants: string[] = [];
  let current = target;
  for (let round = 0; round < rounds && variants.length < limit; round++) {
    const start = variants.length;
    const proposals = await (options.variants ?? localVariants)(current);
    for (const candidate of proposals) {
      const s = candidate.trim();
      if (seen.has(s)) continue;
      seen.add(s);
      if (await prover.accepts(s)) variants.push(s);
      if (variants.length === limit) break;
    }
    if (variants.length === start) break;
    current = variants[start];
  }
  const report = await train(
    prover,
    network,
    [target, ...variants],
    {
      ...options,
      curriculum: { ...testTimeRL, ...options.curriculum },
    },
    target,
  );
  return { ...report, network, variants };
}
