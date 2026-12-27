import test from "node:test";
import assert from "node:assert/strict";
import {
  LeanSession,
  LeanProver,
  InvalidProposition,
  grammarPolicy,
  verify,
  adapt,
  pretrained,
  train,
} from "alphaproof-typescript";

test("Lean restores branches, rejects incomplete moves and expires state handles", async () => {
  const session = await LeanSession.open({ imports: ["Std"] });
  try {
    await assert.rejects(session.start("notAConstant"), InvalidProposition);
    await assert.rejects(session.start("42"), InvalidProposition);
    const root = await session.start("True ∧ (1 = 1)");
    for (const bogus of [
      "badMove",
      "sorry",
      "admit",
      "exact (by sorry)",
      "skip\nsorry",
      "exact 3",
    ])
      assert.equal(await session.step(root, bogus), null);
    const [a, b] = await session.step(root, "constructor");
    assert.match(a.observation, /True/);
    assert.match(b.observation, /1 = 1/);
    assert.deepEqual(await session.step(b, "rfl"), []);
    assert.deepEqual(await session.step(a, "trivial"), []);
    assert.deepEqual(await session.step(root, "decide"), []);
    await session.start("False");
    await assert.rejects(session.step(root, "decide"), /Stale/);
    const dep = await session.start("∃ x : Nat, x = 2");
    const pending = await session.step(dep, "constructor");
    assert.equal(pending.length, 1);
    assert.ok(pending[0].observation.includes("\n\n"));
  } finally {
    await session.close();
  }
});

test("independent Lean check enforces the axiom allowlist", async () => {
  for (const body of ["sorry", "admit", "exact (by sorry)", "trivial"])
    assert.equal((await verify("False", body)).valid, false);
  const extra = await verify("1 + 2 = 3", "native_decide");
  assert.equal(extra.valid, false);
  assert.ok(extra.axioms.some((x) => x.includes("native")));
  const classical = await verify(
    "∀ p : Prop, p ∨ ¬ p",
    "intro p\nexact Classical.em p",
  );
  assert.ok(classical.valid);
  assert.ok(classical.axioms.includes("Classical.choice"));
  assert.equal((await verify("True", "trivial")).valid, true);
});

test("real tree search, disproof, training and adaptation", async () => {
  const prover = await LeanProver.open();
  try {
    const statement = "∀ P Q : Prop, P ∧ Q → Q ∧ P";
    const policy = grammarPolicy();
    const short = await prover.prove(statement, { policy, simulations: 2 });
    assert.equal(short.status, "exhausted");
    assert.deepEqual(short.transitions, []);
    const solved = await prover.prove(statement, { policy });
    assert.equal(solved.status, "proved");
    assert.equal(solved.transitions[0].value, -5);
    assert.match(solved.proof, /constructor\n· exact h3.2\n· exact h3.1/);
    const disproved = await prover.prove("2 + 2 = 5", { disprove: true });
    assert.equal(disproved.status, "disproved");
    assert.equal(disproved.goal, "¬ (2 + 2 = 5)");
    assert.equal(disproved.verification.valid, true);
    const rejected = await prover.prove("1 = 1", {
      policy: grammarPolicy(() => ["native_decide"]),
    });
    assert.equal(rejected.status, "rejected");
    assert.deepEqual(rejected.transitions, []);
    assert.equal(rejected.proof, null);
    const model = pretrained(),
      initial = model.save();
    const report = await train(prover, model, ["∀ n : Nat, n + 2 > n"], {
      attempts: 1,
      curriculum: { disproveRate: 0 },
    });
    assert.equal(report.losses.length, 1);
    assert.notDeepEqual(model.save(), initial);
    const generalist = model.save();
    const specialist = await adapt(prover, model, "∀ n : Nat, n + 1 > n", {
      attempts: 3,
      variants: () => ["malformed", "0 < 1", "0 < 1"],
    });
    assert.deepEqual(specialist.variants, ["0 < 1"]);
    assert.equal(specialist.attempts[0].status, "proved");
    assert.equal(specialist.attempts.length, 1);
    assert.deepEqual(model.save(), generalist);
    assert.notDeepEqual(specialist.network.save(), generalist);
  } finally {
    await prover.close();
  }
});

test("a tactic that exceeds Lean's recursion limit leaves the next request usable", async () => {
  const session = await LeanSession.open();
  try {
    const state = await session.start("∀ p : Prop, p → p");
    assert.equal(
      await session.step(state, "set_option maxRecDepth 1 in simp"),
      null,
    );
    assert.deepEqual(await session.step(state, "simp"), []);
  } finally {
    await session.close();
  }
});
