import type { Evaluation, Policy, Proposal, SampleRequest } from "./search-model.js";

/** Offers a finite grammar of tactics grounded in the current local context. */
export type Candidates = (observation: string) => readonly string[];

export function leanTactics(observation: string): string[] {
  const target = observation.split("⊢").at(-1)?.trim() ?? "";
  const locals = [
    ...observation.matchAll(/^([\p{L}\d_' ]+) : (.+)$/gmu),
  ].flatMap((m) =>
    m[1]
      .split(" ")
      .filter(Boolean)
      .map((name) => ({ name, type: m[2] })),
  );
  const tactics = new Set<string>();
  const add = (...items: string[]) => items.forEach((t) => tactics.add(t));
  let n = 1;
  while (locals.some((v) => v.name === "h" + n)) n++;
  add("assumption", "rfl");
  if (/^∀|→|^¬|^Not /.test(target)) add("intro h" + n);
  if (/∧|↔|^And |^Iff /.test(target)) add("constructor");
  if (/∨|^Or /.test(target)) add("left", "right");
  if (/^∃/.test(target)) {
    for (const { name } of locals) add("exists " + name);
    add("exists 0", "exists 1");
  }
  for (const { name, type } of locals) {
    if (type.includes("∧") || type.includes("↔"))
      add("exact " + name + ".1", "exact " + name + ".2");
    if (/→|^∀|^¬/.test(type)) add("apply " + name);
    if (type.includes("∨") || type.includes("∧") || type.includes("∃"))
      add(
        "rcases " + name + " with ⟨h" + n + ", h" + (n + 1) + "⟩",
        "cases " + name,
      );
    if (type.includes("=")) add("rw [" + name + "]", "rw [← " + name + "]");
  }
  if (/\bNat\b|\bInt\b|[≤≥<>+*]/.test(observation)) add("omega");
  add(
    "trivial",
    "contradiction",
    "decide",
    "simp",
    "simp_all",
    "solve_by_elim",
    "grind",
  );
  if (target.includes("=")) add("symm", "congr 1", "funext h" + n);
  add("constructor", "intro h" + n, "linarith", "norm_num", "ring", "aesop");
  return [...tactics];
}

export function rankedTactics(
  scores: ReadonlyMap<string, number>,
  request: SampleRequest,
  value: number,
): Evaluation {
  const sorted = [...scores]
    .filter(([t]) => !request.tried.has(t))
    .sort((a, b) => b[1] - a[1]);
  if (!sorted.length) return { tactics: [], value };
  const top = sorted[0][1];
  const normalizer = Math.log(
    sorted.reduce((sum, [, x]) => sum + Math.exp(x - top), 0),
  );
  const tactics: Proposal[] = sorted
    .slice(0, request.count)
    .map(([tactic, score]) => ({ tactic, logProb: score - top - normalizer }));
  return { value, tactics, more: sorted.length > request.count };
}

export function grammarPolicy(candidates: Candidates = leanTactics): Policy {
  return {
    sample(observation, request) {
      const scores = new Map(
        [...new Set(candidates(observation))].map((t, i) => [
          t,
          -Math.log(i + 1),
        ]),
      );
      return rankedTactics(scores, request, -4);
    },
  };
}
