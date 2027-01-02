import { grammarPolicy } from "./policy.js";
import { type LeanProver } from "./prover.js";
import { positiveInteger } from "./validation.js";
import type { Policy } from "./search-model.js";

/** Lean binders include assumptions. Keeping them separate lets us check for vacuity. */
export interface Formalization {
  binders?: string;
  conclusion: string;
}

export interface Translator {
  propose(
    problem: string,
    sample: number,
  ): Promise<Formalization> | Formalization;
  verbalize(statement: string): Promise<string> | string;
  equivalent(problem: string, roundTrip: string): Promise<boolean> | boolean;
}

export interface FormalizeOptions {
  samples?: number;
  simulations?: number;
  policy?: Policy;
}

export type Screening = {
  statement: string;
  votes: number;
  outcome:
    | "invalid"
    | "trivial"
    | "disproved"
    | "inconsistent"
    | "different"
    | "selected";
};

function quantify(binders: string, goal: string) {
  return binders ? `∀ ${binders}, ${goal}` : goal;
}

/**
 * Rank formalizations supplied by a translator, then screen each in Lean.
 * A selected candidate still needs a proof and review of its intended meaning.
 */
export async function autoFormalize(
  prover: LeanProver,
  problem: string,
  translator: Translator,
  options: FormalizeOptions = {},
) {
  const samples = positiveInteger(options.samples ?? 8, "samples");
  const simulations = positiveInteger(options.simulations ?? 12, "simulations");
  const counts = new Map<
    string,
    { statement: string; contradiction: string | null; votes: number }
  >();
  for (let i = 0; i < samples; i++) {
    const candidate = await translator.propose(problem, i);
    const binders = candidate.binders?.trim() ?? "";
    const statement = quantify(binders, candidate.conclusion.trim());
    const current = counts.get(statement);
    if (current) current.votes++;
    else
      counts.set(statement, {
        statement,
        contradiction: binders ? quantify(binders, "False") : null,
        votes: 1,
      });
  }
  const easy = grammarPolicy(() => [
    "rfl",
    "trivial",
    "decide",
    "simp",
    "omega",
    "contradiction",
  ]);
  const history: Screening[] = [];
  const budget = {
    simulations,
    ...(options.policy ? { policy: options.policy } : {}),
  };
  for (const { statement, contradiction, votes } of [...counts.values()].sort(
    (a, b) => b.votes - a.votes,
  )) {
    const item: Screening = { statement, votes, outcome: "invalid" };
    history.push(item);
    if (
      !(await prover.accepts(statement)) ||
      (contradiction && !(await prover.accepts(contradiction)))
    )
      continue;
    if (
      (await prover.prove(statement, { policy: easy, simulations: 1 })).proof
    ) {
      item.outcome = "trivial";
      continue;
    }
    if (
      (
        await prover.prove(statement, {
          disprove: true,
          policy: easy,
          simulations: 1,
        })
      ).proof
    ) {
      item.outcome = "disproved";
      continue;
    }
    if (
      contradiction &&
      (await prover.prove(contradiction, { policy: easy, simulations: 1 }))
        .proof
    ) {
      item.outcome = "inconsistent";
      continue;
    }
    if (
      !(await translator.equivalent(
        problem,
        await translator.verbalize(statement),
      ))
    ) {
      item.outcome = "different";
      continue;
    }
    if ((await prover.prove(statement, { ...budget, disprove: true })).proof) {
      item.outcome = "disproved";
      continue;
    }
    if (contradiction && (await prover.prove(contradiction, budget)).proof) {
      item.outcome = "inconsistent";
      continue;
    }
    item.outcome = "selected";
    return { statement, history };
  }
  return { statement: null, history };
}
