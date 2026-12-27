import test from "node:test";
import assert from "node:assert/strict";
import {
  search,
  extractTransitions,
  renderProof,
  grammarPolicy,
  puctScore,
  paperSearch,
} from "alphaproof-typescript";

function fixture(graph, order) {
  let id = 0;
  const state = (observation) => ({ id: id++, observation });
  const env = {
    async step(s, t) {
      return graph[s.observation]?.[t]?.map(state) ?? null;
    },
  };
  const policy = grammarPolicy(
    (s) => order?.[s] ?? Object.keys(graph[s] ?? {}),
  );
  return (options = {}) => search(env, state("root"), policy, options);
}

test("AND nodes retain every branch, use the longest path and render nested focuses", async () => {
  const visits = [];
  const run = fixture({
    root: { split: ["a", "b"] },
    a: { close: [] },
    b: { go: ["c"] },
    c: { pair: ["d", "e"] },
    d: { done: [] },
    e: { finish: [] },
  });
  const { proof, stats } = await run({
    onVisit: (e) => visits.push(e.state.observation),
  });
  assert.deepEqual(visits, ["root", "a", "b", "c", "d", "e"]);
  assert.equal(stats.simulations, 6);
  assert.deepEqual(
    extractTransitions(proof).map((t) => t.value),
    [-4, -1, -3, -2, -1, -1],
  );
  assert.equal(
    renderProof(proof),
    "split\n· close\n· go\n  pair\n  · done\n  · finish",
  );
  assert.equal((await run({ simulations: 5 })).proof, null);
  assert.equal((await run({ maxDepth: 3 })).proof, null);
});

test("a failed conjunct makes the entire tactic unusable", async () => {
  const { proof } = await fixture({
    root: { bad: ["a", "b"], good: ["c"] },
    a: { done: [] },
    b: {},
    c: { done: [] },
  })();
  assert.equal(renderProof(proof), "good\ndone");
});

test("invalid moves, cycles and equivalent children consume no extra subtrees", async () => {
  const result = await fixture(
    {
      root: { loop: ["root"], long_version: ["a"], x: ["a"] },
      a: { done: [] },
    },
    { root: ["illegal", "loop", "long_version", "x"] },
  )();
  assert.equal(renderProof(result.proof), "x\ndone");
  assert.deepEqual(result.stats, {
    simulations: 2,
    attempted: 5,
    invalid: 1,
    cycles: 1,
    merged: 1,
    maxDepth: 2,
  });
});

test("repeated aliases add their prior to the shared successor", async () => {
  const root = { id: 0, observation: "root" };
  const alias = "long".repeat(100);
  const policy = {
    sample(observation) {
      const chosen =
        observation === "root"
          ? [
              [alias, 0.15],
              ["x", 0.15],
              ["other", 0.4],
              [alias, 0.15],
            ]
          : [["done", 1]];
      return {
        value: -1,
        tactics: chosen.map(([tactic, p]) => ({
          tactic,
          logProb: Math.log(p),
        })),
      };
    },
  };
  const env = {
    async step(state, tactic) {
      if (state.id !== 0) return [];
      return [{ id: 1, observation: tactic === "other" ? "B" : "A" }];
    },
  };
  const { proof, stats } = await search(env, root, policy, {
    simulations: 2,
    temperature: 1,
  });
  assert.equal(renderProof(proof), "x\ndone");
  assert.equal(stats.attempted, 4);
  assert.equal(stats.merged, 2);
});

test("cancellation during a final evaluation or move takes precedence over its result", async () => {
  const root = { id: 0, observation: "root" };
  for (const at of ["sample", "step", "visit"]) {
    const controller = new AbortController();
    const reason = new Error("stop at " + at);
    const policy = {
      async sample() {
        if (at === "sample") {
          controller.abort(reason);
          return { value: -1, tactics: [] };
        }
        return { value: -1, tactics: [{ tactic: "close", logProb: 0 }] };
      },
    };
    const env = {
      async step() {
        if (at === "step") controller.abort(reason);
        return [];
      },
    };
    await assert.rejects(
      search(env, root, policy, {
        signal: controller.signal,
        onVisit: () => {
          assert.equal(at, "visit");
          controller.abort(reason);
        },
      }),
      (error) => error === reason,
    );
  }
});

test("progressive sampling widens promising positions, and retries all-invalid batches", async () => {
  const run = fixture({
    root: { slow: ["deep"], fast: [] },
    deep: { then: ["slow"] },
  });
  const result = await run({ sampleSize: 1, progressiveC: 1, simulations: 2 });
  assert.equal(result.proof.tactic, "fast");
  assert.equal(
    (await run({ sampleSize: 1, progressiveC: 0, simulations: 2 })).proof,
    null,
  );
  const fallback = await fixture(
    { root: { done: [] } },
    { root: ["invalid", "done"] },
  )({ sampleSize: 1 });
  assert.equal(fallback.stats.simulations, 2);
  assert.equal(fallback.proof.tactic, "done");
});

test("finite search budgets, cancellation and model contracts", async () => {
  const run = fixture({ root: {} });
  assert.equal((await run()).stats.simulations, 1);
  await assert.rejects(run({ simulations: 0 }), /positive/);
  await assert.rejects(run({ maxDepth: -1 }), /positive/);
  await assert.rejects(run({ discount: 1.2 }), /discount/);
  await assert.rejects(run({ signal: AbortSignal.abort() }), /abort/i);
  await assert.rejects(
    search(
      {},
      { id: 1, observation: "G" },
      { sample: () => ({ value: 1, tactics: [] }) },
    ),
    /nonpositive/,
  );
});

test("Table 3 PUCT prefers short proofs on OR edges, hard goals on AND edges", () => {
  const or = (v) => puctScore(12, 3, 0.25, v, false);
  const and = (v) => puctScore(12, 3, 0.25, v, true);
  assert.ok(or(-1) > or(-5));
  assert.ok(and(-1) < and(-5));
  const bonus = ((0.001 + Math.log(3213 / 3200)) * 0.25 * Math.sqrt(12)) / 4;
  assert.ok(Math.abs(or(-5) - (0.99 ** 4 + bonus)) < 1e-12);
  assert.ok(Math.abs(and(-1) - 64 * bonus) < 1e-12);
  assert.equal(paperSearch.temperature, 200);
});
