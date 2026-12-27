import test from "node:test";
import assert from "node:assert/strict";
import { autoFormalize } from "alphaproof-typescript";

test("votes, prover checks and round-trip consistency screen formalizations in order", async () => {
  const samples = [
    { conclusion: "False" },
    { conclusion: "invalid" },
    { conclusion: "invalid" },
    { conclusion: "True" },
    { binders: "(x : Nat) (h : x < 0)", conclusion: "P x" },
    { conclusion: "unrelated" },
    { conclusion: "counterexample" },
    { conclusion: "correct" },
  ];
  const prover = {
    accepts: async (s) => s !== "invalid",
    prove: async (s, { disprove, simulations }) => ({
      proof: disprove
        ? s === "False" || (s === "counterexample" && simulations > 1)
        : s === "True" || s.endsWith(", False"),
    }),
  };
  const translator = {
    propose: (_p, i) => samples[i],
    verbalize: (s) => s,
    equivalent: (_p, s) => s !== "unrelated",
  };
  const result = await autoFormalize(prover, "problem", translator, {
    samples: samples.length,
  });
  assert.equal(result.statement, "correct");
  assert.equal(result.history[0].votes, 2);
  assert.deepEqual(
    result.history.map((r) => r.outcome),
    [
      "invalid",
      "disproved",
      "trivial",
      "inconsistent",
      "different",
      "disproved",
      "selected",
    ],
  );
  assert.equal(
    (await autoFormalize(prover, "problem", translator, { samples: 2 }))
      .statement,
    null,
  );
});
