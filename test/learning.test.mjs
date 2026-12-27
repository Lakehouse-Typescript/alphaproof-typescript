import test from "node:test";
import assert from "node:assert/strict";
import {
  ProofNetwork,
  Matchmaker,
  ReplayBuffer,
  seededRandom,
  train,
  adapt,
  localVariants,
} from "alphaproof-typescript";

const batch = [
  { observation: "h : P\n⊢ P", tactic: "assumption", value: -1 },
  { observation: "⊢ P → P", tactic: "intro h1", value: -2 },
];
const positive = (statement) => ({
  statement,
  goal: statement,
  status: "proved",
  proof: "intro h1\nassumption",
  verification: { valid: true },
  transitions: batch,
});
const failure = (statement) => ({
  statement,
  status: "exhausted",
  proof: null,
  verification: null,
  transitions: [],
});

test("causal transformer learns both targets and resumes Adam exactly", () => {
  const net = new ProofNetwork({ seed: 42 });
  const before = net.evaluate(batch);
  const probe = () =>
    net.predict(batch[1].observation, ["intro h1", "assumption"]);
  const initial = probe();
  assert.equal(initial.distribution.length, 64);
  assert.ok(
    Math.abs(initial.distribution.reduce((a, b) => a + b, 0) - 1) < 1e-5,
  );
  assert.ok(initial.value <= -1 && initial.value >= -64);
  for (let i = 0; i < 30; i++) net.update(batch);
  assert.ok(net.evaluate(batch).policy < before.policy * 0.55);
  assert.ok(net.evaluate(batch).value < before.value);
  assert.ok(probe().scores.get("intro h1") > initial.scores.get("intro h1"));
  const copy = ProofNetwork.load(net.save(true));
  assert.deepEqual(copy.update(batch), net.update(batch));
  assert.deepEqual(copy.save(), net.save());
  assert.throws(() => net.update([]), /batch size/);
  assert.throws(() => net.evaluate([{ ...batch[0], value: 0 }]), /depth/);
  assert.throws(() => ProofNetwork.load(net.save().slice(0, 20)));
});

test("candidate scores are independent of right padding and batch order", () => {
  const net = new ProofNetwork();
  const x = net.predict("⊢ True", ["trivial"]);
  const y = net.predict("⊢ True", ["intro h1", "exact h2.1", "trivial"]);
  assert.ok(Math.abs(x.scores.get("trivial") - y.scores.get("trivial")) < 1e-5);
  const sample = net.sample("⊢ True", {
    round: 0,
    count: 3,
    tried: new Set(["trivial"]),
  });
  assert.equal(sample.tactics.length, 3);
  assert.ok(
    sample.tactics.every((p) => p.tactic !== "trivial" && p.logProb <= 0),
  );
});

test("matchmaker adjusts difficulty and retires disproved statements", () => {
  const m = new Matchmaker(["A", "B"], {
    base: 3,
    cap: 10,
    factor: 2,
    trust: 2,
    mastery: 3,
    history: 3,
  });
  assert.equal(m.budget("A"), 3);
  m.record("A", "failed");
  assert.equal(m.budget("A"), 6);
  m.record("A", "failed");
  assert.equal(m.budget("A"), 10);
  assert.equal(m.weight("A"), 0.1);
  m.record("A", "proved");
  assert.equal(m.weight("A"), 1);
  m.record("A", "proved");
  m.record("A", "proved");
  assert.equal(m.weight("A"), 0.001);
  assert.equal(m.budget("A"), 3);
  m.record("B", "disproved");
  assert.equal(m.weight("B"), 0);
  assert.equal(m.next(() => 0.99).statement, "A");
  m.record("A", "disproved");
  assert.equal(m.next(seededRandom()), null);
});

test("bounded replay, mixed supervised sampling and failed search filtering", async () => {
  const r = new ReplayBuffer(1);
  r.add(failure("P"));
  r.add({ ...positive("P"), verification: { valid: false } });
  assert.equal(r.size, 0);
  assert.throws(() => r.sample(1, seededRandom()), /empty/);
  r.add(positive("P"));
  assert.deepEqual(r.sample(1, seededRandom()), [batch[1]]);
  assert.deepEqual(r.sample(1, seededRandom(), [batch[0]], 1), [batch[0]]);
  const net = new ProofNetwork();
  const before = net.save();
  const report = await train({ prove: async (s) => failure(s) }, net, ["P"], {
    attempts: 3,
    replay: r,
  });
  assert.deepEqual(report.losses, []);
  assert.deepEqual(before, net.save());
});

test("adaptation checks variants, isolates the generalist and stops after the target", async () => {
  const net = new ProofNetwork(),
    bytes = net.save();
  const prover = {
    accepts: async (s) => s !== "bad",
    prove: async (s) => positive(s),
  };
  const result = await adapt(prover, net, "A", {
    attempts: 4,
    variants: () => ["bad", "A", "B", "B", "C"],
  });
  assert.deepEqual(result.variants, ["B", "C"]);
  assert.equal(result.attempts.length, 1);
  assert.equal(result.replay.size, 2);
  assert.deepEqual(net.save(), bytes);
  assert.notDeepEqual(result.network.save(), bytes);
  assert.ok(localVariants("x + 3 = x").includes("x + 1 = x"));
});
