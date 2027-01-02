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
