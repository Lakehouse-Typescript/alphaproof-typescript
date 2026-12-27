import assert from "node:assert/strict";
import test from "node:test";
import {
  LeanSession,
  goalFor,
  InvalidProposition,
  verify,
  theoremSource,
  pretrained,
  seededRandom,
  Matchmaker,
  search,
  grammarPolicy,
} from "alphaproof-typescript";

test("input checks keep the statement and the proof separate", async () => {
  assert.equal(goalFor(" P ∧ Q ", true), "¬ (P ∧ Q)");
  for (const text of ["", "sorry", "True\n#check True", "False --", "by admit"])
    assert.throws(() => goalFor(text), InvalidProposition);
  assert.throws(
    () => theoremSource("True", "trivial", { imports: ["Std\nend"] }),
    /module name/,
  );
  assert.equal((await verify("True", "sorry")).valid, false);
  assert.match(
    theoremSource("True", "trivial", { imports: ["Std", "Std"] }),
    /^import Init\nimport Std\n\n/,
  );
});

test("startup errors and timeouts reject distinctly from an exhausted search", async () => {
  await assert.rejects(
    LeanSession.open({ binary: "/missing/lean-executable" }),
    /Could not start Lean/,
  );
  await assert.rejects(
    LeanSession.open({ binary: process.execPath, timeoutMs: 1 }),
    /timed out|Lean stopped/,
  );
  await assert.rejects(LeanSession.open({ heartbeats: 0 }), /heartbeats/);
});

test("bundled model and deterministic curriculum are available offline", () => {
  const model = pretrained();
  assert.equal(model.parameterCount, 28800);
  const a = seededRandom(19),
    b = seededRandom(19);
  const schedule = new Matchmaker(["X", "Y"]);
  for (let i = 0; i < 30; i++)
    assert.deepEqual(schedule.next(a), schedule.next(b));
  assert.throws(() => new Matchmaker(["A"], { factor: 0.98 }), /curriculum/);
  assert.throws(
    () => new Matchmaker(["A"], { disproveRate: 2 }),
    /disproveRate/,
  );
});

test("transport failures propagate while illegal tactics are discarded", async () => {
  const root = { id: 0, observation: "G" };
  const policy = grammarPolicy(() => ["a"]);
  await assert.rejects(
    search(
      {
        async step() {
          throw new Error("transport failed");
        },
      },
      root,
      policy,
    ),
    /transport failed/,
  );
  const res = await search(
    {
      async step() {
        return null;
      },
    },
    root,
    policy,
  );
  assert.equal(res.proof, null);
  assert.equal(res.stats.invalid, 1);
});
