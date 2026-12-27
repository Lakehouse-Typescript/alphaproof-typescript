import {
  LeanProver,
  ProofNetwork,
  pretrained,
  train,
  adapt,
  type Transition,
} from "alphaproof-typescript";
import { readFile, writeFile } from "node:fs/promises";

const prover = await LeanProver.open();
try {
  const model = pretrained();
  const supervised: Transition[] = JSON.parse(
    await readFile(new URL("./supervised.json", import.meta.url), "utf8"),
  );
  const result = await train(
    prover,
    model,
    ["∀ x : Nat, x + 2 > x", "∀ P : Prop, P → P", "∀ n : Nat, n < n + 5"],
    {
      attempts: 4,
      seed: 7,
      supervised,
      curriculum: { base: 12, cap: 48, disproveRate: 0 },
    },
  );
  console.log(
    result.replay.size,
    "verified training steps",
    result.losses.at(-1),
  );

  // Limit the grammar so the target needs several distinct proof steps.
  const structural = ProofNetwork.load(model.save(), {
    candidates: () => ["intro", "assumption", "constructor", "rfl"],
  });
  const target = "∀ P Q : Prop, P → Q → Q ∧ P";
  const specialist = await adapt(prover, structural, target, {
    attempts: 6,
    seed: 7,
    supervised,
    curriculum: { base: 3, cap: 24, disproveRate: 0 },
    variants: () => [
      "∀ A : Prop, A → A",
      "∀ n : Nat, n = n",
      "∀ X : Prop, X ↔ X",
    ],
  });
  for (const row of specialist.attempts)
    console.log(row.status, row.goal, row.stats.simulations);
  await writeFile("specialist.safetensors", specialist.network.save(true), {
    flag: "wx",
  });
} finally {
  await prover.close();
}
