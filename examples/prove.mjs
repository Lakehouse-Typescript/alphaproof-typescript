// Run `npm run demo` from the repository root.

import {
  LeanProver,
  grammarPolicy,
  theoremSource,
} from "alphaproof-typescript";

const prover = await LeanProver.open();
try {
  // A small tactic vocabulary makes both branches visible.
  const structural = grammarPolicy(() => [
    "intro",
    "constructor",
    "assumption",
  ]);
  const cases = [
    ["∀ P Q : Prop, P → Q → Q ∧ P", { policy: structural }],
    ["∀ n : Nat, n + 4 ≤ 2 * n + 5", {}],
    ["17 * 19 = 321", { disprove: true }],
  ];
  for (const [statement, options] of cases) {
    const result = await prover.prove(statement, options);
    if (!result.proof)
      throw new Error(result.verification?.diagnostic ?? result.status);
    console.log(
      result.status,
      statement,
      "in",
      result.stats.simulations,
      "simulations",
    );
    console.log(theoremSource(result.goal, result.proof));
  }
} finally {
  await prover.close();
}
