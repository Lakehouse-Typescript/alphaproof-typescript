/** A saved, restorable proof state. An empty successor list closes the branch. */
export interface ProofState {
  id: number;
  observation: string;
  key?: string;
}

export interface Environment {
  step(
    state: ProofState,
    tactic: string,
  ): Promise<readonly ProofState[] | null>;
}

export interface Proposal {
  tactic: string;
  logProb: number;
}

export interface Evaluation {
  /** Expected negative remaining depth. */
  value: number;
  tactics: readonly Proposal[];
  /** True if another evaluation could propose different tactics. */
  more?: boolean;
}

export interface SampleRequest {
  count: number;
  round: number;
  tried: ReadonlySet<string>;
}

export interface Policy {
  sample(
    observation: string,
    request: SampleRequest,
  ): Evaluation | Promise<Evaluation>;
}

export interface Proof {
  observation: string;
  tactic: string;
  children: readonly Proof[];
}

export interface Transition {
  observation: string;
  tactic: string;
  value: number;
}

/** Supplementary Table 3, plus the dead-end value from the pseudocode. */
export const paperSearch = Object.freeze({
  sampleSize: 6,
  progressiveC: 0.01,
  progressiveAlpha: 0.6,
  discount: 0.99,
  temperature: 200,
  exploration: 0.001,
  explorationBase: 3200,
  andMultiplier: 64,
  unvisitedPenalty: 32,
  deadEnd: -40,
});

export type SearchParameters = {
  -readonly [K in keyof typeof paperSearch]: number;
};
export interface SearchOptions extends Partial<SearchParameters> {
  simulations?: number;
  maxDepth?: number;
  signal?: AbortSignal;
  onVisit?: (event: Visit) => void;
}

export interface Visit {
  simulation: number;
  depth: number;
  state: ProofState;
  value: number;
  tactics: readonly string[];
}

export interface SearchStats {
  simulations: number;
  attempted: number;
  invalid: number;
  merged: number;
  cycles: number;
  maxDepth: number;
}

export interface SearchResult {
  proof: Proof | null;
  stats: SearchStats;
}

export function positiveInteger(n: number, name: string): number {
  if (!Number.isSafeInteger(n) || n < 1)
    throw new RangeError(`${name} must be a positive integer`);
  return n;
}

function parameters(options: SearchOptions): SearchParameters {
  const cfg: SearchParameters = { ...paperSearch };
  for (const k of Object.keys(cfg) as (keyof SearchParameters)[]) {
    const x = options[k] ?? cfg[k];
    if (!Number.isFinite(x) || (k === "deadEnd" ? x >= 0 : x < 0))
      throw new RangeError(`Invalid ${k}`);
    cfg[k] = x;
  }
  positiveInteger(cfg.sampleSize, "sampleSize");
  if (
    !cfg.temperature ||
    !cfg.explorationBase ||
    !cfg.discount ||
    cfg.discount > 1
  )
    throw new RangeError("Invalid temperature, explorationBase or discount");
  return cfg;
}

export function puctScore(
  parentVisits: number,
  visits: number,
  prior: number,
  value: number,
  and: boolean,
  cfg: SearchParameters = paperSearch,
): number {
  const c =
    cfg.exploration + Math.log1p((parentVisits + 1) / cfg.explorationBase);
  const q = cfg.discount ** (-1 - value);
  const bonus = (c * prior * Math.sqrt(parentVisits)) / (1 + visits);
  return and ? 1 - q + cfg.andMultiplier * bonus : q + bonus;
}

export function extractTransitions(proof: Proof): Transition[] {
  const transitions: Transition[] = [];
  function visit(node: Proof): number {
    const item = {
      observation: node.observation,
      tactic: node.tactic,
      value: 0,
    };
    transitions.push(item);
    item.value = Math.min(0, ...node.children.map(visit)) - 1;
    return item.value;
  }
  visit(proof);
  return transitions;
}

/** Emit a tactic block with a focus bullet for each independent subgoal. */
export function renderProof(proof: Proof): string {
  function lines(p: Proof, indent: string): string[] {
    if (!p.tactic.trim() || /[\r\n]/.test(p.tactic))
      throw new Error("Expected one tactic per line");
    const out = [indent + p.tactic];
    if (p.children.length === 1) out.push(...lines(p.children[0], indent));
    else
      for (const sub of p.children) {
        const branch = lines(sub, indent + "  ");
        branch[0] = indent + "· " + sub.tactic;
        out.push(...branch);
      }
    return out;
  }
  return lines(proof, "").join("\n");
}

interface Stats {
  visits: number;
  sum: number;
}

// Each edge is an AND node. One child is an ordinary step, zero is a closed proof.
interface Edge extends Stats {
  tactic: string;
  logPrior: number;
  goals: Goal[];
  cost: number;
}

class Goal implements Stats {
  visits = 0;
  sum = 0;
  prediction = -1;
  evaluations = 0;
  more = true;
  proof: Proof | null = null;
  // Every equivalent tactic contributes to the same successor, even when
  // a shorter tactic replaces the one chosen for the rendered proof.
  tried = new Map<string, string | null>();
  edges = new Map<string, Edge>();

  constructor(readonly state: ProofState) {}
  get key() {
    return this.state.key ?? this.state.observation;
  }
  get value() {
    return this.visits ? this.sum / this.visits : this.prediction;
  }
  dead = false;
  hasAvailable() {
    for (const edge of this.edges.values())
      if (!edge.goals.some((g) => g.dead)) return true;
    return false;
  }
  available() {
    return [...this.edges.values()].filter(
      (edge) => !edge.goals.some((g) => g.dead),
    );
  }
}

function best<T>(items: T[], score: (item: T, index: number) => number): T {
  let winner = items[0],
    max = -Infinity;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const x = score(item, i);
    if (x > max) {
      winner = item;
      max = x;
    }
  }
  return winner;
}

function select(
  parent: Goal,
  edges: Edge[],
  cfg: SearchParameters,
): [Edge, Goal] {
  let top = -Infinity;
  for (const edge of edges) top = Math.max(top, edge.logPrior);
  const weights = edges.map((e) => Math.exp(e.logPrior - top));
  const total = weights.reduce((a, b) => a + b, 0);
  const edge = best(edges, (e, i) =>
    puctScore(
      parent.visits,
      e.visits,
      weights[i] / total,
      e.visits ? e.sum / e.visits : parent.prediction - cfg.unvisitedPenalty,
      false,
      cfg,
    ),
  );
  const unsolved = edge.goals.filter((g) => !g.proof);
  const child = best(unsolved, (g) =>
    puctScore(
      edge.visits,
      g.visits,
      1 / edge.goals.length,
      g.visits ? g.value : parent.prediction - cfg.unvisitedPenalty,
      true,
      cfg,
    ),
  );
  return [edge, child];
}

function addLogs(a: number, b: number): number {
  return Math.max(a, b) + Math.log1p(Math.exp(-Math.abs(a - b)));
}

async function expand(
  node: Goal,
  env: Environment,
  policy: Policy,
  cfg: SearchParameters,
  ancestors: Set<string>,
  stats: SearchStats,
  signal?: AbortSignal,
): Promise<string[]> {
  const prediction = await policy.sample(node.state.observation, {
    count: cfg.sampleSize,
    round: node.evaluations++,
    tried: new Set(node.tried.keys()),
  });
  signal?.throwIfAborted();
  if (!Number.isFinite(prediction.value) || prediction.value > 0)
    throw new RangeError("Expected a nonpositive finite value");
  node.prediction = prediction.value;
  node.more = prediction.more ?? false;
  const attempted: string[] = [];
  for (const { tactic, logProb } of prediction.tactics.slice(
    0,
    cfg.sampleSize,
  )) {
    signal?.throwIfAborted();
    if (!Number.isFinite(logProb) || logProb > 0)
      throw new RangeError("Invalid tactic log probability");
    const logPrior = logProb / cfg.temperature;
    const priorKey = node.tried.get(tactic);
    if (priorKey !== undefined) {
      const matched = priorKey === null ? undefined : node.edges.get(priorKey);
      if (matched) matched.logPrior = addLogs(matched.logPrior, logPrior);
      stats.merged++;
      continue;
    }
    node.tried.set(tactic, null);
    attempted.push(tactic);
    stats.attempted++;
    const start = performance.now();
    const states = await env.step(node.state, tactic);
    signal?.throwIfAborted();
    if (states === null) {
      stats.invalid++;
      continue;
    }
    if (!states.length) {
      node.proof = {
        observation: node.state.observation,
        tactic,
        children: [],
      };
      break;
    }
    const goals = states.map((state) => new Goal(state));
    if (goals.some((g) => ancestors.has(g.key))) {
      stats.cycles++;
      continue;
    }
    const key = JSON.stringify(goals.map((g) => g.key));
    node.tried.set(tactic, key);
    const cost = tactic.length + (performance.now() - start) / 100;
    const same = node.edges.get(key);
    if (same) {
      same.logPrior = addLogs(same.logPrior, logPrior);
      // Keep the original saved states once a branch has been explored.
      if (!same.visits && cost < same.cost)
        Object.assign(same, { cost, tactic, goals });
      stats.merged++;
    } else {
      node.edges.set(key, { tactic, logPrior, goals, cost, visits: 0, sum: 0 });
    }
  }
  return attempted;
}

function backup(
  node: Goal,
  value: number,
  path: [Goal, Edge][],
  cfg: SearchParameters,
) {
  for (;;) {
    node.dead = !node.proof && !node.more && !node.hasAvailable();
    if (node.dead) value = cfg.deadEnd;
    node.visits++;
    node.sum += value;
    const step = path.pop();
    if (!step) break;
    const [parent, edge] = step;
    if (edge.goals.every((g) => g.proof)) {
      parent.proof = {
        observation: parent.state.observation,
        tactic: edge.tactic,
        children: edge.goals.map((g) => g.proof!),
      };
    }
    // Focusing is free. Charge one step for the tactic that created the subgoals.
    if (edge.goals.length > 1)
      value = Math.min(...edge.goals.map((g) => g.value));
    value -= 1;
    edge.visits++;
    edge.sum += value;
    node = parent;
  }
}

/** Single-root search. The caller verifies the assembled proof in a fresh environment. */
export async function search(
  env: Environment,
  state: ProofState,
  policy: Policy,
  options: SearchOptions = {},
): Promise<SearchResult> {
  const cfg = parameters(options);
  const budget = positiveInteger(options.simulations ?? 250, "simulations");
  const limit = positiveInteger(options.maxDepth ?? 64, "maxDepth");
  const stats: SearchStats = {
    simulations: 0,
    attempted: 0,
    invalid: 0,
    merged: 0,
    cycles: 0,
    maxDepth: 0,
  };
  const root = new Goal(state);
  while (stats.simulations < budget && !root.proof && !root.dead) {
    options.signal?.throwIfAborted();
    stats.simulations++;
    let current = root;
    const path: [Goal, Edge][] = [];
    const ancestors = new Set([root.key]);
    for (;;) {
      const choices = current.available();
      if (
        !choices.length ||
        (current.more &&
          current.evaluations <=
            cfg.progressiveC * current.visits ** cfg.progressiveAlpha)
      )
        break;
      const [edge, next] = select(current, choices, cfg);
      path.push([current, edge]);
      current = next;
      ancestors.add(current.key);
    }
    const depth = path.length;
    stats.maxDepth = Math.max(stats.maxDepth, depth + 1);
    const tactics = await expand(
      current,
      env,
      policy,
      cfg,
      ancestors,
      stats,
      options.signal,
    );
    if (depth + 1 >= limit) current.edges.clear();
    const value = current.proof
      ? -1
      : current.hasAvailable()
        ? current.prediction
        : cfg.deadEnd;
    options.onVisit?.({
      simulation: stats.simulations,
      depth,
      state: current.state,
      value,
      tactics,
    });
    options.signal?.throwIfAborted();
    backup(current, value, path, cfg);
  }
  return { proof: root.proof, stats };
}
